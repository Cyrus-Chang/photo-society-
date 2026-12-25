<script setup lang="ts">
import { ArrowRight, Loader2, Plus, Search, Sparkles, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import MarketPostCard from '../components/MarketPostCard.vue'
import MarketFilters from '../components/MarketFilters.vue'
import BaseModal from '../components/BaseModal.vue'
import PageAtmosphere from '../components/PageAtmosphere.vue'
import {
  acceptPost,
  demoRequirements,
  getPostReference,
  getMarketPosts,
  getPostMessages,
  getPostState,
  replyChat,
  sendPostMessage,
  type PostMessage
} from '../services/api'
import { session } from '../utils/session'
import { allCities, useBrowseCity } from '../utils/browseCity'
import { CITIES } from '../utils/profile'
import {
  applyMarketFilters,
  defaultMarketFilters,
  describeMarketFilters,
  filterKindCounts,
  hasActiveMarketFilter,
  sortMarketPosts,
  todayInShanghai,
  type MarketFilterChip,
  type MarketFilterState
} from '../utils/marketFilters'
import type { MarketPost } from '../types'
const route = useRoute()
const posts = ref<MarketPost[]>([])
const loading = ref(true)
const error = ref('')
const samples = ref(false)
const loadingController = new AbortController()
const references = ref<string[]>([])
const imageError = ref(false)
const { city, selectCity } = useBrowseCity()
const search = ref('')
const activePost = ref<MarketPost | null>(null)
/** 2026-12-16 接拍筛选：类型 / 题材 / 城市(路由) / 日期 / 时段 / 预算 / 排序，单行展示、点选即生效 */
const filters = ref<MarketFilterState>({ ...defaultMarketFilters })
const today = computed(() => todayInShanghai())

/* 真实留言线程 */
const messages = ref<PostMessage[]>([])
const threadLoading = ref(false)
const draft = ref('')
const sending = ref(false)
const drafting = ref(false)
const threadError = ref('')
const postStatus = ref('招募中')
const acceptedBy = ref('')
/** 接单成功后后端生成的订单号；空串 = 还没接 */
const orderCreated = ref<{ id: string; label: string } | null>(null)
const taking = ref(false)

const myName = computed(() => (session.name || '摄影师').trim() || '摄影师')
async function loadPosts() {
  loading.value = true
  error.value = ''
  posts.value = []
  samples.value = false
  try {
    posts.value = await getMarketPosts(loadingController.signal)
  } catch {
    if (loadingController.signal.aborted) return
    error.value = '暂时无法读取接拍单，请检查网络后重试。'
  } finally {
    loading.value = false
  }
  if (!posts.value.length) {
    posts.value = demoRequirements()
    samples.value = posts.value.length > 0
  }
}

onMounted(loadPosts)
onBeforeUnmount(() => loadingController.abort())

watch(activePost, (post, _, onCleanup) => {
  references.value = []
  imageError.value = false
  if (!post?.attachmentIds?.length) return
  const controller = new AbortController()
  const urls: string[] = []
  onCleanup(() => {
    controller.abort()
    urls.forEach(url => URL.revokeObjectURL(url))
  })
  post.attachmentIds.forEach(async (id, index) => {
    try {
      const blob = await getPostReference(id, controller.signal)
      if (controller.signal.aborted) return
      urls[index] = URL.createObjectURL(blob)
      references.value = urls.filter(Boolean)
    } catch {
      if (!controller.signal.aborted) imageError.value = true
    }
  })
})

async function openPost(post: MarketPost) {
  activePost.value = post
  orderCreated.value = null
  draft.value = ''
  threadError.value = ''
  messages.value = []
  postStatus.value = post.status
  if (samples.value) return
  acceptedBy.value = ''
  threadLoading.value = true
  try {
    const [thread, state] = await Promise.all([getPostMessages(post.id), getPostState(post.id)])
    if (activePost.value?.id !== post.id) return
    messages.value = thread
    if (state?.status) postStatus.value = state.status
    if (state?.acceptedBy) acceptedBy.value = state.acceptedBy
  } finally {
    if (activePost.value?.id === post.id) threadLoading.value = false
  }
}

async function reloadThread() {
  const post = activePost.value
  if (!post) return
  messages.value = await getPostMessages(post.id)
  const state = await getPostState(post.id)
  if (state?.status) postStatus.value = state.status
  if (state?.acceptedBy) acceptedBy.value = state.acceptedBy
}

async function sendReply() {
  const post = activePost.value
  const content = draft.value.trim()
  if (!post) return
  if (!content) {
    threadError.value = '先写一句再发。'
    return
  }
  sending.value = true
  threadError.value = ''
  try {
    const saved = await sendPostMessage(post.id, content, myName.value)
    if (!saved) {
      threadError.value = '留言未发送，请稍后重试。'
      return
    }
    draft.value = ''
    await reloadThread()
  } finally {
    sending.value = false
  }
}

/** AI 只起草，不代发；草稿进 textarea，改完由本人点发送 */
async function draftWithAi() {
  const post = activePost.value
  if (!post) return
  drafting.value = true
  threadError.value = ''
  try {
    const isAssistant = post.kind === 'assistant'
    const result = await replyChat({
      message: isAssistant
        ? `我是摄影助理，想应聘这条招募：「${post.title}」，${post.city} · ${post.location}，${post.date} ${post.time}${post.budget ? `，${post.budget}` : ''}。用一句话给发帖人 ${post.author} 开场，先说明自己能帮什么、什么时候有空，不压价、不承诺自己做不到的事。`
        : `我是摄影师，想接这条需求：「${post.title}」，${post.city} · ${post.location}，${post.date} ${post.time}${post.budget ? `，${post.budget}` : ''}。用一句话给发帖人 ${post.author} 开场，不报价、不承诺档期，先问清对方想要什么。`,
      persona: 'zhaoye',
      mode: 'draft',
      context: { name: post.author, city: post.city, nextSlot: `${post.date} ${post.time}`, scene: post.title }
    })
    draft.value = (result.reply || '').trim()
  } catch {
    threadError.value = 'AI 这次没起草出来，你可以直接自己写一句。'
  } finally {
    drafting.value = false
  }
}

async function takePost() {
  const post = activePost.value
  if (!post?.canAccept || taking.value) return
  threadError.value = ''
  orderCreated.value = null
  taking.value = true
  try {
    const result = await acceptPost(post.id)
    const unavailable = ['POST_ALREADY_ACCEPTED', 'POST_EXPIRED', 'POST_NOT_FOUND'].includes(result.code ?? '')
    if (result.ok || unavailable) posts.value = posts.value.filter(item => item.id !== post.id)
    if (activePost.value?.id !== post.id) return
    if (!result.ok) {
      const acceptedLabel = post.kind === 'assistant' ? '已应聘' : '已接单'
      if (unavailable) postStatus.value = result.code === 'POST_ALREADY_ACCEPTED' ? acceptedLabel : '已结束'
      threadError.value = result.error || '接单没有成功'
      return
    }
    postStatus.value = result.status || (post.kind === 'assistant' ? '已应聘' : '已接单')
    acceptedBy.value = result.acceptedBy || myName.value
    orderCreated.value = result.order ? { id: result.order.id, label: result.order.statusLabel } : null
  } finally {
    taking.value = false
  }
}

const cities = computed(() => Array.from(new Set([...CITIES, ...posts.value.map(post => post.city), city.value])).filter(item => item !== allCities))
const filterContext = computed(() => ({
  city: city.value,
  search: search.value,
  today: today.value
}))
const visiblePosts = computed(() => sortMarketPosts(
  applyMarketFilters(posts.value, filters.value, filterContext.value),
  filters.value.sort
))
const kindCounts = computed(() => filterKindCounts(posts.value, filters.value, filterContext.value))
const filterChips = computed(() => describeMarketFilters(filters.value, city.value, search.value, today.value))
const hasFilter = computed(() => hasActiveMarketFilter(filters.value, city.value, search.value))

function clearChip(chip: MarketFilterChip) {
  if (chip.key === 'city') {
    selectCity(allCities)
    return
  }
  if (chip.key === 'search') {
    search.value = ''
    return
  }
  filters.value = chip.clear()
}

function clearFilters() {
  selectCity(allCities)
  search.value = ''
  filters.value = { ...defaultMarketFilters }
}

</script>

<template>
  <div class="market-page ps-market">
    <PageAtmosphere variant="market" />
    <h1 class="sr-only">接拍</h1>

    <section class="market-toolbar" aria-label="筛选接拍信息">
      <h2 class="market-title">拍摄需求</h2>
      <MarketFilters
        v-model="filters"
        :kind-counts="kindCounts"
        :cities="cities"
        :city="city"
        @update:city="selectCity"
      />
      <div class="toolbar-actions">
        <label class="compact-search"><Search :size="16" aria-hidden="true" /><span class="sr-only">搜索标题、地点或关键词</span><input v-model="search" placeholder="搜标题或地点" /></label>
        <router-link class="ps-publish" to="/publish"><span class="ps-publish-badge"><Plus :size="16" aria-hidden="true" /></span>发布需求</router-link>
      </div>
    </section>

    <div class="ps-filterbar" aria-label="当前筛选">
      <div class="ps-filters">
        <button
          v-for="chip in filterChips"
          :key="chip.key"
          type="button"
          class="ps-chip ps-chip-btn"
          :aria-label="`移除筛选：${chip.label}`"
          @click="clearChip(chip)"
        >{{ chip.label }}<X :size="12" aria-hidden="true" /></button>
        <button v-if="hasFilter" class="ps-clear" @click="clearFilters">清除</button>
      </div>
      <span :key="visiblePosts.length" class="ps-result">{{ loading ? '读取中' : error && !samples ? '加载失败' : `${visiblePosts.length} 条${samples ? '示例' : '结果'}` }}</span>
    </div>

    <p v-if="error" class="market-note" role="alert">{{ error }} <button type="button" @click="loadPosts">重新加载</button></p>
    <p v-if="!loading && samples" class="market-note" role="status">{{ error ? '' : '暂无待接需求。' }}以下为只读示例，不能留言或接单。</p>
    <p v-else-if="!loading && posts.some(post => post.id === route.query.postId)" class="market-note" role="status">已发布到接拍。{{ session.orderAccountId ? '' : '仅演示账号可见。' }}</p>

    <section class="market-list ps-list" aria-label="拍摄需求列表">
      <div v-if="loading" class="market-skeleton" aria-hidden="true"><div v-for="i in 3" :key="i" class="market-skeleton-row"><span /><div><i /><i /></div></div></div>
      <template v-else>
        <template v-for="(post, index) in visiblePosts" :key="post.id">
          <MarketPostCard :post="post" :index="index" @open="openPost" />
          <div v-if="(index + 1) % 3 === 0 && index + 1 < visiblePosts.length" class="ps-perf" aria-hidden="true" />
        </template>
      </template>
    </section>

    <div v-if="!loading && !error && !visiblePosts.length" class="empty-requests">
      <h3>{{ hasFilter ? '没有符合筛选条件的需求' : '暂时没有待接的拍摄需求' }}</h3>
      <button v-if="hasFilter" type="button" class="text-button" @click="clearFilters">清除筛选</button>
      <RouterLink v-else class="ps-empty-link" to="/publish">发布拍摄需求 <ArrowRight :size="15" /></RouterLink>
    </div>

    <BaseModal :open="Boolean(activePost)" labelled-by="post-dialog-title" size="lg" @close="activePost = null">
      <div v-if="activePost" class="post-dialog">
        <p class="post-dialog-kicker">{{ activePost.kind === 'assistant' ? '找摄影助理' : '拍摄需求' }} · {{ activePost.city }}</p>
        <h2 id="post-dialog-title">{{ activePost.title }}</h2>
        <p class="post-dialog-meta">{{ activePost.location }} · {{ activePost.date }} {{ activePost.time }}</p>
        <p class="post-dialog-desc">{{ activePost.description }}</p>
        <dl class="post-dialog-facts">
          <div><dt>发起人</dt><dd>{{ activePost.author }}</dd></div>
          <div v-if="activePost.category"><dt>题材</dt><dd>{{ activePost.category }}</dd></div>
          <div v-if="activePost.budget"><dt>{{ activePost.kind === 'assistant' ? '报酬' : '费用' }}</dt><dd>{{ activePost.budget }}</dd></div>
          <div v-if="activePost.spots"><dt>{{ activePost.kind === 'assistant' ? '招募人数' : '名额' }}</dt><dd>{{ activePost.spots }}</dd></div>
          <div><dt>状态</dt><dd class="post-dialog-status" :class="{ 'is-taken': postStatus !== '招募中' }">{{ postStatus }}<template v-if="acceptedBy"> · {{ acceptedBy }}</template></dd></div>
        </dl>

        <div v-if="references.length" class="post-refs">
          <img v-for="url in references" :key="url" :src="url" alt="拍摄参考图" />
        </div>
        <p v-if="imageError">部分参考图暂时无法显示。</p>
        <button v-if="samples" type="button" class="text-button" @click="activePost = null">关闭示例</button>
        <section v-else class="post-thread" aria-label="给发帖人的留言">
          <div class="post-thread-head">
            <h3>给 {{ activePost.author }} 留言</h3>
            <span v-if="messages.length" class="post-thread-count">{{ messages.length }} 条</span>
          </div>

          <p v-if="threadLoading" class="post-thread-empty">正在读取留言…</p>
          <p v-else-if="!messages.length" class="post-thread-empty">还没有留言。说一句你想怎么拍、什么时候有空，对方就能看到。</p>
          <ul v-else class="post-thread-list">
            <li v-for="message in messages" :key="message.id" class="post-thread-item" :class="message.role === 'client' ? 'is-client' : 'is-mine'">
              <span class="post-thread-who">{{ message.author || '摄影师' }}</span>
              <p>{{ message.content }}</p>
            </li>
          </ul>

          <label class="post-thread-field">
            <span class="sr-only">留言内容</span>
            <textarea v-model="draft" rows="3" placeholder="比如：周六晚上我有空，小寨那片我熟，可以先看两张你想拍的参考。" :disabled="sending" />
          </label>

          <p v-if="threadError" class="post-thread-error" role="status">{{ threadError }}</p>

          <div class="post-dialog-actions">
            <button class="ps-publish post-dialog-primary" type="button" :disabled="sending || !draft.trim()" @click="sendReply">
              <Loader2 v-if="sending" :size="16" aria-hidden="true" />{{ sending ? '发送中…' : '发送留言' }}
            </button>
            <button class="text-button" type="button" :disabled="drafting" @click="draftWithAi">
              <Sparkles :size="16" aria-hidden="true" />{{ drafting ? '起草中…' : 'AI 帮我起草一句' }}
            </button>
            <button
              class="text-button"
              type="button"
              v-if="activePost.canAccept"
              :disabled="postStatus !== '招募中' || taking"
              @click="takePost"
            >{{ taking ? (activePost.kind === 'assistant' ? '应聘中…' : '接单中…') : postStatus === '招募中' ? (activePost.kind === 'assistant' ? '应聘这条' : '接这条') : postStatus }}</button>
            <button class="text-button" type="button" @click="activePost = null">关闭</button>
          </div>

          <p v-if="orderCreated" class="post-order-note" role="status">
            订单已生成：{{ orderCreated.id }} · {{ orderCreated.label }}
            <router-link :to="{ name: 'order-detail', params: { id: orderCreated.id } }">查看订单</router-link>
          </p>

          <p class="post-thread-note">
            AI 只替你把这句话打个草稿，发出去的是你本人；接单后时间与价格仍以双方确认为准。
          </p>
        </section>
      </div>
    </BaseModal>
  </div>
</template>

<style scoped>
.market-title { font-size: 18px; margin: 0 0 12px; color: #edf1f4; }
.market-note { margin: 14px 0; color: #e7c7b8; font-size: 13px; }
.market-note button { color: inherit; text-decoration: underline; background: none; }
.empty-requests { padding: 12vh 0; text-align: center; color: #edf1f4; }
.empty-requests h3 { margin-bottom: 20px; font-size: clamp(18px, 3vw, 30px); }
.post-refs { display: flex; gap: 10px; overflow-x: auto; margin: 12px 0; }
.post-refs img { max-height: 230px; object-fit: contain; border-radius: 8px; }

/* 2026-11-17 真实留言线程（接拍页帖子详情） */
.post-thread {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid rgba(238, 242, 245, .12);
}
.post-thread-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.post-thread-head h3 {
  margin: 0;
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-size: 17px;
  font-weight: 600;
  color: #eef2f5;
}
.post-thread-count { color: rgba(238, 242, 245, .45); font-size: 11px; }
.post-thread-empty { margin: 0 0 12px; color: rgba(238, 242, 245, .5); font-size: 12px; line-height: 1.7; }
.post-thread-list { display: grid; gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; }
.post-thread-item { display: grid; gap: 4px; padding: 10px 12px; border-radius: 12px; background: rgba(238, 242, 245, .05); border: 1px solid rgba(238, 242, 245, .1); }
.post-thread-item.is-mine { border-color: rgba(233, 139, 107, .34); background: rgba(233, 139, 107, .09); }
.post-thread-who { font-size: 10.5px; letter-spacing: .06em; color: rgba(238, 242, 245, .55); }
.post-thread-item.is-mine .post-thread-who { color: #f0a48f; }
.post-thread-item p { margin: 0; color: #eef2f5; font-size: 13px; line-height: 1.65; }
.post-thread-field { display: block; margin-bottom: 12px; }
.post-thread-field textarea {
  width: 100%;
  padding: 12px 14px;
  border: 1px solid rgba(238, 242, 245, .16);
  border-radius: 14px;
  background: rgba(238, 242, 245, .04);
  color: #eef2f5;
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  resize: vertical;
}
.post-thread-field textarea:focus-visible { outline: 2px solid rgba(233, 139, 107, .55); outline-offset: 1px; }
.post-thread-error { margin: 0 0 10px; color: #f0a48f; font-size: 12px; }
.post-thread-note { margin: 12px 0 0; color: rgba(238, 242, 245, .4); font-size: 11px; line-height: 1.7; }
.post-dialog-status.is-taken { color: #f0a48f; }
/* 2026-11-17 P0：接单成功后把后端生成的订单号亮出来，并给一条直达订单页的路 */
.post-order-note {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  margin: 12px 0 0; padding: 10px 12px;
  border: 1px solid rgba(167, 216, 187, .3); border-radius: 12px;
  background: rgba(167, 216, 187, .07);
  color: #a7d8bb; font-size: 12px; line-height: 1.6;
}
.post-order-note a { color: #ffd9c9; text-decoration: underline; text-underline-offset: 3px; }
.post-order-note a:hover { color: #fff; }
</style>
