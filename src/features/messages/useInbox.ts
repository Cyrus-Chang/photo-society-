import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { getUnreadCount, isAbortError } from './api'
import { session } from '../../utils/session'

/* ===== 共享未读计数 =====
   整个页面只允许一个未读轮询定时器：各组件调 useInbox() 共享同一份 ref，
   组件挂载时 retain、卸载时 release，最后一个订阅者走了才停表。
   切账号时 abort 在途请求并清空计数，避免把上一个账号的未读数带过来。 */

const POLL_MS = 15_000
const MAX_BACKOFF_MS = 120_000

const unreadCount = ref(0)
let subscribers = 0
let timer: ReturnType<typeof setTimeout> | null = null
let controller: AbortController | null = null
let inflight: Promise<boolean> | null = null
let delay = POLL_MS
let visibilityBound = false

const accountKey = () => (session.authed ? `${session.orderAccountId}|${session.loginName}` : '')

function hidden() {
  return typeof document !== 'undefined' && document.hidden
}

function clearTimer() {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

function schedule(ms: number) {
  clearTimer()
  if (!subscribers || !session.authed || hidden()) return
  timer = setTimeout(() => { timer = null; void poll() }, ms)
}

async function poll(): Promise<boolean> {
  if (!session.authed) return false
  if (hidden()) return false
  controller?.abort()
  const ctrl = new AbortController()
  controller = ctrl
  try {
    const value = await getUnreadCount(ctrl.signal)
    if (ctrl.signal.aborted) return false
    unreadCount.value = value
    delay = POLL_MS
    schedule(delay)
    return true
  } catch (error) {
    if (ctrl.signal.aborted || isAbortError(error)) return false
    delay = Math.min(delay * 2, MAX_BACKOFF_MS)
    schedule(delay)
    return false
  } finally {
    if (controller === ctrl) controller = null
  }
}

function refresh(): Promise<boolean> {
  if (inflight) return inflight
  if (!session.authed) return Promise.resolve(false)
  const run = poll().finally(() => { if (inflight === run) inflight = null })
  inflight = run
  return run
}

function reset() {
  clearTimer()
  controller?.abort()
  controller = null
  inflight = null
  delay = POLL_MS
  unreadCount.value = 0
  if (subscribers && session.authed) void refresh()
}

function onVisibilityChange() {
  if (hidden()) {
    clearTimer()
    controller?.abort()
    controller = null
  } else if (subscribers) {
    delay = POLL_MS
    void refresh()
  }
}

function retain() {
  subscribers += 1
  if (subscribers === 1) {
    if (!visibilityBound && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
      visibilityBound = true
    }
    if (session.authed) void refresh()
  }
}

function release() {
  subscribers = Math.max(0, subscribers - 1)
  if (subscribers === 0) {
    clearTimer()
    controller?.abort()
    controller = null
  }
}

watch(() => accountKey(), () => reset())

export function setUnreadCount(value: number) {
  unreadCount.value = Math.max(0, Math.floor(Number(value) || 0))
}

export interface InboxHandle {
  unreadCount: Readonly<Ref<number>>
  refresh: () => Promise<boolean>
  reset: () => void
}

export function useInbox(): InboxHandle {
  if (getCurrentInstance()) {
    retain()
    onMounted(() => { if (session.authed) void refresh() })
    onBeforeUnmount(release)
  }
  return { unreadCount: computed(() => unreadCount.value), refresh, reset }
}

/* ===== 通用增量轮询器 =====
   列表和线程各自持有实例：可见时按间隔轮询，页面隐藏暂停并 abort 在途请求，
   连续失败按指数退避（15s → 30s → 60s → 120s），成功后回到基础间隔。
   refresh() 会 abort 当前请求并立刻重跑（切换会话/账号时用）。 */

export interface PollerOptions {
  interval?: number
  maxBackoff?: number
}

export interface Poller {
  start: () => void
  stop: () => void
  refresh: () => void
}

export function createPoller(task: (signal: AbortSignal) => Promise<void>, options: PollerOptions = {}): Poller {
  const interval = options.interval ?? 15_000
  const maxBackoff = options.maxBackoff ?? MAX_BACKOFF_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  let controller: AbortController | null = null
  let delay = interval
  let active = false
  let generation = 0
  let paused = hidden()

  function clear() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function schedule(gen: number, ms: number) {
    clear()
    if (!active || gen !== generation || paused) return
    timer = setTimeout(() => { timer = null; void run(gen) }, ms)
  }

  async function run(gen: number) {
    if (!active || gen !== generation || paused) return
    clear()
    const ctrl = new AbortController()
    controller = ctrl
    try {
      await task(ctrl.signal)
      if (gen === generation) delay = interval
    } catch (error) {
      if (gen === generation && !(ctrl.signal.aborted && isAbortError(error))) {
        delay = Math.min(delay * 2, maxBackoff)
      }
    } finally {
      if (controller === ctrl) controller = null
      schedule(gen, delay)
    }
  }

  function onVisibility() {
    const nowHidden = hidden()
    if (nowHidden === paused) return
    paused = nowHidden
    if (!active) return
    if (paused) {
      generation += 1
      clear()
      controller?.abort()
      controller = null
    } else {
      delay = interval
      generation += 1
      controller?.abort()
      controller = null
      void run(generation)
    }
  }

  function start() {
    if (active) return
    active = true
    paused = hidden()
    delay = interval
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
    generation += 1
    void run(generation)
  }

  function stop() {
    if (!active) return
    active = false
    generation += 1
    clear()
    controller?.abort()
    controller = null
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
  }

  function refresh() {
    if (!active) {
      start()
      return
    }
    delay = interval
    paused = hidden()
    generation += 1
    clear()
    controller?.abort()
    controller = null
    if (!paused) void run(generation)
  }

  return { start, stop, refresh }
}
