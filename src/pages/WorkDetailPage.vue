<script setup lang="ts">
import { ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, Clock3, MapPin, ShieldCheck } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BookingFormModal from '../components/BookingFormModal.vue'
import DetailStatus from '../components/DetailStatus.vue'
import { getPublishedQuote, getWork } from '../services/api'
import type { BookingOrder, WorkCard } from '../types'
import { sampleProfile } from '../data/sampleProfiles'
import { discoverReturnPath, quoteLabel } from '../utils/discoverBudget'
import { makeAvatar } from '../utils/avatar'
import { localPortfolioId, localPortfolioProfile } from '../utils/localPortfolio'
import { isAuthed } from '../utils/session'
import { useDetail } from '../utils/useDetail'

const route = useRoute()
const router = useRouter()
const bookingOpen = ref(false)
const sentOrder = ref<BookingOrder | null>(null)
const { state, retry } = useDetail('work', getWork, () => {
  bookingOpen.value = false
  sentOrder.value = null
})
const work = computed(() => state.value.status === 'success' ? state.value.data : null)
const author = computed(() => {
  const data = work.value?.author
  return data && data.id === localPortfolioId.value ? { ...data, ...localPortfolioProfile.value } : data
})
const canBook = computed(() => work.value?.viewer === 'member' && work.value.canBook === true && Boolean(author.value))
const slotLabel = computed(() => author.value?.nextSlot || '待确认')
const quoteSummary = ref<Pick<WorkCard, 'quote' | 'quoteStatus'>>({})
const quoteId = computed(() => typeof route.query.quote === 'string' ? route.query.quote : undefined)
const discoverPath = computed(() => discoverReturnPath(route.query.returnTo))
const priceNote = computed(() => {
  const sample = author.value?.sample && sampleProfile(author.value.id)
  return sample && !quoteSummary.value.quote ? `模拟报价 ¥${sample.price} / 组` : quoteLabel(quoteSummary.value)
})

watch([work, quoteId], async ([current, id], _, cleanup) => {
  quoteSummary.value = {}
  if (current?.viewer !== 'member' || !current.author) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  const summary = await getPublishedQuote(current.author.id, current.id, id, controller.signal)
  if (!controller.signal.aborted) quoteSummary.value = summary
}, { immediate: true })

function onBook() {
  if (!work.value || work.value.id !== route.params.id) return
  if (work.value.viewer === 'guest' || work.value.viewer === 'demo') {
    void router.push({ name: 'login', query: { redirect: route.fullPath, orderSession: '1' } })
    return
  }
  if (!canBook.value) return
  sentOrder.value = null
  bookingOpen.value = true
}

function closeBooking() {
  bookingOpen.value = false
}

// 表单自己校验、自己发请求；成功后把订单交回来，本页只负责收起弹窗 + 弹提示。
function onBookingSent(order: BookingOrder) {
  if (!bookingOpen.value || order.workId !== work.value?.id || order.photographerId !== author.value?.id) return
  sentOrder.value = order
  bookingOpen.value = false
}
</script>

<template>
  <div v-if="work" class="detail-page">
    <router-link class="back-link" :to="isAuthed ? discoverPath : '/'">
      <ArrowLeft :size="16" />{{ isAuthed ? '返回作品墙' : '返回首页' }}
    </router-link>
    <section class="work-detail-layout">
      <div class="detail-image">
        <img :src="work.imageUrl" :alt="work.title" />
        <span class="image-caption">{{ work.location }}</span>
      </div>
      <div class="detail-copy">
        <p class="eyebrow">作品详情<template v-if="work.city"> · {{ work.city }}</template></p>
        <h1>{{ work.title }}</h1>
        <p v-if="work.viewer === 'demo'" class="detail-author-locked">演示浏览</p>
        <div v-if="author" class="detail-author">
          <img :src="author.avatar || makeAvatar(author.name)" :alt="author.name" />
          <div>
            <strong>{{ author.name }}</strong>
            <span>{{ author.role === 'enthusiast' ? '摄影爱好者' : '摄影师' }} · {{ author.city }}</span>
            <span class="detail-price">{{ priceNote }}</span>
          </div>
          <router-link :to="{ name: 'photographer', params: { id: author.id }, query: { work: work.id, returnTo: discoverPath, quote: quoteId } }">看主页 <ArrowRight :size="15" /></router-link>
        </div>
        <p v-if="work.story">{{ work.story }}</p>
        <p v-if="work.series">系列 · {{ work.series }}</p>
        <p v-else-if="work.viewer === 'guest'" class="detail-author-locked">登录后可以查看摄影师信息和档期。</p>
        <div class="detail-facts">
          <div><MapPin :size="16" /><span>拍摄地<strong>{{ work.location }}</strong></span></div>
          <div v-if="author"><CalendarDays :size="16" /><span>最近档期<strong>{{ slotLabel }}</strong></span></div>
          <div v-if="author">
            <Clock3 :size="16" />
            <span>接单状态<strong :class="{ good: canBook }">{{ canBook ? '可发邀约' : '作品参考' }}</strong></span>
          </div>
        </div>
        <div class="detail-tags">
          <span v-for="tag in work.styles" :key="'style-' + tag">风格 · {{ tag }}</span>
          <span v-for="tag in work.types || []" :key="'type-' + tag" class="detail-type-tag">类型 · {{ tag }}</span>
        </div>
        <button v-if="work.viewer === 'guest' || canBook" type="button" class="button button-primary detail-book" @click="onBook">
          {{ work.viewer === 'guest' ? '登录后约拍' : '约 TA 拍同款感觉' }}
          <ArrowRight :size="17" />
        </button>
        <div v-if="canBook" class="detail-trust"><ShieldCheck :size="16" /><span>平台记录时间、地点和最终价格，线下完成付款</span></div>
      </div>
    </section>

    <BookingFormModal
      v-if="canBook && author"
      :open="bookingOpen"
      :photographer-id="author.id"
      :photographer-name="author.name"
      :can-book="canBook"
      :work-id="work.id"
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
  </div>
  <DetailStatus v-else :state="state" label="作品" @retry="retry" />
</template>

<style scoped>
/* 邀约表单已抽到 BookingFormModal.vue，表单内的样式跟着组件走；这里只留页面自己的提示条 */
.toast a { color: inherit; text-decoration: underline; }
</style>
