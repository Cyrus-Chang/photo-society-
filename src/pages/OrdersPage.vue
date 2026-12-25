<script setup lang="ts">
import OrderDelivery from '../components/OrderDelivery.vue'
import { ArrowRight, CalendarDays, Clock3, Loader2, MapPin, MessageCircle, Send, Wallpaper } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BaseModal from '../components/BaseModal.vue'
import { orders as demoOrders } from '../data/mock'
import { ordersDemoEnabled } from '../router'
import { ApiError } from '../services/api'
import { getOrder, getOrderMessages, getOrders, sendOrderMessage, updateOrderStatus } from '../services/orderApi'
import type { OrderAction, OrderDetail, OrderMessage, OrderStatus, OrderSummary, OrderTerms } from '../types'
import { openWallpaperPicker } from '../utils/personalize'

const labels = {
  pending: '待确认', confirmed: '已确认', 'shooting-done': '待结清',
  settled: '已结清', cancelled: '已取消', declined: '已拒绝', expired: '已过期'
} satisfies Record<OrderStatus, string>
const filters = ['', 'pending', 'confirmed', 'shooting-done', 'settled', 'cancelled', 'declined', 'expired'] as const
const actionInfo: Record<OrderAction, { label: string; status: OrderStatus; confirm?: string }> = {
  accept: { label: '接受邀约', status: 'confirmed' },
  decline: { label: '拒绝邀约', status: 'declined', confirm: '拒绝后，这张邀约将结束。' },
  cancel: { label: '取消订单', status: 'cancelled', confirm: '取消后，双方仍可查看订单历史。' },
  mark_shooting_done: { label: '拍摄完成', status: 'shooting-done' },
  record_settlement: { label: '登记线下结清', status: 'settled', confirm: '请在双方线下结清后登记。' }
}

const route = useRoute()
const router = useRouter()
const demo = computed(() => route.name === 'orders-demo' || route.name === 'order-demo')
const id = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const hasStatus = (status: string): status is OrderStatus => Object.hasOwnProperty.call(labels, status)
const status = computed(() => typeof route.query.status === 'string' && hasStatus(route.query.status) ? route.query.status : undefined)
const state = ref<'loading' | 'ready' | 'empty' | 'filtered-empty' | 'failed' | 'auth' | 'demo' | 'missing'>('loading')
const items = ref<OrderSummary[]>([])
const order = ref<OrderDetail | null>(null)
const cursor = ref<string | null>(null)
const mainError = ref('')
const pageError = ref('')
const actionError = ref('')
const actionNote = ref('')
const paging = ref(false)
const pending = ref<Record<string, boolean>>({})
const confirmAction = ref<{ order: OrderSummary; action: OrderAction } | null>(null)
const operationKeys = new Map<string, string>()

const threadLoading = ref(false)
const threadError = ref('')
const sendError = ref('')
const messages = ref<OrderMessage[]>([])
const threadCursor = ref<string | null>(null)
const draft = ref('')
const sending = ref(false)
const composer = ref<HTMLTextAreaElement>()
const historyHeading = ref<HTMLElement>()
const contactReady = computed(() => !!order.value && hasStatus(order.value.status)
  && order.value.contact.state === 'available' && order.value.contact.kind === 'order_thread'
  && !!order.value.contact.path)
const rateLimited = ref(false)
let cooldownTimer: number | undefined
let pageRequest: AbortController | undefined
let threadRequest: AbortController | undefined
let sendReceipt: { orderId: string; content: string; key: string } | undefined
let active = true
let accountRevision = 0

const signedOutLink = computed(() => ({
  name: 'login', query: { redirect: route.fullPath }
}))
const listLink = computed(() => ({
  name: demo.value ? 'orders-demo' : 'orders', query: status.value ? { status: status.value } : undefined
}))
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
const formatTime = (value?: string | null) => value && !Number.isNaN(Date.parse(value)) ? dateTime.format(new Date(value)) : ''
const statusName = (value: string) => hasStatus(value) ? labels[value] : '状态待同步'
const termsTime = (terms: OrderTerms) => [terms.date, terms.time].filter(Boolean).join(' ') || '未填写'
const roleName = (role: string) => role === 'initiator' ? '发起人' : role === 'recipient' ? '接收人' : '系统'
const errorText = (error: unknown, fallback: string) =>
  error instanceof ApiError || (error instanceof Error && !['TypeError', 'SyntaxError', 'TimeoutError', 'AbortError'].includes(error.name))
    ? error.message : fallback

function orderLink(orderId: string, contact = false) {
  return {
    name: demo.value ? 'order-demo' : 'order-detail',
    params: { id: orderId },
    query: { ...(status.value ? { status: status.value } : {}), ...(contact ? { contact: '1' } : {}) }
  }
}

function authFailed(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 401) return false
  items.value = []
  order.value = null
  messages.value = []
  threadRequest?.abort()
  confirmAction.value = null
  draft.value = ''
  operationKeys.clear()
  sendReceipt = undefined
  state.value = 'auth'
  return true
}

function startCooldown(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 429) return
  rateLimited.value = true
  window.clearTimeout(cooldownTimer)
  cooldownTimer = window.setTimeout(() => { rateLimited.value = false }, Math.min(error.retryAfter || 2, 2147483) * 1000)
}

function loadDemo() {
  const source = demoOrders.map((sample): OrderSummary => ({
    ...sample, id: `demo-${sample.id}`, source: 'demo', participantRole: 'initiator',
    counterparty: { displayName: sample.photographerName, avatarUrl: sample.photographerAvatar || null },
    version: 1, createdAt: '', expiresAt: null, allowedActions: [],
    contact: { state: 'unavailable', canReadHistory: false, reason: null }
  }))
  items.value = status.value ? source.filter((sample) => sample.status === status.value) : source
  const sample = source.find((entry) => entry.id === id.value)
  order.value = sample ? {
    ...sample,
    requested: { submittedAt: '', startsAt: null, endsAt: null, date: sample.date, time: sample.time,
      location: sample.location, price: sample.price },
    confirmation: null, history: [], historyComplete: false
  } : null
  state.value = id.value && !sample ? 'missing' : 'demo'
}

async function loadPage(keepList = false) {
  pageRequest?.abort()
  threadRequest?.abort()
  const request = pageRequest = new AbortController()
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)])
  mainError.value = ''
  pageError.value = ''
  paging.value = false
  cursor.value = null
  if (demo.value) { loadDemo(); return }
  if (!keepList) {
    items.value = []
    order.value = null
    messages.value = []
    draft.value = ''
    sendReceipt = undefined
    state.value = 'loading'
  }
  try {
    if (id.value) {
      const detail = await getOrder(id.value, signal)
      if (request.signal.aborted) return
      order.value = detail
      state.value = 'ready'
      if (detail.contact.canReadHistory) void loadThread(false, route.query.contact === '1')
    } else {
      const result = await getOrders(status.value, undefined, signal)
      if (request.signal.aborted) return
      items.value = result.items
      cursor.value = result.nextCursor
      state.value = result.items.length ? 'ready' : result.hasOrders ? 'filtered-empty' : 'empty'
    }
  } catch (error) {
    if (request.signal.aborted || authFailed(error)) return
    startCooldown(error)
    if (id.value && error instanceof ApiError && error.status === 404) {
      state.value = 'missing'
      return
    }
    mainError.value = errorText(error, '暂时无法读取约拍，请重试。')
    if (!keepList || !items.value.length) state.value = 'failed'
  }
}

async function moreOrders() {
  if (!cursor.value || paging.value || rateLimited.value) return
  const request = pageRequest
  if (!request) return
  paging.value = true
  pageError.value = ''
  try {
    const result = await getOrders(status.value, cursor.value, AbortSignal.any([request.signal, AbortSignal.timeout(10000)]))
    if (request.signal.aborted) return
    const existing = new Set(items.value.map((entry) => entry.id))
    items.value = [...items.value, ...result.items.filter((entry) => !existing.has(entry.id))]
    cursor.value = result.nextCursor
  } catch (error) {
    if (request.signal.aborted || authFailed(error)) return
    startCooldown(error)
    if (error instanceof ApiError && error.code === 'INVALID_CURSOR') {
      await loadPage(true)
    } else {
      pageError.value = errorText(error, '这页订单读取失败，请重试。')
    }
  } finally {
    if (!request.signal.aborted) paging.value = false
  }
}

async function loadThread(older = false, focus = false) {
  if (!order.value?.contact.canReadHistory || (older && !threadCursor.value)) return
  const currentId = order.value.id
  threadRequest?.abort()
  const request = threadRequest = new AbortController()
  if (!older) threadCursor.value = null
  threadLoading.value = true
  threadError.value = ''
  try {
    const result = await getOrderMessages(currentId, older ? threadCursor.value ?? undefined : undefined,
      AbortSignal.any([request.signal, AbortSignal.timeout(10000)]))
    if (request.signal.aborted) return
    const existing = new Set(messages.value.map((message) => message.id))
    messages.value = older ? [...result.messages.filter((message) => !existing.has(message.id)), ...messages.value] : result.messages
    threadCursor.value = result.nextCursor
  } catch (error) {
    if (request.signal.aborted || authFailed(error)) return
    startCooldown(error)
    if (older && error instanceof ApiError && error.code === 'INVALID_CURSOR') {
      await loadThread()
      return
    }
    threadError.value = errorText(error, '暂时无法读取留言，请重试。')
  } finally {
    if (!request.signal.aborted) {
      threadLoading.value = false
      if (focus && contactReady.value) {
        await nextTick()
        composer.value?.focus()
      }
    }
  }
}

function chooseAction(entry: OrderSummary, action: OrderAction) {
  if (pending.value[entry.id] || demo.value || rateLimited.value || !entry.allowedActions.includes(action)) return
  if (actionInfo[action].confirm) confirmAction.value = { order: entry, action }
  else void runAction(entry, action)
}

async function runAction(entry: OrderSummary, action: OrderAction) {
  if (pending.value[entry.id] || demo.value || rateLimited.value) return
  const revision = accountRevision
  confirmAction.value = null
  const signature = `${entry.id}:${entry.version}:${action}`
  const operationKey = operationKeys.get(signature) ?? crypto.randomUUID()
  operationKeys.set(signature, operationKey)
  pending.value[entry.id] = true
  actionError.value = ''
  actionNote.value = ''
  try {
    const updated = await updateOrderStatus(entry.id, actionInfo[action].status, entry.version, operationKey)
    if (!active || accountRevision !== revision) return
    operationKeys.delete(signature)
    if (order.value?.id === entry.id) {
      order.value = updated
    } else {
      items.value = items.value.map((item) => item.id === updated.id ? updated : item)
        .filter((item) => !status.value || item.status === status.value)
      await loadPage(true)
    }
    actionNote.value = `订单已更新为「${statusName(updated.status)}」。`
  } catch (error) {
    if (!active || accountRevision !== revision || authFailed(error)) return
    startCooldown(error)
    if (error instanceof ApiError && [403, 409].includes(error.status)) {
      operationKeys.delete(signature)
      await loadPage(true)
    }
    actionError.value = errorText(error, '暂时无法确认订单是否更新，请重试。')
  } finally {
    if (accountRevision === revision) delete pending.value[entry.id]
  }
}

async function sendReply() {
  const entry = order.value
  const content = draft.value.trim()
  if (!entry || !contactReady.value || !content || content.length > 1000 || sending.value || rateLimited.value) return
  const revision = accountRevision
  if (sendReceipt?.orderId !== entry.id || sendReceipt.content !== content) {
    sendReceipt = { orderId: entry.id, content, key: crypto.randomUUID() }
  }
  sending.value = true
  sendError.value = ''
  try {
    await sendOrderMessage(entry.id, content, sendReceipt.key)
    if (!active || accountRevision !== revision) return
    if (draft.value.trim() === content) draft.value = ''
    sendReceipt = undefined
    await loadThread()
  } catch (error) {
    if (!active || accountRevision !== revision || authFailed(error)) return
    startCooldown(error)
    if (error instanceof ApiError && error.status === 403) {
      try {
        const latest = await getOrder(entry.id)
        if (!active || accountRevision !== revision) return
        order.value = latest
      } catch (refreshError) {
        if (!active || accountRevision !== revision || authFailed(refreshError)) return
      }
    }
    sendError.value = errorText(error, '暂时无法确认留言是否送达，请重试。')
  } finally {
    if (accountRevision === revision) sending.value = false
  }
}

function focusThread() {
  if (contactReady.value) composer.value?.focus()
  else historyHeading.value?.focus()
}

function sessionChanged(event: StorageEvent) {
  if (event.key !== 'paishe.session.v1' || demo.value) return
  accountRevision++
  pending.value = {}
  sending.value = false
  confirmAction.value = null
  actionError.value = ''
  actionNote.value = ''
  sendError.value = ''
  operationKeys.clear()
  void loadPage()
}

watch(() => route.fullPath, () => { void loadPage() }, { immediate: true })
window.addEventListener('storage', sessionChanged)
onBeforeUnmount(() => {
  active = false
  pageRequest?.abort()
  threadRequest?.abort()
  window.clearTimeout(cooldownTimer)
  window.removeEventListener('storage', sessionChanged)
})
</script>

<template>
  <div class="orders-page">
    <section class="simple-page-head">
      <div>
        <p class="kicker"><span class="kicker-line" />我的约拍</p>
        <h1 v-if="!id">把每一次见面，<br /><em>留在同一条时间线上。</em></h1>
        <h1 v-else>{{ order?.title || '约拍详情' }}</h1>
      </div>
      <div class="orders-head-actions">
        <RouterLink v-if="id" class="text-button" :to="listLink">返回列表</RouterLink>
        <RouterLink v-if="demo" class="text-button" :to="{ name: 'orders' }">返回我的约拍</RouterLink>
        <RouterLink v-else-if="!id && ordersDemoEnabled" class="text-button" :to="{ name: 'orders-demo' }">查看演示</RouterLink>
        <button v-if="!demo && !id" class="wallpaper-entry" type="button" @click="openWallpaperPicker()"><Wallpaper :size="14" />换壁纸</button>
      </div>
    </section>

    <p v-if="demo" class="order-demo-banner" role="status"><strong>演示数据</strong> · 样例可供浏览。</p>

    <nav v-if="!id && state !== 'auth'" class="order-filters" aria-label="约拍状态筛选">
      <RouterLink v-for="filter in filters" :key="filter" :class="{ active: (status || '') === filter }"
        :aria-current="(status || '') === filter ? 'page' : undefined"
        :to="{ name: demo ? 'orders-demo' : 'orders', query: filter ? { status: filter } : {} }">
        {{ filter ? labels[filter] : '全部' }}
      </RouterLink>
    </nav>

    <section class="orders-list" :aria-label="id ? '约拍详情' : '约拍列表'">
      <p v-if="state === 'loading'" class="order-action-msg" role="status"><Loader2 :size="16" />{{ id ? '正在读取详情…' : '正在读取约拍订单…' }}</p>
      <div v-else-if="state === 'auth'" class="empty-state">
        <h2>请登录拍社账号</h2>
        <p>登录后可以查看和处理参与的约拍。</p>
        <RouterLink class="button button-primary" :to="signedOutLink">登录拍社</RouterLink>
      </div>
      <div v-else-if="state === 'missing'" class="empty-state">
        <h2>订单不存在或无权查看</h2>
        <RouterLink class="button button-secondary" :to="listLink">返回列表</RouterLink>
      </div>
      <div v-if="mainError" class="order-action-msg is-error" role="alert">
        {{ mainError }} <button class="text-button" type="button" :disabled="rateLimited" @click="loadPage()">重试</button>
      </div>
      <p v-if="actionError" class="order-action-msg is-error" role="alert">{{ actionError }}</p>
      <p v-else-if="actionNote" class="order-action-msg" role="status">{{ actionNote }}</p>

      <template v-if="!id && (state === 'ready' || state === 'demo')">
        <article v-for="entry in items" :key="entry.id" class="order-card">
          <div class="order-card-main">
            <div class="order-status" :class="entry.status"><i />{{ statusName(entry.status) }}</div>
            <h2>{{ entry.title }}</h2>
            <div class="order-meta">
              <span v-if="entry.location"><MapPin :size="14" />{{ entry.location }}</span>
              <span v-if="entry.date"><CalendarDays :size="14" />{{ entry.date }}</span>
              <span v-if="entry.time"><Clock3 :size="14" />{{ entry.time }}</span>
            </div>
            <div class="order-photographer">
              <img v-if="entry.counterparty.avatarUrl" :src="entry.counterparty.avatarUrl" alt="" />
              <span>{{ entry.participantRole === 'recipient' ? '邀约人' : '摄影师' }} <strong>{{ entry.counterparty.displayName || '待补充' }}</strong></span>
            </div>
          </div>
          <div class="order-card-side">
            <span class="order-id">{{ entry.id }}<template v-if="formatTime(entry.updatedAt)"> · {{ formatTime(entry.updatedAt) }}</template></span>
            <strong>{{ entry.price }}</strong>
            <div>
              <RouterLink v-if="!demo && hasStatus(entry.status) && entry.contact.state === 'available'"
                class="button button-ghost button-small" :to="orderLink(entry.id, true)"><MessageCircle :size="15" />联系 TA</RouterLink>
              <RouterLink class="text-button" :to="orderLink(entry.id)">查看详情 <ArrowRight :size="14" /></RouterLink>
            </div>
            <div v-if="!demo && hasStatus(entry.status) && entry.allowedActions.length" class="order-actions">
              <button v-for="action in entry.allowedActions" :key="action" class="order-action"
                :class="{ 'is-danger': action === 'cancel' || action === 'decline' }" type="button"
                :disabled="pending[entry.id] || rateLimited || !!confirmAction" @click="chooseAction(entry, action)">
                <Loader2 v-if="pending[entry.id]" :size="13" />{{ actionInfo[action].label }}
              </button>
            </div>
          </div>
        </article>
        <p v-if="pageError" class="order-action-msg is-error" role="alert">{{ pageError }}</p>
        <button v-if="cursor" class="button button-secondary" type="button" :disabled="paging || rateLimited" @click="moreOrders">
          {{ paging ? '正在加载…' : pageError ? '重试加载' : '加载更多' }}
        </button>
      </template>

      <div v-if="state === 'empty'" class="empty-state">
        <h2>还没有约拍</h2>
        <RouterLink class="button button-primary" to="/discover">去找摄影师</RouterLink>
      </div>
      <div v-else-if="state === 'filtered-empty' || (!id && state === 'demo' && !items.length)" class="empty-state">
        <h2>没有此状态的约拍</h2>
        <RouterLink class="button button-secondary" :to="{ name: demo ? 'orders-demo' : 'orders' }">查看全部</RouterLink>
      </div>

      <article v-if="id && order" class="order-detail">
        <header class="order-detail-head">
          <div>
            <p class="order-id">{{ order.id }}</p>
            <span class="order-status" :class="order.status"><i />{{ statusName(order.status) }}</span>
            <p>{{ order.counterparty.displayName || '待补充' }}<template v-if="formatTime(order.updatedAt)"> · 更新于 {{ formatTime(order.updatedAt) }}</template></p>
            <p v-if="order.status === 'pending' && order.expiresAt">邀约截止 {{ formatTime(order.expiresAt) }}</p>
          </div>
          <button v-if="contactReady" class="button button-secondary" type="button" @click="focusThread"><MessageCircle :size="15" />联系 TA</button>
        </header>
        <div v-if="!demo && hasStatus(order.status) && order.allowedActions.length" class="order-actions">
          <button v-for="action in order.allowedActions" :key="action" class="order-action"
            :class="{ 'is-danger': action === 'cancel' || action === 'decline' }" type="button"
            :disabled="pending[order.id] || rateLimited || !!confirmAction" @click="chooseAction(order, action)">
            <Loader2 v-if="pending[order.id]" :size="13" />{{ actionInfo[action].label }}
          </button>
        </div>

        <section class="order-detail-section">
          <h2>发起时填写</h2>
          <dl v-if="order.requested" class="order-dialog-facts">
            <div><dt>发起时间</dt><dd>{{ formatTime(order.requested.submittedAt) || '未记录' }}</dd></div>
            <div><dt>期望时段</dt><dd>{{ termsTime(order.requested) }}</dd></div>
            <div><dt>地点</dt><dd>{{ order.requested.location || '未填写' }}</dd></div>
            <div><dt>费用</dt><dd>{{ order.requested.price || '未填写' }}</dd></div>
            <div v-if="order.requested.scope"><dt>拍摄需求</dt><dd>{{ order.requested.scope }}</dd></div>
          </dl>
          <p v-else>无可核验的发起记录。</p>
          <p v-if="order.referenceWork">参考作品 · <template v-if="order.referenceWork.status === 'unavailable' && !order.referenceWork.title">原参考作品已不可用</template><template v-else>{{ order.referenceWork.title || order.referenceWork.id }}<template v-if="order.referenceWork.status === 'unavailable'">（已不可用）</template></template></p>
        </section>

        <section class="order-detail-section">
          <h2>已确认内容</h2>
          <dl v-if="order.confirmation" class="order-dialog-facts">
            <div><dt>确认人及时间</dt><dd>{{ roleName(order.confirmation.confirmedByRole) }} · {{ formatTime(order.confirmation.confirmedAt) }}</dd></div>
            <div><dt>确认时段</dt><dd>{{ termsTime(order.confirmation.terms) }}</dd></div>
            <div><dt>地点</dt><dd>{{ order.confirmation.terms.location || '待确认' }}</dd></div>
            <div><dt>费用</dt><dd>{{ order.confirmation.terms.price || '面议' }}</dd></div>
            <div v-if="order.confirmation.terms.scope"><dt>拍摄需求</dt><dd>{{ order.confirmation.terms.scope }}</dd></div>
          </dl>
          <p v-else>{{ !order.historyComplete ? '无可核验的确认记录。' : '尚未确认。' }}</p>
        </section>

        <section class="order-detail-section">
          <h2>变更记录</h2>
          <p v-if="!order.historyComplete">部分历史未留存可核验记录。</p>
          <ol v-if="order.history.length" class="order-history">
            <li v-for="event in order.history" :key="event.seq">
              <span>{{ event.from ? `${statusName(event.from)} → ` : '' }}{{ statusName(event.to) }}</span>
              <small>{{ roleName(event.actorRole) }} · {{ formatTime(event.at) }}</small>
            </li>
          </ol>
        </section>

        <OrderDelivery v-if="!demo && ['confirmed', 'shooting-done', 'settled'].includes(order.status)" :key="order.id" :id="order.id" />
        <section v-if="!demo" class="order-detail-section" aria-label="订单留言">
          <div class="order-thread-head">
            <h2 ref="historyHeading" tabindex="-1">订单留言</h2>
            <button v-if="order.contact.canReadHistory" class="text-button" type="button" :disabled="threadLoading || rateLimited"
              @click="loadThread()">{{ threadLoading ? '读取中…' : threadError ? '重试读取' : '刷新留言' }}</button>
          </div>
          <p v-if="!contactReady && order.contact.reason === 'ORDER_CLOSED'">订单已结束，可查看获授权的历史留言。</p>
          <p v-else-if="!contactReady && order.contact.reason === 'CHANNEL_UNAVAILABLE'">订单留言暂不可用。</p>
          <p v-else-if="!contactReady">当前订单没有可用的发送权限。</p>
          <p v-if="threadError" class="order-thread-error" role="alert">{{ threadError }}</p>
          <p v-if="threadLoading && !messages.length" role="status">正在读取留言…</p>
          <p v-else-if="!threadError && !messages.length && order.contact.canReadHistory">暂无留言。</p>
          <button v-if="threadCursor" class="text-button" type="button" :disabled="threadLoading || rateLimited" @click="loadThread(true)">读取更早留言</button>
          <ul v-if="messages.length" class="order-thread-list">
            <li v-for="message in messages" :key="message.id" class="order-thread-item"
              :class="{ 'is-mine': message.senderRole === order.participantRole }">
              <span class="order-thread-who">{{ message.displayName }} · {{ formatTime(message.createdAt) }}</span>
              <p>{{ message.content }}</p>
            </li>
          </ul>
          <p v-if="sendError" class="order-thread-error" role="alert">{{ sendError }}</p>
          <form v-if="contactReady" @submit.prevent="sendReply">
            <label class="order-thread-field">
              <span class="sr-only">订单留言</span>
              <textarea ref="composer" v-model="draft" rows="3" maxlength="1000" placeholder="给对方留一句话" :disabled="sending" />
            </label>
            <button class="button button-primary button-small" type="submit" :disabled="sending || rateLimited || !draft.trim()">
              <Loader2 v-if="sending" :size="14" /><Send v-else :size="14" />{{ sending ? '发送中…' : '发送留言' }}
            </button>
          </form>
        </section>
      </article>

      <BaseModal :open="Boolean(confirmAction)" labelled-by="order-confirm-title" @close="confirmAction = null">
        <div v-if="confirmAction" class="order-confirm">
          <h2 id="order-confirm-title">{{ actionInfo[confirmAction.action].label }}</h2>
          <p>{{ actionInfo[confirmAction.action].confirm }}</p>
          <button class="order-action is-primary" type="button" :disabled="rateLimited" @click="runAction(confirmAction.order, confirmAction.action)">确认{{ actionInfo[confirmAction.action].label }}</button>
          <button class="text-button" type="button" @click="confirmAction = null">返回</button>
        </div>
      </BaseModal>
    </section>
  </div>
</template>

<style scoped>
/* 壁纸层在 App.vue 里是 fixed 的 z-index:0 节点，页面内容抬到它上面 */
.orders-page { position: relative; z-index: 1; }
/* 2026-11-16 用户：全局壁纸入口（和个人信息、摄影工作台共用一张） */
.orders-head-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.wallpaper-entry {
  display: inline-flex; align-items: center; gap: 6px; min-height: 36px;
  padding: 0 14px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(238, 242, 245, .16); background: rgba(238, 242, 245, .04);
  color: rgba(238, 242, 245, .72); font-size: 11.5px;
  transition: border-color .2s ease, color .2s ease, background .2s ease;
}
.wallpaper-entry:hover { border-color: rgba(233, 139, 107, .55); background: rgba(233, 139, 107, .12); color: #ffd9c9; }
.wallpaper-entry:focus-visible { outline: 2px solid rgba(233, 139, 107, .7); outline-offset: 2px; }

/* ===== 2026-11-16 用户：圆角 + 液态渐变玻璃（替换原来的灰底分行） ===== */
.orders-page {
  --lg-line: rgba(255, 255, 255, .17);
  --lg-warm: rgba(233, 139, 107, .24);
  --lg-cool: rgba(112, 146, 214, .22);
  --lg-teal: rgba(108, 188, 176, .16);
}
.orders-page .wallpaper-entry {
  border-color: rgba(255, 255, 255, .18);
  background: linear-gradient(160deg, rgba(255, 255, 255, .09), rgba(255, 255, 255, .03));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .16);
}
.orders-page .orders-head-actions .button-secondary {
  border-radius: 999px; border: 1px solid rgba(255, 255, 255, .18);
  background: linear-gradient(160deg, rgba(255, 255, 255, .10), rgba(255, 255, 255, .035));
  color: #eef2f5; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .16);
}
.orders-page .orders-head-actions .button-secondary:hover { border-color: rgba(233, 139, 107, .55); color: #ffd9c9; }

.orders-page .order-filters {
  width: fit-content; max-width: 100%; margin: 16px 3vw 4px;
  padding: 6px; gap: 4px; flex-wrap: nowrap; overflow-x: auto;
  border: 1px solid var(--lg-line); border-radius: 999px;
  background:
    radial-gradient(130% 170% at 0% 0%, rgba(233, 139, 107, .18), transparent 56%),
    radial-gradient(130% 170% at 100% 120%, var(--lg-cool), transparent 62%),
    linear-gradient(160deg, rgba(255, 255, 255, .09), rgba(255, 255, 255, .035));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .18), 0 22px 55px -36px rgba(0, 0, 0, 1);
  backdrop-filter: blur(16px) saturate(150%);
  -webkit-backdrop-filter: blur(16px) saturate(150%);
}
.orders-page .order-filters button {
  padding: 8px 17px; border: 1px solid transparent; border-radius: 999px;
  color: rgba(238, 242, 245, .6); font-size: 11.5px; white-space: nowrap;
  transition: color .2s ease, background .2s ease, border-color .2s ease;
}
.orders-page .order-filters button:hover { color: #eef2f5; background: rgba(255, 255, 255, .06); }
.orders-page .order-filters button.active {
  color: #1b2225; border-color: transparent;
  background: linear-gradient(135deg, #f4a688 0%, #e9896b 56%, #d9734f 100%);
  box-shadow: 0 10px 26px -12px rgba(233, 139, 107, .6), inset 0 1px 0 rgba(255, 255, 255, .38);
}

.orders-page .orders-list { padding-top: 20px; }
.orders-page .order-card {
  position: relative; isolation: isolate; overflow: hidden;
  margin: 0 0 14px; padding: 24px 26px;
  border: 1px solid var(--lg-line); border-radius: 24px;
  background:
    radial-gradient(120% 150% at 4% -10%, var(--lg-warm), transparent 55%),
    radial-gradient(110% 130% at 104% 112%, var(--lg-cool), transparent 62%),
    linear-gradient(158deg, rgba(255, 255, 255, .105), rgba(255, 255, 255, .038) 46%, rgba(255, 255, 255, .072));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .20), inset 0 -1px 0 rgba(255, 255, 255, .05), 0 34px 80px -44px rgba(0, 0, 0, 1);
  backdrop-filter: blur(18px) saturate(150%);
  -webkit-backdrop-filter: blur(18px) saturate(150%);
  transition: border-color .25s ease, transform .25s ease, box-shadow .25s ease;
}
.orders-page .order-card::before {
  content: ''; position: absolute; inset: -35% -18%; z-index: -1; pointer-events: none;
  background:
    radial-gradient(36% 42% at 28% 30%, rgba(244, 166, 136, .32), transparent 62%),
    radial-gradient(34% 40% at 74% 70%, rgba(112, 146, 214, .30), transparent 64%),
    radial-gradient(28% 34% at 58% 8%, rgba(108, 188, 176, .16), transparent 66%);
  filter: blur(40px); opacity: .9;
  animation: ps-glass-drift 18s ease-in-out infinite alternate;
}
.orders-page .order-card:hover {
  border-color: rgba(255, 255, 255, .28); transform: translateY(-2px);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .24), 0 40px 90px -44px rgba(0, 0, 0, 1);
}
@keyframes ps-glass-drift {
  from { transform: translate3d(-3%, -2%, 0) scale(1); }
  to { transform: translate3d(4%, 3%, 0) scale(1.12); }
}
.orders-page .order-status {
  display: inline-flex; align-items: center; gap: 6px; width: fit-content;
  padding: 3px 10px; margin-bottom: 9px; border-radius: 999px;
  background: rgba(255, 255, 255, .07); border: 1px solid rgba(255, 255, 255, .12);
  color: #a7d8bb; font-size: 10px; letter-spacing: .02em;
}
.orders-page .order-status.pending { color: #e8c58a; }
.orders-page .order-status.confirmed { color: #a7d8bb; }
.orders-page .order-status.shooting-done { color: #f2a080; }
.orders-page .order-status.settled { color: #9fb3c8; }
.orders-page .order-card-side strong { color: #ffd9c9; font-family: 'Noto Serif SC', 'Songti SC', serif; font-size: 25px; letter-spacing: -.02em; }
.orders-page .order-card-side .button-ghost {
  min-height: 38px; padding: 0 16px; border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, .20);
  background: linear-gradient(160deg, rgba(255, 255, 255, .10), rgba(255, 255, 255, .035));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .16); color: #eef2f5;
}
.orders-page .order-card-side .button-ghost:hover { border-color: rgba(233, 139, 107, .6); background: rgba(233, 139, 107, .14); }

.orders-page .order-timeline {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px;
  margin: 44px 3vw 0; background: none;
}
.orders-page .order-timeline > div {
  padding: 22px; border: 1px solid rgba(255, 255, 255, .14); border-radius: 20px;
  background:
    radial-gradient(130% 150% at 0% 0%, rgba(112, 146, 214, .16), transparent 60%),
    linear-gradient(160deg, rgba(255, 255, 255, .085), rgba(255, 255, 255, .03));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14);
  backdrop-filter: blur(14px) saturate(140%);
  -webkit-backdrop-filter: blur(14px) saturate(140%);
}
@media (max-width: 720px) {
  .orders-page .order-filters { margin-left: 0; margin-right: 0; max-width: 100%; }
  .orders-page .order-card { padding: 20px; border-radius: 20px; }
  /* 2026-11-17 P0：窄屏下卡片改纵向堆叠，否则新加的状态按钮会把正文列挤成一条竖线 */
  .orders-page .order-card { flex-direction: column; gap: 16px; }
  .orders-page .order-card-side { align-items: flex-start; min-width: 0; gap: 10px; }
  .orders-page .order-timeline { grid-template-columns: 1fr; margin: 32px 0 0; }
}
@media (prefers-reduced-motion: reduce) {
  .orders-page .order-card::before { animation: none; }
  .orders-page .order-card:hover { transform: none; }
}

/* ===== 2026-11-17 订单详情 + 真实对话（此前「联系 TA」「查看详情」都没有 click） ===== */
.order-dialog-kicker { margin: 0 0 8px; color: #e9896b; font-size: 10px; letter-spacing: .18em; text-transform: uppercase; }
.order-dialog-meta { margin: 6px 0 18px; color: rgba(238, 242, 245, .58); font-size: 12px; }
.order-dialog-facts {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 22px;
  margin: 0 0 20px; padding: 16px 0 0; border-top: 1px solid rgba(238, 242, 245, .12);
}
.order-dialog-facts dt { color: rgba(238, 242, 245, .45); font-size: 10px; letter-spacing: .12em; text-transform: uppercase; margin-bottom: 4px; }
.order-dialog-facts dd { margin: 0; color: #eef2f5; font-size: 14px; }
.order-dialog-facts dd.is-confirmed { color: #7fd1a8; }
.order-dialog-facts dd.is-pending { color: #e9896b; }

.order-thread { border-top: 1px solid rgba(238, 242, 245, .12); padding-top: 18px; }
.order-thread-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.order-thread-head h3 { margin: 0; font-family: 'Noto Serif SC', 'Songti SC', serif; font-size: 17px; font-weight: 600; color: #eef2f5; }
.order-thread-count { color: rgba(238, 242, 245, .45); font-size: 11px; }
.order-thread-empty { margin: 0 0 12px; color: rgba(238, 242, 245, .5); font-size: 12px; line-height: 1.7; }
.order-thread-list { display: grid; gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; }
.order-thread-item { display: grid; gap: 4px; padding: 10px 12px; border-radius: 12px; border: 1px solid rgba(238, 242, 245, .1); background: rgba(238, 242, 245, .05); }
.order-thread-item.is-mine { border-color: rgba(233, 139, 107, .34); background: rgba(233, 139, 107, .09); }
.order-thread-who { font-size: 10.5px; letter-spacing: .04em; color: rgba(238, 242, 245, .5); }
.order-thread-item.is-mine .order-thread-who { color: #f0a48f; }
.order-thread-item p { margin: 0; color: #eef2f5; font-size: 13px; line-height: 1.65; }
.order-thread-field { display: block; margin-bottom: 12px; }
.order-thread-field textarea {
  width: 100%; padding: 12px 14px; border-radius: 14px; color: #eef2f5; font: inherit;
  font-size: 13px; line-height: 1.6; resize: vertical;
  border: 1px solid rgba(238, 242, 245, .16); background: rgba(238, 242, 245, .04);
}
.order-thread-field textarea:focus-visible { outline: 2px solid rgba(233, 139, 107, .55); outline-offset: 1px; }
.order-thread-error { margin: 0 0 10px; color: #f0a48f; font-size: 12px; }
.order-dialog-actions { display: flex; align-items: center; gap: 14px; }
.order-thread-note { margin: 12px 0 0; color: rgba(238, 242, 245, .38); font-size: 11px; line-height: 1.7; }

/* ===== 2026-11-17 P0 订单状态动作（确认 / 取消 / 拍摄完成 / 结清） =====
   白按钮那次的教训：不复用「可能没被定义」的全局类名，这里自带背景与前景色。 */
.orders-page .order-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
/* 订单作者没有头像（例如接单人不在本地摄影师表里）时给字母兜底，避免出现破图 */
.orders-page .order-avatar-fallback {
  display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%;
  border: 1px solid rgba(233, 139, 107, .42); background: rgba(233, 139, 107, .14);
  color: #ffd9c9; font-size: 11px; line-height: 1;
}
.orders-page .order-action {
  display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
  min-height: 34px; padding: 0 14px; border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, .20);
  background: linear-gradient(160deg, rgba(255, 255, 255, .10), rgba(255, 255, 255, .035));
  color: #eef2f5; font-size: 11.5px;
  transition: border-color .2s ease, background .2s ease, color .2s ease;
}
.orders-page .order-action:hover:not(:disabled) { border-color: rgba(233, 139, 107, .6); background: rgba(233, 139, 107, .14); color: #ffd9c9; }
.orders-page .order-action.is-primary {
  border-color: transparent; color: #1b2225;
  background: linear-gradient(135deg, #f4a688 0%, #e9896b 56%, #d9734f 100%);
  box-shadow: 0 10px 24px -14px rgba(233, 139, 107, .8), inset 0 1px 0 rgba(255, 255, 255, .38);
}
.orders-page .order-action.is-primary:hover:not(:disabled) { background: linear-gradient(135deg, #f7b394 0%, #ef9375 56%, #dd7a56 100%); color: #1b2225; }
.orders-page .order-action.is-danger { color: #f0a48f; border-color: rgba(240, 164, 143, .34); background: rgba(240, 164, 143, .07); }
.orders-page .order-action.is-danger:hover:not(:disabled) { color: #ffd9c9; background: rgba(240, 164, 143, .16); }
.orders-page .order-action:disabled { opacity: .55; cursor: progress; }
.orders-page .order-action:focus-visible { outline: 2px solid rgba(233, 139, 107, .7); outline-offset: 2px; }
.orders-page .order-action-msg { margin: 0 0 12px; color: #a7d8bb; font-size: 12px; }
.orders-page .order-action-msg.is-error { color: #f0a48f; }

.orders-page .order-filters a {
  display: inline-flex; padding: 8px 17px; border: 1px solid transparent; border-radius: 999px;
  color: rgba(238, 242, 245, .72); font-size: 11.5px; white-space: nowrap;
}
.orders-page .order-filters a:hover { color: #fff; background: rgba(255, 255, 255, .08); }
.orders-page .order-filters a.active { color: #1b2225; background: linear-gradient(135deg, #f4a688, #e9896b); }
.orders-page .order-status.cancelled, .orders-page .order-status.declined, .orders-page .order-status.expired { color: #e2aaa3; }
.order-filters a:focus-visible, .order-detail :focus-visible { outline: 2px solid #f4a688; outline-offset: 3px; }
.order-demo-banner, .order-detail {
  margin: 0 0 16px; padding: clamp(16px, 3vw, 30px); border: 1px solid rgba(255,255,255,.19);
  border-radius: 20px; background: rgba(23, 26, 29, .83); backdrop-filter: blur(16px);
}
.order-demo-banner { color: #ffd9c9; }
.order-detail-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.order-detail-section { margin-top: 20px; padding-top: 18px; border-top: 1px solid rgba(238,242,245,.14); }
.order-detail-section h2 { margin: 0 0 10px; font-size: 1.15rem; }
.order-detail-section p { overflow-wrap: anywhere; }
.order-history { margin: 0; padding-left: 1.35rem; }
.order-history li { margin-bottom: 8px; }
.order-history small { display: block; color: rgba(238,242,245,.72); }
.order-confirm { padding: 16px; }
.order-confirm button { margin-right: 12px; }
.order-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.order-action-msg svg { vertical-align: middle; }
@media (max-width: 480px) { .order-dialog-facts { grid-template-columns: 1fr; } }
</style>
