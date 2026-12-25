<script setup lang="ts">
import { AlertTriangle, ArrowLeft, ArrowRight, CalendarDays, Camera, CheckCircle2, Clock3, LoaderCircle, MapPin, MessageCircle, RotateCcw } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BookingFormModal from '../components/BookingFormModal.vue'
import ChatSheet from '../components/ChatSheet.vue'
import DetailStatus from '../components/DetailStatus.vue'
import SceneShare from '../components/SceneShare.vue'
import WorkCard from '../components/WorkCard.vue'
import WallpaperLayer from '../components/WallpaperLayer.vue'
import { photographers, works } from '../data/mock'
import publication from '../data/portfolio-publication.json'
import { getPhotographer, getPublishedQuote, getWorkReference } from '../services/api'
import DirectChatSheet from '../features/messages/DirectChatSheet.vue'
import { getConversation, linkOrder } from '../features/messages/api'
import { chatReferenceOf, contactBlockReason as contactBlockReasonOf } from '../features/visitor-experience/visitorRules'
import type { Conversation } from '../features/messages/types'
import { formatSlot } from '../services/studio'
import { discoverReturnPath, quoteLabel } from '../utils/discoverBudget'
import { useDetail } from '../utils/useDetail'
import { authorReveal } from '../utils/authorReveal'
import { makeAvatar } from '../utils/avatar'
import { returnToDiscover } from '../utils/discoverReturn'
import { localPortfolioId, localPortfolioProfile } from '../utils/localPortfolio'
import { sampleProfile } from '../data/sampleProfiles'
import { personalize } from '../utils/personalize'
import { isAuthed, roleLabel } from '../utils/session'
import type { BookingOrder, PhotographerDetail, WorkCard as WorkCardData, WorkReference } from '../types'

const route = useRoute()
const router = useRouter()
const chatOpen = ref(false)
const bookingOpen = ref(false)
const sentOrder = ref<BookingOrder | null>(null)
/* 真人私信（DirectChatSheet）与邀约的联动状态：
   · directConversation 记住抽屉解析出的会话及其所属摄影师，切到别人主页时不会沿用旧会话 id；
   · bookingConversationId 只在「从私信页点发起约拍」或「之前已打开过这个人的会话」时才有值，
     下单成功后据此调用 linkOrder 把订单挂到会话上；关联失败只重试关联，绝不重新下单。 */
const directOpen = computed({
  get: () => route.query.chat === '1',
  set: (open: boolean) => {
    const query = { ...route.query, chat: open ? '1' : undefined }
    if (open) void router.push({ query })
    else void router.replace({ query })
  }
})
const directConversation = ref<{ photographerId: string; id: string } | null>(null)
const bookingConversationId = ref<string | null>(null)
const bookingRef = ref<{ id: string; title: string; thumbnailUrl: string } | null>(null)
const linkState = ref<{ status: 'idle' | 'linking' | 'failed'; error: string }>({ status: 'idle', error: '' })
const linkTarget = ref<{ conversationId: string; orderId: string } | null>(null)
const { state, retry } = useDetail('photographer', getPhotographer, () => {
  chatOpen.value = false
  bookingOpen.value = false
  sentOrder.value = null
  directConversation.value = null
  bookingConversationId.value = null
  bookingRef.value = null
  linkState.value = { status: 'idle', error: '' }
  linkTarget.value = null
})
// 本地作品墙上的样片作者可浏览作品集。正式主页及邀约权限仍以服务端为准。
const portfolioPreview = computed<PhotographerDetail | null>(() => {
  if (!isAuthed.value || (state.value.status !== 'missing' && state.value.status !== 'failed')) return null
  const id = route.params.id
  if (typeof id !== 'string' || publication.photographers.includes(id)) return null
  const clicked = works.find(work => work.id === route.query.work && work.photographerId === id)
  const person = photographers.find(item => item.id === id)
  if (!clicked || !person) return null
  return {
    ...person,
    sample: Boolean(sampleProfile(id)),
    bio: person.bio === '待补充' ? '' : person.bio,
    responseTime: '', nextSlot: '', viewer: 'demo', canBook: false, canContact: false, verified: false,
    works: [clicked, ...works.filter(work => work.photographerId === id && work.id !== clicked.id)]
      .filter((work, index, items) => items.findIndex(item => item.id === work.id) === index)
      .map(work => ({ ...work, canBook: false }))
  }
})
const loadedPhotographer = computed(() => state.value.status === 'success' ? state.value.data : portfolioPreview.value)
const ownLocalPortfolio = computed(() => Boolean(localPortfolioId.value && localPortfolioId.value === loadedPhotographer.value?.id))
const photographer = computed(() => {
  const data = loadedPhotographer.value
  return data && ownLocalPortfolio.value ? { ...data, ...localPortfolioProfile.value } : data
})
const wallpaper = computed(() => ownLocalPortfolio.value ? personalize.wallpaper : photographer.value?.wallpaper ?? null)

watch(state, (value) => {
  const reveal = authorReveal.value
  if (value.status !== 'loading' && reveal && reveal.work.photographerId === route.params.id && reveal.work.id === route.query.work) {
    authorReveal.value = { ...reveal, ready: true }
  }
}, { flush: 'post' })

/* ===== 参考作品（2026-12-06 样片引用 → 邀约改造）=====
   发现页带 `?work=<作品 id>` 进来，代表「用户是从这张样片选的这位摄影师」。
   页面必须自己向后端确认三件事再展示卡片：作品还在（404 不算）、能看见、作者就是本页摄影师。
   没确认之前不渲染旧卡：宁可先空着，也不能把上一张作品或别的作品顶上去。 */
type ReferenceState = 'idle' | 'validating' | 'valid' | 'invalid'
// 参考作品用的是接口的「作品详情」形状（作者信息在 work.author 里），
// 从 WorkReference 的 ok 分支直接取，避免页面自己再定义一份会漂移的结构。
type ReferenceWork = Extract<WorkReference, { status: 'ok' }>['work']

const referenceState = ref<ReferenceState>('idle')
const referenceWork = ref<ReferenceWork | null>(null)
/** 网络 / 服务失败（可重试）与作品失效（只能重新选）要分开提示，所以单独记一位 */
const referenceUnreachable = ref(false)
const referenceRetry = ref(0)

/** null = URL 里根本没有 work 参数（正常主页）；'' = 有参数但为空（按失效处理） */
function queryWorkId(): string | null {
  const raw = route.query.work
  if (raw === undefined) return null
  const value = Array.isArray(raw) ? raw[0] : raw
  return value ?? ''
}

async function validateReference(photographerId: string | undefined, signal: AbortSignal) {
  const workId = queryWorkId()
  referenceWork.value = null
  referenceUnreachable.value = false
  if (workId === null || !photographerId || portfolioPreview.value) {
    referenceState.value = 'idle'
    return
  }
  if (!workId) {
    referenceState.value = 'invalid'
    return
  }
  referenceState.value = 'validating'
  const result = await getWorkReference(workId, signal)
  if (signal.aborted) return
  // 参考作品和当前详情各自验证，只有作者 ID 一致才能放入邀约。
  if (result.status === 'ok' && result.work.author.id === photographerId) {
    referenceWork.value = result.work
    referenceState.value = 'valid'
    return
  }
  referenceUnreachable.value = result.status === 'error'
  referenceState.value = 'invalid'
}

function retryReference() {
  referenceRetry.value += 1
}

const referenceMessage = computed(() => referenceUnreachable.value
  ? '暂时无法验证参考作品'
  : '这张参考作品已不可用，请重新选择')

watch(
  [photographer, () => route.query.work, referenceRetry],
  ([profile], _, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    void validateReference(profile?.id, controller.signal)
  },
  { immediate: true, flush: 'sync' }
)

const quoteSummary = ref<Pick<WorkCardData, 'quote' | 'quoteStatus'>>({})
const quoteId = computed(() => typeof route.query.quote === 'string' ? route.query.quote : undefined)
const discoverPath = computed(() => discoverReturnPath(route.query.returnTo))
const sample = computed(() => photographer.value?.sample && !ownLocalPortfolio.value
  ? sampleProfile(photographer.value.id) : undefined)
const priceNote = computed(() => sample.value && !quoteSummary.value.quote
  ? `模拟报价 ¥${sample.value.price} / 组` : quoteLabel(quoteSummary.value))

watch([photographer, referenceState, referenceWork, quoteId], async ([profile, state, work, id], _, cleanup) => {
  quoteSummary.value = {}
  if (profile?.viewer !== 'member' || (state !== 'idle' && state !== 'valid')) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  const summary = await getPublishedQuote(profile.id, work?.id, id, controller.signal)
  if (!controller.signal.aborted) quoteSummary.value = summary
}, { immediate: true })
const PERSONA_BY_ID: Record<string, string> = { 'p-002': 'zhaoye', 'p-003': 'zhoumo', 'p-001': 'linchuhe' }
const chatPersona = computed(() => photographer.value?.viewer === 'member' ? PERSONA_BY_ID[photographer.value.id] : undefined)
const referenceReady = computed(() => referenceState.value === 'idle' || referenceState.value === 'valid')
const canBook = computed(() => photographer.value?.viewer === 'member' && photographer.value.canBook && referenceReady.value)
// 私信与邀约是两种权限，后端分别给 canContact / canBook：只有能收私信的人才渲染「聊一聊」。
const canContact = computed(() => photographer.value?.viewer === 'member' && photographer.value.canContact)
// 不能私聊时说明原因，避免用户以为按钮丢了；作品集预览作者没有绑定账号，不能虚构收件人。
const contactBlockReason = computed(() => contactBlockReasonOf({
  viewer: photographer.value?.viewer,
  canContact: Boolean(photographer.value?.canContact),
  portfolioPreview: Boolean(portfolioPreview.value),
  ownLocalPortfolio: ownLocalPortfolio.value
}))
// 私信里的引用作品只认已经校验通过的那一张；未通过就不带引用，避免把别人的作品发出去。
const chatReference = computed<WorkReference | undefined>(() => chatReferenceOf(referenceState.value, referenceWork.value))
// 表单只拿「已经校验通过」的参考作品：校验中 / 失效时一律传 null，不把没核实的作品带进邀约。
const slotLabel = computed(() => photographer.value?.nextSlot || '')
const bookingReference = computed(() => (referenceState.value === 'valid' && referenceWork.value
  ? { id: referenceWork.value.id, title: referenceWork.value.title, thumbnailUrl: referenceWork.value.imageUrl }
  : null))

function openBooking() {
  if (!canBook.value || photographer.value?.id !== route.params.id) return
  sentOrder.value = null
  // 用户直接点「发起约拍」：引用取已校验的参考作品；会话只在确实是当前摄影师时才挂上。
  bookingRef.value = bookingReference.value
  bookingConversationId.value = directConversation.value?.photographerId === photographer.value.id
    ? directConversation.value.id
    : null
  bookingOpen.value = true
}

// 从收件箱进来时用会话的摄影师主页 ID，核对归属后再带入订单。
const inviteError = ref('')
watch([canBook, () => route.query.invite], async ([allowed, id], _, cleanup) => {
  inviteError.value = ''
  if (typeof id !== 'string' || !id || !allowed || directOpen.value) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const chat = await getConversation(id, controller.signal)
    if (controller.signal.aborted || chat.photographerId !== photographer.value?.id || chat.peer.role !== 'photographer') return
    onChatOpened(chat)
    openBooking()
  } catch {
    if (!controller.signal.aborted) inviteError.value = '会话暂时无法关联，仍可直接发起约拍。'
  }
}, { immediate: true })

function closeBooking() {
  bookingOpen.value = false
}

function openChat() {
  if (!canContact.value || !referenceReady.value) return
  sentOrder.value = null
  directOpen.value = true
}

// 私信页每次打开都会重新解析会话；记下它属于哪位摄影师，切换主页后不会沿用旧会话。
function onChatOpened(conversation: Conversation) {
  directConversation.value = { photographerId: conversation.photographerId, id: conversation.id }
}

// 私信页点「发起约拍邀约」：带着会话与（可选的）引用作品切到共用邀约表单。
// 这里只转交信息，不创建订单；用户在表单里确认后由 BookingFormModal 发请求。
function onChatBook(payload: { conversationId: string; workId?: string }) {
  const data = photographer.value
  if (!data || !canBook.value || payload.conversationId !== directConversation.value?.id) return
  bookingConversationId.value = payload.conversationId
  bookingRef.value = payload.workId && referenceWork.value?.id === payload.workId ? bookingReference.value : null
  sentOrder.value = null
  bookingOpen.value = true
}

// 订单已创建成功后才关联会话；关联失败只保留「重试关联」，不重新下单。
async function attachToConversation(orderId: string) {
  const conversationId = bookingConversationId.value
  if (!conversationId) return
  linkTarget.value = { conversationId, orderId }
  linkState.value = { status: 'linking', error: '' }
  try {
    await linkOrder(conversationId, orderId)
    linkState.value = { status: 'idle', error: '' }
    linkTarget.value = null
  } catch (error) {
    linkState.value = { status: 'failed', error: error instanceof Error && error.message ? error.message : '订单已创建，但关联到会话失败' }
  }
}

function retryLink() {
  const target = linkTarget.value
  if (!target || linkState.value.status === 'linking') return
  void attachToConversation(target.orderId)
}

// 表单自己校验、自己发请求；成功后把订单交回来，本页只负责收起弹窗 + 弹提示。
function onBookingSent(order: BookingOrder) {
  if (!bookingOpen.value || order.photographerId !== photographer.value?.id) return
  sentOrder.value = order
  bookingOpen.value = false
  void attachToConversation(order.id).then(() => {
    if (directOpen.value && linkState.value.status === 'idle' && sentOrder.value?.id === order.id) {
      void router.replace({ name: 'order-detail', params: { id: order.id } })
    }
  })
}

// 有原记录时后退可恢复选中作品；直接打开主页链接时保留返回地址中的筛选条件。
function backToDiscover() {
  returnToDiscover(router, route.query.returnTo)
}

// 移除参考：只清 query，不动路径。
// App.vue 给 photographer 路由用的是 path 做 key（不含 query），所以这里不会重挂页面，
// 已经打开、用户正在填的邀约表单也不会被销毁。
function removeReference() {
  if (route.query.work === undefined) return
  const query = { ...route.query }
  delete query.work
  delete query.quote
  void router.replace({ path: route.path, query })
}
</script>

<template>
  <div v-if="photographer" class="photographer-page">
    <Teleport to="#page-wallpaper"><WallpaperLayer :wallpaper="wallpaper" /></Teleport>
    <button class="back-link" type="button" @click="backToDiscover"><ArrowLeft :size="16" />返回作品墙</button>
    <section class="profile-header">
      <div class="profile-avatar-wrap">
        <img :src="photographer.avatar || makeAvatar(photographer.name)" :alt="photographer.name" />
        <span v-if="photographer.verified && !sample"><CheckCircle2 :size="14" /></span>
      </div>
      <div class="profile-intro">
        <div class="profile-name">
          <h1>{{ photographer.name }}</h1>
          <span v-if="sample" class="verified-label">模拟资料</span>
          <span v-else-if="ownLocalPortfolio && roleLabel" class="verified-label">{{ roleLabel }}</span>
          <span v-else-if="!ownLocalPortfolio && (photographer.verified || photographer.role === 'enthusiast')" class="verified-label">{{ photographer.role === 'enthusiast' ? '摄影爱好者' : '已认证' }}</span>
        </div>
        <p><MapPin :size="15" />{{ photographer.city }}<template v-if="photographer.responseTime"> · {{ photographer.responseTime }}</template></p>
        <p v-if="portfolioPreview">作品集预览</p>
        <p v-else-if="photographer.viewer === 'demo' && !ownLocalPortfolio">演示浏览</p>
        <p v-if="!ownLocalPortfolio && (!portfolioPreview || sample)" class="profile-price">{{ priceNote }}</p>
        <p class="sample-info" v-if="sample">{{ sample.zodiac }} · {{ sample.mbti }} · {{ sample.communication }}　/　常拍 {{ sample.location }}</p>
        <p v-if="sample" class="sample-package">{{ sample.delivery }}</p>
        <p v-if="photographer.bio" class="profile-bio">{{ photographer.bio }}</p>
        <div class="tag-row"><span v-for="tag in photographer.tags" :key="tag">{{ tag }}</span></div>
        <div v-if="photographer.devices.length" class="device-list"><span><Camera :size="14" />常用设备</span><b v-for="device in photographer.devices" :key="device">{{ device }}</b></div>
      </div>
      <div class="profile-actions">
        <button v-if="canContact" class="button button-primary" type="button" :disabled="!referenceReady" @click="openChat"><MessageCircle :size="16" />聊一聊</button>
        <button v-if="canBook" class="button" :class="canContact ? 'button-ghost' : 'button-primary'" type="button" @click="openBooking">发起约拍 <ArrowRight :size="16" /></button>
        <button v-if="chatPersona && referenceReady" class="button button-ghost" type="button" @click="chatOpen = true"><MessageCircle :size="16" />AI 约拍助手</button>
      </div>
    </section>
    <p v-if="inviteError" role="alert">{{ inviteError }}</p>
    <p v-if="contactBlockReason" class="contact-note">{{ contactBlockReason }}</p>

    <!-- 参考作品：只认验证通过的那一张；校验中 / 失效都不渲染旧卡 -->
    <section v-if="referenceState !== 'idle'" class="reference-strip" aria-live="polite">
      <p v-if="referenceState === 'validating'" class="reference-note" role="status">
        <LoaderCircle :size="15" />正在确认这张参考作品…
      </p>
      <template v-else-if="referenceState === 'valid' && referenceWork">
        <span class="reference-eyebrow">你选中的参考作品</span>
        <div class="reference-work">
          <img :src="referenceWork.imageUrl" :alt="referenceWork.title" />
          <div>
            <strong>{{ referenceWork.title }}</strong>
            <small>{{ referenceWork.city }} · {{ photographer.name }}</small>
          </div>
        </div>
        <div class="reference-links">
          <router-link :to="{ name: 'work', params: { id: referenceWork.id }, query: { returnTo: discoverPath, quote: quoteId } }">查看</router-link>
          <button type="button" @click="removeReference">移除</button>
        </div>
      </template>
      <p v-else class="reference-note is-problem" role="alert">
        <AlertTriangle :size="15" />
        <span>{{ referenceMessage }}</span>
        <button v-if="referenceUnreachable" type="button" @click="retryReference"><RotateCcw :size="12" />重试</button>
        <button type="button" @click="removeReference">移除参考</button>
      </p>
    </section>

    <section v-if="photographer.slots" class="availability-banner">
      <div>
        <span class="eyebrow">可约档期 · 北京时间（UTC+8）</span>
        <ul v-if="photographer.slots.length">
          <li v-for="slot in photographer.slots" :key="slot.id">{{ formatSlot(slot) }}</li>
        </ul>
        <span v-else>暂无未来档期</span>
      </div>
      <div v-if="!photographer.acceptingBookings" class="availability-note"><Clock3 :size="15" />暂不接新邀约</div>
    </section>
    <section v-else-if="slotLabel && !ownLocalPortfolio" class="availability-banner">
      <div><span class="eyebrow">NEXT OPEN SLOT</span><strong><CalendarDays :size="18" />{{ photographer.nextSlot }}</strong><span>地点可在确认时一起商量</span></div>
      <div class="availability-note"><Clock3 :size="15" />{{ sample ? '模拟档期 · 仅供体验' : '平台只展示摄影师主动打开的档期' }}</div>
    </section>
    <SceneShare :works="photographer.works" />
    <ChatSheet
      v-if="chatPersona"
      :open="chatOpen && referenceReady"
      :persona="chatPersona"
      :name="photographer.name"
      :city="photographer.city"
      :price="quoteSummary.quote ? priceNote : undefined"
      :next-slot="photographer.nextSlot"
      :scene="photographer.tags.join(' · ')"
      @close="chatOpen = false"
    />
    <!-- 真人私信：只有能收信的人才挂载；打开只解析会话，不发送任何消息 -->
    <DirectChatSheet
      v-if="canContact"
      :open="directOpen && referenceReady && !bookingOpen && !sentOrder"
      :can-book="canBook"
      :sample="!!sample"
      :photographer-id="photographer.id"
      :conversation-id="directConversation?.photographerId === photographer.id ? directConversation.id : undefined"
      :reference-work="chatReference"
      @close="directOpen = false"
      @opened="onChatOpened"
      @book="onChatBook"
    />
    <section v-if="!directOpen || !canContact || !referenceReady || sentOrder" class="profile-works">
      <div class="section-heading"><div><span class="section-index">WORKS / {{ photographer.works.length }}</span><h2>最近在现场拍到的</h2></div></div>
      <div v-if="photographer.works.length" class="works-grid">
        <WorkCard v-for="work in photographer.works" :key="work.id" :preview="Boolean(portfolioPreview)"
          :work="{ ...work, canBook: work.canBook && referenceReady, photographerName: photographer.name, photographerAvatar: photographer.avatar || makeAvatar(photographer.name) }" />
      </div>
      <p v-else>暂无可展示作品。</p>
    </section>

    <BookingFormModal
      v-if="photographer.canBook"
      :open="bookingOpen && canBook"
      :photographer-id="photographer.id"
      :photographer-name="photographer.name"
      :reference="bookingRef"
      :can-book="canBook"
      :slot-label="slotLabel"
      :price-note="priceNote"
      @close="closeBooking"
      @sent="onBookingSent"
    />

    <div v-if="sentOrder" class="toast" role="status">
      <CheckCircle2 :size="18" />
      {{ sentOrder.status === 'pending' ? '已发送，等待摄影师确认' : sentOrder.statusLabel }}
      <router-link :to="{ name: 'order-detail', params: { id: sentOrder.id } }">查看订单</router-link>
    </div>

    <!-- 订单已经创建成功；这里只提示「关联到会话」的结果，失败时只重试关联 -->
    <div v-if="linkState.status === 'failed'" class="toast is-warn" role="alert">
      <AlertTriangle :size="18" />
      <span>{{ linkState.error }}</span>
      <button type="button" class="toast-retry" @click="retryLink">重试关联</button>
    </div>
  </div>
  <DetailStatus v-else :state="state" label="摄影师主页" return-to-works @back="backToDiscover" @retry="retry" />
</template>

<style scoped>
/* 「返回作品墙」从 router-link 换成 button（要按 history 决定 back / push），补掉浏览器默认内边距 */
.back-link { padding: 0; }
.profile-avatar-wrap img { filter: none; }
.profile-intro .sample-info, .profile-intro .sample-package { display:block; line-height:1.7; font-size:13px; color:var(--ink-600) }
.profile-intro .sample-package { color:var(--coral) }
/* 参考作品条：跟着主按钮那一栏出现，本身只是一条状态带，不抢作品集的版面 */
.reference-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 18px;
  margin-top: 18px;
  padding: 12px 15px;
  border: 1px solid var(--paper-200);
  background: var(--paper-100);
}
.reference-eyebrow { color: var(--coral); font-size: 10px; letter-spacing: .12em; text-transform: uppercase; }
.reference-work { display: flex; align-items: center; gap: 10px; min-width: 0; }
.reference-work img { flex: none; width: 42px; height: 42px; object-fit: cover; background: var(--paper-150); }
.reference-work div { display: grid; gap: 3px; min-width: 0; }
.reference-work strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 500; }
.reference-work small { color: var(--ink-400); font-size: 10px; }
.reference-links { display: flex; align-items: center; gap: 14px; margin-left: auto; font-size: 11px; }
.reference-links a { color: var(--coral); }
.reference-links button,
.reference-note button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  font-size: 11px;
  cursor: pointer;
}
.reference-links button { padding: 0; border: 0; color: var(--ink-400); }
.reference-links button:hover { color: var(--coral-dark); }
.reference-note { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--ink-400); font-size: 12px; }
.reference-note.is-problem { color: #f6b49d; }
.toast a { color: inherit; text-decoration: underline; }
/* 关联失败的提示叠在订单提示上方，避免两条 fixed toast 互相遮住 */
.toast.is-warn { bottom: 76px; background: #f6e3da; color: #5a2a1c; }
.toast-retry {
  padding: 3px 10px;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
/* 不能私聊 / 不能邀约时说明原因，不再让按钮凭空消失 */
.contact-note { margin: 10px 0 0; color: var(--ink-400); font-size: 12px; }
/* 三个动作按钮并存时（聊一聊 / 发起约拍 / AI 助手），AI 助手单独占一行 */
.profile-actions > :nth-child(3) { grid-column: span 2; }
</style>
