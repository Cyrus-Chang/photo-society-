<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertCircle, Check, Clock, ImageOff, LoaderCircle, RefreshCw, Send, Trash2, X } from 'lucide-vue-next'
import type { WorkReference } from '../../types'
import {
  isAbortError,
  listMessages,
  markRead,
  mergeMessages,
  messageErrorText,
  nextClientMessageId,
  sendMessage
} from './api'
import { createPoller, setUnreadCount } from './useInbox'
import type { Message, MessageWork } from './types'

/**
 * 单个会话的真人消息线程（可嵌入办公页或 DirectChatSheet）。
 * · 历史分页：首次取最新一页，向上 beforeSeq 加载更早，轮询用 afterSeq 增量。
 * · 发送：乐观占位，失败保留并可重试同一 clientMessageId（服务端幂等，不会重复发）。
 * · 草稿只来自本地/父级 draft，任何草稿变化都不会自动发送。
 */
const props = defineProps<{
  conversationId: string
  peerName?: string
  canBook?: boolean
  referenceWork?: WorkReference
  draft?: string
  /** 当前登录账号 id；用于区分自己发出的消息 */
  selfId?: string
}>()

const emit = defineEmits<{
  (event: 'book', payload: { conversationId: string; workId?: string }): void
  (event: 'remove-work'): void
  (event: 'draft-change', text: string): void
  (event: 'loaded', conversationId: string): void
}>()

interface PendingMessage {
  clientMessageId: string
  text: string
  createdAt: string
  status: 'sending' | 'failed'
  error: string
  work: MessageWork | null
}

const QUICK = ['你好，想问下最近还有档期吗？', '这组大概什么价位？', '想拍夜景，方便聊下风格吗？']

const messages = ref<Message[]>([])
const alreadySent = computed(() => {
  const work = props.referenceWork
  return work?.status === 'ok' && messages.value.some(m => isMine(m) && m.work?.id === work.work.id)
})
const pending = ref<PendingMessage[]>([])
const loading = ref(false)
const loadingOlder = ref(false)
const hasMore = ref(false)
const loadError = ref('')
const input = ref('')
const composing = ref(false)
const scroller = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLTextAreaElement | null>(null)

let generation = 0
let readThrough = 0
let readTimer: ReturnType<typeof setTimeout> | null = null
let loadController: AbortController | null = null

const lastSeq = computed(() => messages.value[messages.value.length - 1]?.seq ?? 0)
const firstSeq = computed(() => messages.value[0]?.seq ?? 0)

/** 已校验的参考作品：只有 ok 且还能接单才可发送；失效的只提示，不展示标题图片。 */
const workAttachment = computed<{ state: 'ready'; id: string; title: string; imageUrl: string }
  | { state: 'unavailable'; note: string } | null>(() => {
  const ref = props.referenceWork
  if (!ref) return null
  if (ref.status === 'ok' && ref.work?.id) {
    if (ref.work.canBook === false) return { state: 'unavailable', note: '这件作品已下架或暂停接单，不会随消息发送。' }
    return { state: 'ready', id: ref.work.id, title: ref.work.title, imageUrl: ref.work.imageUrl }
  }
  if (ref.status === 'unavailable') return { state: 'unavailable', note: '这张参考作品已不可用，不会随消息发送。' }
  return { state: 'unavailable', note: '参考作品读取失败，已跳过，可直接发文字咨询。' }
})

const canSend = computed(() => Boolean(input.value.trim()) && !pending.value.some((item) => item.status === 'sending'))

function isMine(message: { senderId: string }): boolean {
  return Boolean(props.selfId) && message.senderId === props.selfId
}

async function scrollToBottom(force = false) {
  await nextTick()
  const el = scroller.value
  if (!el) return
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  if (force || nearBottom) el.scrollTop = el.scrollHeight
}

function scheduleRead() {
  if (!lastSeq.value || typeof document !== 'undefined' && document.hidden) return
  if (readThrough >= lastSeq.value) return
  if (readTimer) clearTimeout(readTimer)
  readTimer = setTimeout(async () => {
    readTimer = null
    const through = lastSeq.value
    if (!through || through <= readThrough) return
    try {
      const unread = await markRead(props.conversationId, through)
      readThrough = Math.max(readThrough, through)
      setUnreadCount(unread)
    } catch { /* 已读回执失败不打断阅读，下轮新消息再补 */ }
  }, 400)
}

function applyPage(items: Message[], mode: 'replace' | 'older' | 'newer') {
  if (mode === 'older') {
    messages.value = mergeMessages(messages.value, items)
  } else {
    messages.value = mode === 'replace' ? mergeMessages([], items) : mergeMessages(messages.value, items)
  }
  // 服务端已确认的消息若带同一 clientMessageId，就撤掉本地占位
  if (pending.value.length && items.length) {
    const confirmed = new Set(items.map((m) => m.clientMessageId).filter(Boolean))
    pending.value = pending.value.filter((item) => !confirmed.has(item.clientMessageId))
  }
}

async function loadLatest(gen: number) {
  loadController?.abort()
  const ctrl = new AbortController()
  loadController = ctrl
  loading.value = true
  loadError.value = ''
  try {
    const page = await listMessages(props.conversationId, { signal: ctrl.signal })
    if (gen !== generation) return
    applyPage(page.items, 'replace')
    hasMore.value = page.hasMore
    emit('loaded', props.conversationId)
    await scrollToBottom(true)
    scheduleRead()
  } catch (error) {
    if (isAbortError(error) || gen !== generation) return
    loadError.value = messageErrorText(error, '消息加载失败，请重试。')
  } finally {
    if (gen === generation) loading.value = false
  }
}

async function loadOlder() {
  if (loadingOlder.value || !hasMore.value || !firstSeq.value) return
  const gen = generation
  loadingOlder.value = true
  const el = scroller.value
  const beforeHeight = el?.scrollHeight ?? 0
  try {
    const page = await listMessages(props.conversationId, { beforeSeq: firstSeq.value })
    if (gen !== generation) return
    applyPage(page.items, 'older')
    hasMore.value = page.hasMore
    await nextTick()
    if (el) el.scrollTop += el.scrollHeight - beforeHeight
  } catch (error) {
    if (!isAbortError(error) && gen === generation) loadError.value = messageErrorText(error, '更早的消息加载失败，请重试。')
  } finally {
    if (gen === generation) loadingOlder.value = false
  }
}

const poller = createPoller(async (signal) => {
  const gen = generation
  const page = await listMessages(props.conversationId, { afterSeq: lastSeq.value, signal })
  if (gen !== generation || signal.aborted) return
  if (page.items.length) {
    applyPage(page.items, 'newer')
    await scrollToBottom()
    scheduleRead()
  }
  loadError.value = ''
}, { interval: 8000 })

async function deliver(item: PendingMessage) {
  const gen = generation
  item.status = 'sending'
  item.error = ''
  try {
    const message = await sendMessage(props.conversationId, {
      clientMessageId: item.clientMessageId,
      text: item.text,
      ...(item.work ? { workId: item.work.id } : {})
    })
    if (gen !== generation) return
    applyPage([message], 'newer')
    pending.value = pending.value.filter((entry) => entry.clientMessageId !== item.clientMessageId)
    await scrollToBottom(true)
    scheduleRead()
  } catch (error) {
    if (gen !== generation || isAbortError(error)) return
    item.status = 'failed'
    item.error = messageErrorText(error, '消息没发出去，请重试。')
  }
}

async function send() {
  const text = input.value.trim()
  if (!text || pending.value.some((item) => item.status === 'sending')) return
  const attachment = !alreadySent.value && workAttachment.value?.state === 'ready' ? workAttachment.value : null
  const item: PendingMessage = {
    clientMessageId: nextClientMessageId(),
    text,
    createdAt: new Date().toISOString(),
    status: 'sending',
    error: '',
    work: attachment ? { id: attachment.id, title: attachment.title, imageUrl: attachment.imageUrl, available: true } : null
  }
  pending.value = [...pending.value, item]
  input.value = ''
  emit('draft-change', '')
  await scrollToBottom(true)
  await deliver(item)
}

function retry(item: PendingMessage) {
  if (item.status === 'sending') return
  void deliver(item)
}

function discard(item: PendingMessage) {
  pending.value = pending.value.filter((entry) => entry.clientMessageId !== item.clientMessageId)
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
  if (composing.value || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  void send()
}

function book() {
  const attachment = workAttachment.value?.state === 'ready' ? workAttachment.value : null
  emit('book', { conversationId: props.conversationId, ...(attachment ? { workId: attachment.id } : {}) })
}

function formatTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return sameDay ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`
}

function reset(gen: number) {
  loadController?.abort()
  loadController = null
  if (readTimer) { clearTimeout(readTimer); readTimer = null }
  readThrough = 0
  messages.value = []
  pending.value = []
  hasMore.value = false
  loadingOlder.value = false
  loadError.value = ''
  if (gen === generation) void loadLatest(gen)
}

watch(() => props.conversationId, () => {
  generation += 1
  const gen = generation
  poller.refresh()
  reset(gen)
})

watch(() => props.draft, (value) => {
  if (typeof value === 'string' && value !== input.value) input.value = value
})

watch(() => input.value, (value) => {
  if (value !== (props.draft ?? '')) emit('draft-change', value)
})

onMounted(() => {
  generation += 1
  const gen = generation
  if (props.draft) input.value = props.draft
  void loadLatest(gen)
  poller.start()
  void scrollToBottom(true)
})

onBeforeUnmount(() => {
  generation += 1
  poller.stop()
  loadController?.abort()
  if (readTimer) clearTimeout(readTimer)
})

defineExpose({ focus: () => inputRef.value?.focus() })
</script>

<template>
  <section class="mt-thread" aria-label="消息线程">
    <div ref="scroller" class="mt-scroll" role="log" aria-live="polite" aria-relevant="additions">
      <div v-if="hasMore" class="mt-more">
        <button type="button" :disabled="loadingOlder" @click="loadOlder">
          <LoaderCircle v-if="loadingOlder" :size="14" class="mt-spin" aria-hidden="true" />
          <Clock v-else :size="14" aria-hidden="true" />
          {{ loadingOlder ? '正在加载更早的消息…' : '加载更早的消息' }}
        </button>
      </div>

      <p v-if="loading" class="mt-hint">正在读取消息…</p>
      <div v-else-if="loadError && !messages.length" class="mt-empty">
        <AlertCircle :size="18" aria-hidden="true" />
        <p>{{ loadError }}</p>
        <button type="button" class="mt-retry" @click="loadLatest(generation)">
          <RefreshCw :size="14" aria-hidden="true" />重试
        </button>
      </div>
      <p v-else-if="!messages.length && !pending.length" class="mt-hint">还没有消息，打个招呼问问档期吧。</p>

      <div v-for="message in messages" :key="message.id" class="mt-row" :class="isMine(message) ? 'is-me' : 'is-them'">
        <div class="mt-bubble">
          <span v-if="!isMine(message)" class="mt-tag">{{ peerName || '对方' }}</span>
          <p class="mt-text">{{ message.text }}</p>
          <figure v-if="message.work" class="mt-work">
            <template v-if="message.work.available">
              <img :src="message.work.imageUrl" :alt="message.work.title" loading="lazy" />
              <figcaption>{{ message.work.title }}</figcaption>
            </template>
            <span v-else class="mt-work-gone"><ImageOff :size="14" aria-hidden="true" />作品已失效</span>
          </figure>
          <time class="mt-time" :datetime="message.createdAt">{{ formatTime(message.createdAt) }}</time>
        </div>
      </div>

      <div v-for="item in pending" :key="item.clientMessageId" class="mt-row is-me">
        <div class="mt-bubble" :class="item.status === 'failed' ? 'is-failed' : ''">
          <p class="mt-text">{{ item.text }}</p>
          <figure v-if="item.work" class="mt-work">
            <img :src="item.work.imageUrl" :alt="item.work.title" loading="lazy" />
            <figcaption>{{ item.work.title }}</figcaption>
          </figure>
          <span v-if="item.status === 'sending'" class="mt-state"><LoaderCircle :size="12" class="mt-spin" aria-hidden="true" />发送中…</span>
          <template v-else>
            <span class="mt-state is-error"><AlertCircle :size="12" aria-hidden="true" />{{ item.error || '发送失败' }}</span>
            <div class="mt-state-actions">
              <button type="button" @click="retry(item)"><RefreshCw :size="12" aria-hidden="true" />重试</button>
              <button type="button" @click="discard(item)"><X :size="12" aria-hidden="true" />不发了</button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <p v-if="loadError && messages.length" class="mt-banner" role="status">
      <AlertCircle :size="14" aria-hidden="true" />{{ loadError }}
      <button type="button" @click="poller.refresh()"><RefreshCw :size="12" aria-hidden="true" />刷新</button>
    </p>

    <div v-if="workAttachment && !alreadySent" class="mt-attach" :class="`is-${workAttachment.state}`">
      <template v-if="workAttachment.state === 'ready'">
        <img :src="workAttachment.imageUrl" :alt="workAttachment.title" />
        <span class="mt-attach-copy">
          <small>待发送作品</small>
          <strong>{{ workAttachment.title }}</strong>
        </span>
      </template>
      <span v-else class="mt-attach-copy">
        <small>参考作品</small>
        <strong>{{ workAttachment.note }}</strong>
      </span>
      <button type="button" class="mt-attach-remove" aria-label="移除待发送作品" @click="emit('remove-work')">
        <Trash2 :size="15" aria-hidden="true" />
      </button>
    </div>

    <div v-if="!messages.length && canBook" class="mt-quick" aria-label="快捷咨询">
      <button v-for="line in QUICK" :key="line" type="button" :disabled="Boolean(pending.some((p) => p.status === 'sending'))"
        @click="input = line; emit('draft-change', line)">
        {{ line }}
      </button>
    </div>

    <form class="mt-form" @submit.prevent="send">
      <label class="sr-only" for="mt-input">输入消息</label>
      <textarea
        id="mt-input"
        ref="inputRef"
        v-model="input"
        rows="1"
        placeholder="说点什么…（Enter 发送，Shift+Enter 换行）"
        :disabled="loading && !messages.length"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown="onKeydown"
      />
      <button class="mt-send" type="submit" :disabled="!canSend" aria-label="发送">
        <Send :size="16" aria-hidden="true" />
      </button>
    </form>

    <footer class="mt-foot">
      <span class="mt-foot-note"><Check :size="12" aria-hidden="true" />站内私信 · 仅双方可见</span>
      <button v-if="canBook" type="button" class="mt-book" @click="book">发起约拍邀约</button>
    </footer>
  </section>
</template>

<style scoped>
.mt-thread {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  gap: 10px;
  color: var(--ink-950);
}

.mt-scroll {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 2px;
  scrollbar-width: thin;
}

.mt-more { display: flex; justify-content: center; }
.mt-more button,
.mt-retry,
.mt-banner button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid var(--paper-200);
  border-radius: 999px;
  background: var(--paper-50);
  color: var(--ink-600);
  font-size: 12px;
  cursor: pointer;
}
.mt-more button:disabled { opacity: .6; cursor: default; }

.mt-hint { margin: 0; color: var(--ink-400); font-size: 12.5px; text-align: center; padding: 18px 0; }

.mt-empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 22px 0;
  color: var(--ink-600);
  font-size: 13px;
  text-align: center;
}
.mt-empty p { margin: 0; }

.mt-row { display: flex; }
.mt-row.is-me { justify-content: flex-end; }

.mt-bubble {
  max-width: 82%;
  padding: 9px 12px;
  border-radius: 14px;
  background: var(--paper-100);
  border: 1px solid var(--paper-200);
  display: grid;
  gap: 4px;
}
.mt-row.is-me .mt-bubble {
  background: color-mix(in srgb, var(--coral) 12%, var(--paper-50));
  border-color: color-mix(in srgb, var(--coral) 38%, var(--paper-200));
}
.mt-bubble.is-failed { border-color: var(--coral-dark); }

.mt-tag { font-size: 10.5px; letter-spacing: .06em; color: var(--ink-400); }
.mt-text { margin: 0; font-size: 14px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.mt-time { font-size: 10.5px; color: var(--ink-400); justify-self: end; }

.mt-work { margin: 2px 0 0; display: flex; align-items: center; gap: 8px; }
.mt-work img { width: 54px; height: 54px; object-fit: cover; border-radius: 8px; }
.mt-work figcaption { font-size: 12px; color: var(--ink-600); }
.mt-work-gone { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-400); }

.mt-state { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--ink-400); }
.mt-state.is-error { color: var(--coral-dark); }
.mt-state-actions { display: flex; gap: 8px; }
.mt-state-actions button,
.mt-banner button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 26px;
  padding: 0 8px;
  border: 1px solid var(--paper-200);
  border-radius: 999px;
  background: var(--paper-50);
  color: var(--ink-600);
  font-size: 11.5px;
  cursor: pointer;
}

.mt-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 6px 10px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--coral) 10%, var(--paper-50));
  color: var(--ink-600);
  font-size: 12px;
}
.mt-banner button { margin-left: auto; }

.mt-attach {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--paper-200);
  border-radius: 12px;
  background: var(--paper-100);
}
.mt-attach img { width: 42px; height: 42px; object-fit: cover; border-radius: 8px; }
.mt-attach-copy { display: grid; gap: 2px; min-width: 0; }
.mt-attach-copy small { font-size: 10.5px; color: var(--ink-400); letter-spacing: .04em; }
.mt-attach-copy strong { font-size: 12.5px; font-weight: 500; color: var(--ink-800); }
.mt-attach.is-unavailable .mt-attach-copy strong { color: var(--ink-600); font-weight: 400; }
.mt-attach-remove {
  margin-left: auto;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: transparent;
  color: var(--ink-600);
}
.mt-attach-remove:hover { background: var(--paper-200); }

.mt-quick { display: flex; flex-wrap: wrap; gap: 6px; }
.mt-quick button {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--paper-200);
  border-radius: 999px;
  background: transparent;
  color: var(--ink-600);
  font-size: 12px;
  cursor: pointer;
}
.mt-quick button:hover:not(:disabled) { border-color: var(--coral); color: var(--ink-950); }
.mt-quick button:disabled { opacity: .5; cursor: default; }

.mt-form {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 6px 6px 6px 14px;
  border: 1px solid var(--paper-200);
  border-radius: 18px;
  background: var(--paper-50);
}
.mt-form textarea {
  flex: 1;
  min-width: 0;
  max-height: 120px;
  border: 0;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--ink-950);
  font-size: 13.5px;
  line-height: 1.5;
  padding: 6px 0;
}
.mt-form textarea::placeholder { color: var(--ink-400); }
.mt-send {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--coral);
  color: var(--paper-50);
}
.mt-send:disabled { opacity: .4; cursor: not-allowed; }

.mt-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.mt-foot-note { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--ink-400); }
.mt-book {
  min-height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  background: var(--ink-950);
  color: var(--paper-50);
  font-size: 12.5px;
  white-space: nowrap;
}

.mt-spin { animation: mt-spin 1s linear infinite; }
@keyframes mt-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .mt-spin { animation: none; } }
@media (max-width: 520px) {
  .mt-bubble { max-width: 90%; }
  .mt-foot { flex-wrap: wrap; }
}
</style>
