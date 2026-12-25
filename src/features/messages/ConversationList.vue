<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertCircle, Inbox, LoaderCircle, RefreshCw } from 'lucide-vue-next'
import { isAbortError, listConversations, messageErrorText } from './api'
import { createPoller, useInbox } from './useInbox'
import type { Conversation } from './types'
import { session } from '../../utils/session'

/**
 * 会话列表（可嵌入办公页 / 抽屉）。
 * · 第一页按间隔增量刷新（后台暂停、失败退避、切账号清空并中止旧请求）。
 * · 更早的会话通过 nextCursor 手动「加载更多」。
 * · 不持有未读轮询：未读计数来自 useInbox() 的共享状态，这里只做列表内的角标。
 */
const props = defineProps<{
  activeId?: string
}>()

const emit = defineEmits<{
  (event: 'select', conversation: Conversation): void
  (event: 'loaded', conversations: Conversation[]): void
}>()

const items = ref<Conversation[]>([])
const nextCursor = ref<string | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const moreError = ref('')

let generation = 0
let controller: AbortController | null = null

const { refresh: refreshUnread } = useInbox()

const accountKey = () => (session.authed ? `${session.orderAccountId}|${session.loginName}` : '')

function mergeFirstPage(first: Conversation[]) {
  const seen = new Set(first.map((item) => item.id))
  const tail = items.value.filter((item) => !seen.has(item.id))
  items.value = [...first, ...tail]
}

async function loadFirst(gen: number) {
  controller?.abort()
  const ctrl = new AbortController()
  controller = ctrl
  loading.value = true
  error.value = ''
  try {
    const page = await listConversations(undefined, ctrl.signal)
    if (gen !== generation) return
    mergeFirstPage(page.items)
    nextCursor.value = page.nextCursor ?? nextCursor.value
    if (!page.nextCursor && items.value.length === page.items.length) nextCursor.value = null
    emit('loaded', items.value)
  } catch (err) {
    if (isAbortError(err) || gen !== generation) return
    error.value = messageErrorText(err, '会话列表加载失败，请重试。')
  } finally {
    if (gen === generation) loading.value = false
  }
}

async function loadMore() {
  if (loadingMore.value || !nextCursor.value) return
  const gen = generation
  loadingMore.value = true
  moreError.value = ''
  try {
    const page = await listConversations(nextCursor.value)
    if (gen !== generation) return
    const known = new Set(items.value.map((item) => item.id))
    items.value = [...items.value, ...page.items.filter((item) => !known.has(item.id))]
    nextCursor.value = page.nextCursor ?? null
  } catch (err) {
    if (!isAbortError(err) && gen === generation) moreError.value = messageErrorText(err, '加载更多会话失败，请重试。')
  } finally {
    if (gen === generation) loadingMore.value = false
  }
}

const poller = createPoller(async (signal) => {
  const gen = generation
  const page = await listConversations(undefined, signal)
  if (gen !== generation || signal.aborted) return
  mergeFirstPage(page.items)
  error.value = ''
}, { interval: 12_000 })

function clear() {
  controller?.abort()
  controller = null
  items.value = []
  nextCursor.value = null
  loading.value = false
  loadingMore.value = false
  error.value = ''
  moreError.value = ''
}

function reload() {
  generation += 1
  const gen = generation
  clear()
  if (session.authed) void loadFirst(gen)
}

watch(accountKey, () => {
  reload()
  poller.refresh()
})

watch(() => props.activeId, (id) => {
  if (id) void refreshUnread()
})

function formatTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  if (date.toDateString() === now.toDateString()) return time
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}/${date.getDate()}`
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

function preview(conversation: Conversation) {
  const last = conversation.lastMessage
  return last ? last.text : '还没有消息'
}

function initial(name: string) {
  return name.trim().slice(0, 1) || '摄'
}

onMounted(() => {
  generation += 1
  const gen = generation
  if (session.authed) void loadFirst(gen)
  poller.start()
})

onBeforeUnmount(() => {
  generation += 1
  poller.stop()
  controller?.abort()
})
</script>

<template>
  <section class="cl" aria-label="会话列表">
    <div v-if="loading && !items.length" class="cl-state">
      <LoaderCircle :size="16" class="cl-spin" aria-hidden="true" />
      <span>正在读取会话…</span>
    </div>

    <div v-else-if="error && !items.length" class="cl-state is-error">
      <AlertCircle :size="16" aria-hidden="true" />
      <span>{{ error }}</span>
      <button type="button" class="cl-retry" @click="reload">
        <RefreshCw :size="13" aria-hidden="true" />重试
      </button>
    </div>

    <div v-else-if="!items.length" class="cl-state">
      <Inbox :size="18" aria-hidden="true" />
      <span>还没有私信，从作品或摄影师主页发起咨询吧。</span>
    </div>

    <template v-else>
      <p v-if="error" class="cl-banner" role="status">
        <AlertCircle :size="13" aria-hidden="true" />{{ error }}
        <button type="button" @click="poller.refresh()"><RefreshCw :size="12" aria-hidden="true" />刷新</button>
      </p>

      <ul class="cl-list">
        <li v-for="conversation in items" :key="conversation.id">
          <button
            type="button"
            class="cl-item"
            :class="conversation.id === props.activeId ? 'is-active' : ''"
            :aria-current="conversation.id === props.activeId ? 'true' : undefined"
            @click="emit('select', conversation)"
          >
            <span class="cl-avatar" aria-hidden="true">
              <img v-if="conversation.peer.avatar" :src="conversation.peer.avatar" alt="" loading="lazy" />
              <template v-else>{{ initial(conversation.peer.name) }}</template>
            </span>
            <span class="cl-copy">
              <span class="cl-head">
                <strong class="cl-name">{{ conversation.peer.name }}</strong>
                <time v-if="conversation.lastMessage" class="cl-time" :datetime="conversation.lastMessage.createdAt">
                  {{ formatTime(conversation.lastMessage.createdAt) }}
                </time>
              </span>
              <span class="cl-preview">{{ preview(conversation) }}</span>
            </span>
            <span v-if="conversation.unreadCount > 0" class="cl-badge" :aria-label="`${conversation.unreadCount} 条未读`">
              {{ conversation.unreadCount > 99 ? '99+' : conversation.unreadCount }}
            </span>
          </button>
        </li>
      </ul>

      <p v-if="moreError" class="cl-banner" role="alert">
        <AlertCircle :size="13" aria-hidden="true" />{{ moreError }}
        <button type="button" @click="loadMore"><RefreshCw :size="12" aria-hidden="true" />重试</button>
      </p>
      <div v-if="nextCursor" class="cl-more">
        <button type="button" :disabled="loadingMore" @click="loadMore">
          <LoaderCircle v-if="loadingMore" :size="13" class="cl-spin" aria-hidden="true" />
          {{ loadingMore ? '正在加载…' : '加载更多会话' }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.cl {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  color: var(--ink-950);
}

.cl-state {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 24px 12px;
  color: var(--ink-600);
  font-size: 13px;
  text-align: center;
}
.cl-state.is-error { color: var(--coral-dark); }

.cl-retry,
.cl-banner button,
.cl-more button {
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
.cl-more button:disabled { opacity: .6; cursor: default; }

.cl-banner {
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
.cl-banner button { margin-left: auto; }

.cl-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
}

.cl-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 1px solid transparent;
  border-radius: 14px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.cl-item:hover { background: var(--paper-100); }
.cl-item.is-active {
  background: color-mix(in srgb, var(--coral) 10%, var(--paper-50));
  border-color: color-mix(in srgb, var(--coral) 34%, var(--paper-200));
}

.cl-avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--paper-200);
  color: var(--ink-600);
  font-family: var(--display);
  font-size: 15px;
}
.cl-avatar img { width: 100%; height: 100%; object-fit: cover; }

.cl-copy { flex: 1; min-width: 0; display: grid; gap: 3px; }
.cl-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.cl-name { font-size: 13.5px; font-weight: 600; color: var(--ink-950); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cl-time { flex: none; font-size: 10.5px; color: var(--ink-400); }
.cl-preview { font-size: 12px; color: var(--ink-600); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.cl-badge {
  flex: none;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  background: var(--coral);
  color: var(--paper-50);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
}

.cl-more { display: flex; justify-content: center; }

.cl-spin { animation: cl-spin 1s linear infinite; }
@keyframes cl-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .cl-spin { animation: none; } }
</style>
