<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeft, Inbox, RefreshCw, X } from 'lucide-vue-next'
import { useRouter } from 'vue-router'
import ConversationList from '../messages/ConversationList.vue'
import MessageThread from '../messages/MessageThread.vue'
import { useInbox } from '../messages/useInbox'
import type { Conversation } from '../messages/types'
import { session } from '../../utils/session'
import { inboxBookingRoute } from './visitorRules'

/**
 * 顶栏铃铛打开的私信面板（访客体验窗口新增，只做壳）。
 * · 不自己轮询：未读数来自 useInbox() 的共享状态，会话列表和消息线程各自用 A2 已有的轮询器。
 * · 选中会话后右侧显示 MessageThread；窄屏变成单列，用「返回会话列表」切回。
 * · 切换账号（accountKey 变化）时清空选中会话，避免把上一个账号的对话留在屏幕上。
 * · 会话里点「发起约拍邀约」：对方是摄影师时跳到他主页并带上参考作品；否则只关闭面板。
 */
const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ (event: 'close'): void }>()

const panel = ref<HTMLElement | null>(null)
const selected = ref<Conversation | null>(null)
const router = useRouter()

const { unreadCount, refresh } = useInbox()
const accountKey = computed(() => (session.authed ? `${session.orderAccountId}|${session.loginName}` : ''))
const selfId = computed(() => session.orderAccountId || undefined)

let lastFocus: HTMLElement | null = null

function select(conversation: Conversation) {
  selected.value = conversation
  void refresh()
}

function backToList() {
  selected.value = null
}

function close() {
  emit('close')
}

// 会话里的「发起约拍邀约」：只有对方是摄影师时才跳到他主页并带参考作品，
// 否则（对方是客户 / 自己是摄影师）不跳转，只关闭面板——不能把客户当摄影师邀约。
function onBook(payload: { conversationId: string; workId?: string }) {
  const chat = selected.value
  const route = inboxBookingRoute(chat && { ...chat.peer, id: chat.photographerId }, payload.workId)
  emit('close')
  if (route) void router.push({ ...route, query: { ...route.query, invite: payload.conversationId } })
}

// 面板关闭后清掉选中会话：下次打开从列表开始，不会一进来就停在上次的对话
watch(() => props.open, async (open) => {
  if (open) {
    lastFocus = document.activeElement as HTMLElement | null
    document.body.classList.add('has-modal')
    void refresh()
    await nextTick()
    panel.value?.focus()
  } else {
    selected.value = null
    document.body.classList.remove('has-modal')
    lastFocus?.focus?.()
    lastFocus = null
  }
})

watch(accountKey, () => {
  selected.value = null
})

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key !== 'Escape') return
  // 让 DirectChatSheet 等其它弹层先处理自己的 Esc
  event.stopPropagation()
  close()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.body.classList.remove('has-modal')
  lastFocus?.focus?.()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="ip">
      <div v-if="open" class="ip-scrim" @click.self="close">
        <aside ref="panel" class="ip-panel" role="dialog" aria-modal="true" aria-labelledby="ip-title" tabindex="-1">
          <header class="ip-head">
            <button v-if="selected" type="button" class="ip-icon ip-back" aria-label="返回会话列表" @click="backToList">
              <ArrowLeft :size="17" aria-hidden="true" />
            </button>
            <span class="ip-title">
              <Inbox :size="17" aria-hidden="true" />
              <strong id="ip-title">{{ selected ? selected.peer.name : '私信' }}</strong>
              <small v-if="!selected && unreadCount > 0">{{ unreadCount }} 条未读</small>
            </span>
            <button type="button" class="ip-icon" aria-label="刷新私信" @click="refresh()">
              <RefreshCw :size="16" aria-hidden="true" />
            </button>
            <button type="button" class="ip-icon" aria-label="关闭私信" @click="close">
              <X :size="18" aria-hidden="true" />
            </button>
          </header>

          <div class="ip-body" :class="selected ? 'has-thread' : ''">
            <div class="ip-list" :class="selected ? 'is-hidden-narrow' : ''">
              <ConversationList :active-id="selected?.id" @select="select" />
            </div>
            <div v-if="selected" class="ip-thread">
              <MessageThread
                :key="selected.id"
                :peer-name="selected.peer.name"
                :can-book="selected.peer.role === 'photographer'"
                :conversation-id="selected.id"
                :self-id="selfId"
                @book="onBook"
              />
            </div>
            <p v-else class="ip-empty">选一条会话继续沟通。</p>
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ip-scrim {
  position: fixed;
  inset: 0;
  z-index: 205;
  display: flex;
  justify-content: flex-end;
  background: rgba(3, 6, 9, .55);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}
.ip-panel {
  width: min(880px, 100%);
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 18px 16px;
  background: var(--paper-50);
  border-left: 1px solid var(--paper-200);
  box-shadow: -24px 0 60px rgba(0, 0, 0, .28);
  color: var(--ink-950);
  outline: none;
  overflow: hidden;
}
.ip-head { display: flex; align-items: center; gap: 8px; padding-bottom: 12px; border-bottom: 1px solid var(--paper-200); }
.ip-title { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; }
.ip-title strong { font-family: var(--display); font-size: 16px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ip-title small { color: var(--ink-400); font-size: 11.5px; white-space: nowrap; }
.ip-icon {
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
.ip-icon:hover { background: var(--paper-100); }
.ip-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 14px; }
.ip-list { min-height: 0; overflow-y: auto; scrollbar-width: thin; }
.ip-thread { min-height: 0; display: flex; flex-direction: column; }
.ip-empty { margin: 0; color: var(--ink-400); font-size: 12.5px; align-self: center; justify-self: center; }

.ip-enter-active, .ip-leave-active { transition: opacity .24s ease; }
.ip-enter-active .ip-panel, .ip-leave-active .ip-panel { transition: transform .3s cubic-bezier(.2, .8, .2, 1); }
.ip-enter-from, .ip-leave-to { opacity: 0; }
.ip-enter-from .ip-panel, .ip-leave-to .ip-panel { transform: translateX(24px); }
.ip-leave-active { pointer-events: none; }

@media (prefers-reduced-motion: reduce) {
  .ip-enter-active, .ip-leave-active,
  .ip-enter-active .ip-panel, .ip-leave-active .ip-panel { transition-duration: .01ms; }
}
@media (max-width: 720px) {
  .ip-panel { width: 100%; border-left: 0; padding: 14px 14px 12px; }
  .ip-body { grid-template-columns: minmax(0, 1fr); }
  .ip-body.has-thread .ip-list { display: none; }
  .ip-empty { display: none; }
  .ip-enter-from .ip-panel, .ip-leave-to .ip-panel { transform: translateY(18px); }
}
</style>
