<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  Aperture, ArrowLeft, CalendarDays, Folder, MessageSquare, PanelLeft, Plus, RefreshCw
} from 'lucide-vue-next'
import { OFFICE_TABS, firstString, officeLocation, parseOfficeView } from '../features/office/officeView'
import { officeDrafts } from '../features/office/draftStore'
import { useOfficeData } from '../features/office/useOfficeData'
import AvailabilityManager from '../features/schedule/AvailabilityManager.vue'
import {
  formatBeijing, nextShoot, orderRange, projectOrders, type OrderWithSlot
} from '../features/schedule/schedule'
import ConversationList from '../features/messages/ConversationList.vue'
import MessageThread from '../features/messages/MessageThread.vue'
import { useInbox } from '../features/messages/useInbox'
import type { Conversation } from '../features/messages/types'
import PhotographerPanel from '../features/profile/PhotographerPanel.vue'
import { usePhotographerStudio } from '../features/profile/usePhotographerStudio'
import RetouchStudio from '../components/RetouchStudio.vue'
import { makeRequestKey } from '../utils/studioUploads'
import { session, signOut } from '../utils/session'

interface Album { key: string; name: string; sources: string[]; references: string[] }

const route = useRoute()
const router = useRouter()
const data = useOfficeData()
const { studio, studioState, studioError, orders, ordersBusy, ordersError } = data
const { unreadCount } = useInbox()

const view = computed(() => parseOfficeView(route.query))
const editing = computed(() => view.value === 'overview' || view.value === 'retouch')
const activeTab = computed(() => editing.value ? 'overview' : view.value)
const opened = ref(false)
watch(editing, (value) => { if (value) opened.value = true }, { immediate: true })
const profileStore = usePhotographerStudio({ source: studio, onUnauthorized() {
  signOut()
  void router.replace({ name: 'login', query: { redirect: route.fullPath } })
} })
const conversationId = computed(() => firstString(route.query.conversation))
const orderId = computed(() => firstString(route.query.order))
const projectKey = computed(() => firstString(route.query.project))

/* ===== 接单状态 ===== */
const acceptingBusy = ref(false)
const acceptingError = ref('')
const accepting = computed(() => studio.value?.photographer?.acceptingBookings ?? false)
async function toggleAccepting() {
  if (acceptingBusy.value) return
  acceptingError.value = ''
  acceptingBusy.value = true
  const ok = await data.setAccepting(!accepting.value)
  if (!ok) acceptingError.value = studioError.value || '保存失败，请重试。'
  acceptingBusy.value = false
}

/* ===== 项目栏 ===== */
const now = ref(Date.now())
const clock = window.setInterval(() => { now.value = Date.now() }, 60000)
onBeforeUnmount(() => window.clearInterval(clock))
const next = computed(() => nextShoot(orders.value, now.value))
const projects = computed(() => projectOrders(orders.value))
const pendingCount = computed(() => orders.value.filter((o) => o.participantRole === 'recipient' && o.status === 'pending').length)
const photographer = computed(() => studio.value?.photographer)

function orderTime(o: OrderWithSlot) {
  const r = orderRange(o)
  return r ? formatBeijing(r.startMs) : (o.date || '时间待定')
}

/* ===== 本机项目索引（与旧办公页同一存储键，保留已有私人项目） ===== */
const albums = ref<Album[]>([])
const storageKey = computed(() => 'paishe.office.1.' + session.orderAccountId)
const albumError = ref('')
const creating = ref(false)
const newName = ref('')
function persist(rows: Album[]) {
  albums.value = rows
  try { localStorage.setItem(storageKey.value, JSON.stringify(rows)) }
  catch { albumError.value = '浏览器未能保存项目索引，请勿关闭当前页面。' }
}
function readAlbums() {
  albumError.value = ''
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey.value) || '[]')
    albums.value = Array.isArray(rows)
      ? rows.filter((a: Album) => typeof a?.key === 'string' && Array.isArray(a.sources) && Array.isArray(a.references))
      : []
  } catch { albums.value = []; albumError.value = '无法读取本机项目索引。' }
}
function createProject() {
  const item: Album = { key: makeRequestKey(), name: newName.value.trim() || '私人项目 ' + (albums.value.length + 1), sources: [], references: [] }
  persist([item, ...albums.value])
  newName.value = ''
  creating.value = false
  closeDrawer()
  void router.push(officeLocation({ view: 'retouch', project: item.key }))
}
function recordProject(sources: string[], references: string[]) {
  const key = pinnedTarget.value.project
  if (!key) return
  const existing = albums.value.find((a) => a.key === key)
  const item: Album = existing
    ? { ...existing, sources, references }
    : { key, name: '私人项目 ' + (albums.value.length + 1), sources, references }
  persist([item, ...albums.value.filter((a) => a.key !== key)])
  if (editing.value && !projectKey.value) void router.replace(officeLocation({ project: key }))
}

/* 修图目标常驻：离开修图台时保留最后目标，回来不丢进度 */
const pinnedTarget = ref<{ order?: string; project?: string }>({ project: makeRequestKey() })
const currentTarget = computed(() => (orderId.value ? { order: orderId.value } : projectKey.value ? { project: projectKey.value } : null))
watch(currentTarget, (t) => { if (t) pinnedTarget.value = t }, { immediate: true })
const activeOrder = computed(() => pinnedTarget.value.order
  ? orders.value.find((o) => o.id === pinnedTarget.value.order) : undefined)
const activeAlbum = computed(() => pinnedTarget.value.project
  ? albums.value.find((a) => a.key === pinnedTarget.value.project) : undefined)
const retouchKey = computed(() => session.orderAccountId + '|' + (pinnedTarget.value.order ? 'o:' + pinnedTarget.value.order : 'p:' + (pinnedTarget.value.project || '')))
const compact = window.matchMedia('(max-width: 1079px)')
const collapsed = ref(compact.matches)
function adaptDrawer() { collapsed.value = compact.matches }
compact.addEventListener('change', adaptDrawer)
onBeforeUnmount(() => compact.removeEventListener('change', adaptDrawer))
function closeDrawer() {
  if (compact.matches) collapsed.value = true
}
const title = computed(() => pinnedTarget.value.order
  ? activeOrder.value?.title || '订单修图'
  : activeAlbum.value?.name || '未命名项目')

/* ===== 私信：草稿按会话保存在父级，切会话保留、切账号清空 ===== */
const drafts = computed(() => officeDrafts(session.orderAccountId))
const activeConversation = computed(() => conversationId.value)
const conversations = ref<Conversation[]>([])
const activePeer = computed(() => conversations.value.find(c => c.id === activeConversation.value)?.peer)
function selectConversation(c: Conversation) {
  void router.push(officeLocation({ view: 'messages', conversation: c.id }))
}
function backToList() {
  void router.push(officeLocation({ view: 'messages' }))
}
function setDraft(id: string, text: string) { drafts.value[id] = text }
function openWork(payload: { workId?: string }) {
  if (payload.workId) void router.push({ name: 'work', params: { id: payload.workId } })
}

// 首次挂载不能走这里的重置：深链（order/project）已由上面的 watch 设好 pinnedTarget
readAlbums()
watch(() => session.orderAccountId, () => {
  officeDrafts(session.orderAccountId)
  conversations.value = []
  pinnedTarget.value = { project: makeRequestKey() }
  creating.value = false
  newName.value = ''
  readAlbums()
})

watch(view, () => { closeDrawer() })

</script>

<template>
  <div class="office" :class="'view-' + view" @keydown.esc="closeDrawer">
    <header class="bar">
      <RouterLink class="back" to="/discover" aria-label="返回约拍"><ArrowLeft :size="16" /><span>返回约拍</span></RouterLink>
      <button v-if="editing && photographer" class="btn" aria-label="切换项目栏" :aria-expanded="!collapsed" @click="collapsed = !collapsed"><PanelLeft :size="18" /></button>
      <span class="brand"><Aperture :size="18" />拍社 <b>STUDIO</b></span>
      <nav class="tabs" aria-label="办公视图">
        <RouterLink v-for="tab in OFFICE_TABS" :key="tab.key" :to="tab.key === 'overview' && (activeAlbum || pinnedTarget.order)
            ? officeLocation(pinnedTarget) : officeLocation({ view: tab.key, conversation: tab.key === 'messages' ? conversationId : undefined })"
          class="tab" :class="{ active: activeTab === tab.key }" :aria-current="activeTab === tab.key ? 'page' : undefined">
          <span>{{ tab.label }}</span>
          <em v-if="tab.key === 'messages' && unreadCount" class="badge" :aria-label="unreadCount + ' 条未读'">{{ unreadCount > 99 ? '99+' : unreadCount }}</em>
        </RouterLink>
      </nav>
      <RouterLink class="orders" :to="editing && activeOrder ? {name:'order-detail',params:{id:activeOrder.id}} : '/orders'">
        {{ editing && activeOrder ? '原订单' : '订单' }}{{ !(editing && activeOrder) && pendingCount ? ' · ' + pendingCount + ' 待确认' : '' }}
      </RouterLink>
      <RouterLink class="who" to="/profile">{{ session.name }}</RouterLink>
    </header>

    <main class="main">
      <section v-if="studioState === 'failed' && view !== 'messages'" class="view">
        <p role="alert">{{ studioError }}</p>
        <button class="btn" type="button" @click="data.reload()">重新读取</button>
      </section>
      <p v-else-if="studioState === 'loading' && view !== 'messages'" class="muted">正在读取工作台…</p>
      <section v-else-if="view === 'profile' || (!photographer && view !== 'messages')" class="view credentials">
        <PhotographerPanel :store="profileStore" />
      </section>

      <!-- ============ 私信 ============ -->
      <section v-else-if="view === 'messages'" class="view messages" aria-label="客户私信">
        <aside class="msg-list" :class="{ hide: !!activeConversation }">
          <header class="sec-head">
            <h2><MessageSquare :size="17" />客户私信</h2>
          </header>
          <ConversationList :active-id="activeConversation" @select="selectConversation" @loaded="conversations = $event" />
          <p class="muted tip">订单留言（按订单）请到 <RouterLink to="/orders">我的约拍</RouterLink> 打开对应订单。</p>
        </aside>
        <div class="msg-thread" :class="{ show: !!activeConversation }">
          <template v-if="activeConversation">
            <button class="btn ghost back-list" type="button" @click="backToList"><ArrowLeft :size="14" />会话列表</button>
            <MessageThread :key="session.orderAccountId + activeConversation" :conversation-id="activeConversation" :peer-name="activePeer?.name"
              :self-id="session.orderAccountId" :draft="drafts[activeConversation] ?? ''"
              @draft-change="(text) => setDraft(activeConversation, text)" @book="openWork" />
          </template>
          <p v-else class="muted empty">从左侧选择一个会话查看消息。只有你主动点「发送」才会把内容发给客户。</p>
        </div>
      </section>

      <!-- ============ 日程 ============ -->
      <section v-else-if="view === 'schedule'" class="view schedule" aria-label="日程与档期">
        <header class="sec-head">
          <h1><CalendarDays :size="20" />日程与档期</h1>
          <div class="accept-inline" :class="{ on: accepting }">
            <strong>{{ accepting ? '正在接受新邀约' : '已暂停接新邀约' }}</strong>
            <button type="button" role="switch" aria-label="接收新邀约" :aria-checked="accepting" :disabled="acceptingBusy" @click="toggleAccepting"><span /></button>
          </div>
        </header>
        <p v-if="acceptingError" class="err" role="alert">{{ acceptingError }}</p>
        <p v-if="ordersError" class="err" role="alert">{{ ordersError }}
          <button class="link" @click="data.loadOrders()">重试</button>
        </p>
        <AvailabilityManager :slots="studio?.slots ?? []" :orders="orders" @changed="data.replaceSlot" />
      </section>

      <section v-if="opened && photographer" v-show="editing" class="view retouch" aria-label="修图工作台">
        <button v-if="!collapsed" class="scrim" aria-label="关闭项目栏" @click="collapsed = true" />
        <aside v-show="!collapsed" class="library" aria-label="项目栏">
          <button class="new-project" type="button" @click="creating = !creating" :aria-expanded="creating"><Plus :size="16" />新建项目</button>
          <form v-if="creating" class="new-proj" @submit.prevent="createProject">
            <input v-model="newName" maxlength="40" placeholder="项目名称（选填）" aria-label="项目名称" />
            <button class="btn" type="submit">创建</button>
          </form>
          <h3>私人项目 <small>本机</small></h3>
          <p v-if="!albums.length">导入原片后自动建立项目</p>
          <RouterLink v-for="a in albums" :key="a.key" :to="officeLocation({ project: a.key })"
            :class="{ selected:a.key===activeAlbum?.key }" @click="closeDrawer">
            <Folder :size="16" /><span>{{ a.name }}</span><small>{{ a.sources.length }}</small>
          </RouterLink>
          <h3>订单项目 <button class="reload" aria-label="刷新订单" :disabled="ordersBusy" @click="data.loadOrders()"><RefreshCw :size="14" /></button></h3>
          <p v-if="ordersError" class="err" role="alert">{{ ordersError }}</p>
          <p v-else-if="!projects.length">{{ ordersBusy ? '读取中…' : '暂无已确认订单' }}</p>
          <RouterLink v-for="o in projects" :key="o.id" :to="officeLocation({ order:o.id })"
            :class="{ selected:o.id===pinnedTarget.order }" @click="closeDrawer">
            <CalendarDays :size="16" /><span>{{ o.title || o.counterparty.displayName }}
              <small>{{ next?.id === o.id ? '下一场 · ' : '' }}{{ orderTime(o) }} · {{ o.statusLabel }}</small>
            </span>
          </RouterLink>
        </aside>
        <div class="editor">
          <p v-if="albumError" class="err" role="alert">{{ albumError }}</p>
          <RetouchStudio :title="title" :id="pinnedTarget.order || ''" :key="retouchKey" :album="activeAlbum" @record="recordProject" />
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.office { --office-line:#273541; --office-muted:#a4b5c6; --office-accent:#72e4df; position:fixed; inset:0; z-index:50; display:flex; flex-direction:column; background:#0b1017; color:#e9eff7; font:14px/1.5 system-ui,sans-serif; color-scheme:dark }
.office a { color:inherit; text-decoration:none }
.bar,.brand,.back,.tabs,.btn,.sec-head,.sec-head h1,.sec-head h2,.accept-inline,.new-proj { display:flex; align-items:center; gap:10px }
.bar { padding:0 22px; gap:24px; background:#101821; border-bottom:1px solid var(--office-line) }
.brand { font-size:15px; white-space:nowrap }
.brand b { font:11px monospace; color:var(--office-accent); letter-spacing:.16em }
.back,.who,.muted,.sec-head small { color:var(--office-muted); font-size:13px }
.tabs { flex:1; gap:4px; justify-content:center }
.office .tab { display:flex; align-items:center; gap:6px; color:#a9b8c9; white-space:nowrap; padding:17px 18px; border-bottom:2px solid transparent }
.office .tab.active { color:var(--office-accent); border-color:currentColor }
.badge { background:#75e0de; color:#0e1b26; padding:1px 5px; font:12px monospace; border-radius:10px }
.main { flex:1; min-height:0; overflow:auto }
.view { max-width:1180px; margin:auto; padding:clamp(16px,4vw,52px) 24px; display:grid; gap:20px; align-content:start }
.view.retouch { position:relative; padding:0; max-width:none; height:100%; min-height:550px; display:flex; gap:0 }
.editor { flex:1; min-width:0; display:flex; flex-direction:column }
.editor :deep(.lab) { flex:1 }
.library { flex:none; width:clamp(210px,17vw,265px); padding:18px 14px; box-sizing:border-box; background:#0f1822; border-right:1px solid #23303e; overflow:auto; scrollbar-width:thin }
.library h3,.library a,.new-project { display:flex; align-items:center; gap:9px; font-size:13px }
.library h3 { margin:24px 8px 6px; color:#a7bbca; justify-content:space-between; font-weight:550; min-height:28px }
.library p,.library small { display:block; font-size:12px; color:#869bad; margin:3px 0 }
.library p { padding:6px 8px }
.library a { padding:11px 9px; border-radius:8px; color:#c4d1df }
.library a:hover,.library a.selected { background:#193445; color:#8ff8ed }
.library a span { flex:1; min-width:0; overflow-wrap:anywhere }
.new-project { width:100%; background:#74e6e4; color:#08202b; font-weight:650; justify-content:center; border:0; padding:11px; border-radius:8px; cursor:pointer }
.new-proj { margin-top:10px }
.new-proj input { min-width:0; flex:1; background:#0b141e; border:1px solid #33475a; padding:7px; color:#fff; border-radius:6px }
.scrim { display:none }
.orders { font-size:13px; white-space:nowrap }
@media(max-width:1079px){
 .library { position:absolute; inset:0 auto 0 0; z-index:12; width:248px }
 .scrim { display:block; position:absolute; inset:0; z-index:11; background:#0008; border:none }
}
.btn,.reload,.link { border:0; background:transparent; color:var(--office-accent); font:inherit; cursor:pointer; padding:5px }
.btn:hover,.reload:hover,.office a:hover { color:white }
.reload { display:grid }
.err { color:#ffb494; margin:8px 20px }
.sec-head { justify-content:space-between; flex-wrap:wrap }
.sec-head h1,.sec-head h2 { margin:0; font-size:21px; font-weight:600 }
.accept-inline { color:var(--office-muted); font-size:13px }
.accept-inline.on { color:var(--office-accent) }
.accept-inline button { background:#43505d; border:0; width:42px; padding:3px; border-radius:20px; cursor:pointer }
.accept-inline button span { display:block; width:18px; height:18px; background:white; border-radius:50%; transition:transform .18s }
.accept-inline.on button { background:#23817f }
.accept-inline.on button span { transform:translateX(18px) }
.view.credentials { max-width:800px }
.credentials :deep(.pp-head h2) { font-size:22px }
.credentials :deep(.pp-head small),.credentials :deep(.pp-hint) { font-size:13px!important; color:#afc2d2!important }
.messages {
  grid-template-columns:minmax(250px,330px) minmax(0,1fr);
  grid-template-rows:minmax(0,1fr);
  height:100%;
  --ink-950:#eff6fb; --ink-800:#deebf4; --ink-600:#b9cbd9; --ink-400:#96acbf;
  --paper-50:#101923; --paper-100:#152330; --paper-200:#2c3e4d;
  --coral:var(--office-accent); --coral-dark:#ffb586;
}
.msg-thread { display:flex; flex-direction:column; min-height:0; border:1px solid var(--office-line); background:#0e161f; border-radius:14px; padding:clamp(12px,2vw,24px); gap:12px }
.msg-list { overflow:auto; min-height:0 }
.msg-list,.msg-thread { min-width:0 }
.msg-list .sec-head { margin-bottom:18px }
.empty { padding:20vh 20px; text-align:center }
.back-list { display:none }
@media(max-width:860px){
 .bar { gap:6px; padding:0 10px }
 .brand,.back span,.who { display:none }
 .office .tab { padding:14px 8px; font-size:13px }
 .messages { grid-template-columns:minmax(0,1fr) }
 .msg-list.hide,.msg-thread:not(.show) { display:none }
 .back-list { display:flex }
 .view { padding:20px 14px }
}
@media(max-width:760px){
 .tabs { justify-content:space-around; gap:0 }
 .office .tab { font-size:clamp(10px,3.1vw,13px); padding:15px 2px }
 .bar { flex-wrap:wrap; column-gap:12px; row-gap:0; padding-top:5px }
 .tabs { flex-basis:100%; order:5 }
 .orders { margin-left:auto }
 .view.retouch { height:auto }
 .library,.scrim { position:fixed; top:78px }
 .sec-head h1 { font-size:17px }
}
</style>
