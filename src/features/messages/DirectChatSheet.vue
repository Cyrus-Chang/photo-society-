<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertCircle, LoaderCircle, MessageCircle, RefreshCw, X } from 'lucide-vue-next'
import type { WorkReference } from '../../types'
import MessageThread from './MessageThread.vue'
import { createConversation, getConversation, isAbortError, messageErrorText } from './api'
import type { Conversation } from './types'
import { session } from '../../utils/session'

/**
 * 全屏私信页，复用主页的参考作品与约拍状态。
 * · 打开时只解析会话（已有 conversationId 就取，否则按 photographerId 取/建），不发送任何消息、不通知对方。
 * · 待发送作品只是本地状态：可查看、可移除；只有用户点发送才随消息带上 workId。
 * · 关闭时恢复打开前的焦点；Esc 关闭。
 */
const props = defineProps<{
  open: boolean
  canBook: boolean
  sample: boolean
  photographerId: string
  conversationId?: string
  referenceWork?: WorkReference
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'book', payload: { conversationId: string; workId?: string }): void
  (event: 'opened', conversation: Conversation): void
}>()

const panel = ref<HTMLElement | null>(null)
const threadRef = ref<InstanceType<typeof MessageThread> | null>(null)

const conversation = ref<Conversation | null>(null)
const workRef = ref<WorkReference | undefined>(undefined)
const draft = ref('')
const loading = ref(false)
const error = ref('')

let lastFocus: HTMLElement | null = null
let generation = 0
let controller: AbortController | null = null

const ROLE_LABEL: Record<string, string> = { photographer: '摄影师', client: '客户' }

async function resolveConversation() {
  const gen = ++generation
  controller?.abort()
  const ctrl = new AbortController()
  controller = ctrl
  conversation.value = null
  error.value = ''
  loading.value = true
  try {
    const result = props.conversationId
      ? await getConversation(props.conversationId, ctrl.signal)
      : await createConversation(props.photographerId, ctrl.signal)
    if (gen !== generation) return
    conversation.value = result
    emit('opened', result)
    await nextTick()
    threadRef.value?.focus()
  } catch (err) {
    if (isAbortError(err) || gen !== generation) return
    error.value = messageErrorText(err, '会话打开失败，请重试。')
  } finally {
    if (gen === generation) loading.value = false
  }
}

function onBook(payload: { conversationId: string; workId?: string }) {
  emit('book', payload)
}

function removeWork() {
  workRef.value = undefined
}

async function onOpen() {
  lastFocus = document.activeElement as HTMLElement | null
  document.body.classList.add('has-modal')
  workRef.value = props.referenceWork
  await nextTick()
  panel.value?.focus()
  if (!conversation.value || conversation.value.photographerId !== props.photographerId || props.conversationId) {
    await resolveConversation()
  } else {
    threadRef.value?.focus()
  }
}

function onClose() {
  generation += 1
  controller?.abort()
  controller = null
  loading.value = false
  document.body.classList.remove('has-modal')
  lastFocus?.focus?.()
}

watch(() => props.open, (value) => { if (value) void onOpen(); else onClose() })
watch(() => props.referenceWork, (value) => { if (props.open) workRef.value = value })

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key !== 'Escape') return
  event.stopPropagation()
  emit('close')
}

function onScrim() {
  emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  if (props.open) void onOpen()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  controller?.abort()
  document.body.classList.remove('has-modal')
  lastFocus?.focus?.()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="dc">
      <div v-if="open" class="dc-scrim" @click.self="onScrim">
        <aside
          ref="panel"
          class="dc-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dc-title"
          tabindex="-1"
        >
          <header class="dc-head">
            <span class="dc-avatar" aria-hidden="true">
              <img v-if="conversation?.peer.avatar" :src="conversation.peer.avatar" alt="" />
              <MessageCircle v-else :size="18" />
            </span>
            <span class="dc-who">
              <strong id="dc-title">{{ conversation?.peer.name || '私信咨询' }}</strong>
              <small v-if="conversation">{{ ROLE_LABEL[conversation.peer.role] ?? '对方' }} · {{ sample ? '模拟收件账号' : '站内私信' }}</small>
              <small v-else>正在打开会话…</small>
            </span>
            <button type="button" class="dc-close" aria-label="关闭私信" @click="emit('close')">
              <X :size="18" aria-hidden="true" />
            </button>
          </header>

          <div v-if="loading && !conversation" class="dc-state">
            <LoaderCircle :size="18" class="dc-spin" aria-hidden="true" />
            <span>正在打开会话…</span>
          </div>

          <div v-else-if="error && !conversation" class="dc-state is-error">
            <AlertCircle :size="18" aria-hidden="true" />
            <p>{{ error }}</p>
            <button type="button" class="dc-retry" @click="resolveConversation">
              <RefreshCw :size="14" aria-hidden="true" />重试
            </button>
          </div>

          <MessageThread
            v-else-if="conversation"
            ref="threadRef"
            :can-book="canBook"
            :conversation-id="conversation.id"
            :reference-work="workRef"
            :draft="draft"
            :self-id="session.orderAccountId || undefined"
            @book="onBook"
            @remove-work="removeWork"
            @draft-change="draft = $event"
          />
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dc-scrim {
  --paper-50:#0e151c;
  --paper-100:#141f29;
  --paper-200:#2d3c49;
  --ink-400:#9baebb;
  --ink-600:#c2d0db;
  --ink-800:#dce6ea;
  --ink-950:#f6f3ef;
  --coral:#f39b78;
  --coral-dark:#ffa589;
  position: fixed;
  inset: 0;
  z-index: 210;
  display: flex;
  justify-content: center;
  background: #090f14;
}

.dc-panel {
  width: min(850px, 100%);
  border-right: 1px solid var(--paper-200);
  max-width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: clamp(18px,4vw,42px);
  background: var(--paper-50);
  border-left: 1px solid var(--paper-200);
  box-shadow: -24px 0 60px rgba(0, 0, 0, .28);
  color: var(--ink-950);
  outline: none;
  overflow: hidden;
}

.dc-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--paper-200);
}
.dc-avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--paper-200);
  color: var(--ink-600);
}
.dc-avatar img { width: 100%; height: 100%; object-fit: cover; }
.dc-who { flex: 1; min-width: 0; display: grid; gap: 2px; }
.dc-who strong { font-family: var(--display); font-size: 16px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-who small { font-size: 11.5px; color: var(--ink-400); }
.dc-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: transparent;
  color: var(--ink-600);
  cursor: pointer;
}
.dc-close:hover { background: var(--paper-100); }

.dc-state {
  flex: 1;
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 10px;
  color: var(--ink-600);
  font-size: 13px;
  text-align: center;
}
.dc-state.is-error { color: var(--coral-dark); }
.dc-state p { margin: 0; }
.dc-retry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid var(--paper-200);
  border-radius: 999px;
  background: var(--paper-50);
  color: var(--ink-600);
  font-size: 12.5px;
  cursor: pointer;
}

.dc-enter-active, .dc-leave-active { transition: opacity .24s ease; }
.dc-enter-active .dc-panel, .dc-leave-active .dc-panel { transition: transform .3s cubic-bezier(.2, .8, .2, 1); }
.dc-enter-from, .dc-leave-to { opacity: 0; }
.dc-enter-from .dc-panel, .dc-leave-to .dc-panel { transform: translateX(24px); }
.dc-leave-active { pointer-events: none; }

.dc-spin { animation: dc-spin 1s linear infinite; }
@keyframes dc-spin { to { transform: rotate(360deg); } }

@media (prefers-reduced-motion: reduce) {
  .dc-enter-active, .dc-leave-active,
  .dc-enter-active .dc-panel, .dc-leave-active .dc-panel { transition-duration: .01ms; }
  .dc-spin { animation: none; }
}

@media (max-width: 640px) {
  .dc-panel {
    width: 100%;
    border-left: 0;
    border-radius: 0;
    padding: 14px 14px 12px;
  }
  .dc-enter-from .dc-panel, .dc-leave-to .dc-panel { transform: translateY(18px); }
}
</style>
