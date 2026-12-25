<script setup lang="ts">
import { ArrowRight, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import ShootDatePicker from './ShootDatePicker.vue'
import { beijingDateKey } from '../features/schedule/schedule'
import BaseModal from './BaseModal.vue'
import { ApiError, createBooking, getBookingSlotAvailability } from '../services/api'
import { useRoute } from 'vue-router'
import type { BookingOrder } from '../types'
import { resolveWorkImage } from '../utils/media'
import { slotAvailabilityLabel } from '../utils/slotAvailability'

/**
 * 共用邀约表单（2026-12-06 样片引用 → 邀约改造）。
 *
 * 作品详情页与摄影师主页共用这一张表单：
 * · 作品详情页不传 reference（页面本身就是那件作品，弹窗不重复展示参考卡）；
 * · 摄影师主页把 `?work=` 选中的参考作品传进来，也可以传 null（纯按摄影师邀约）。
 *
 * 约定（t3 按此对接）：
 * · 组件不读路由、不写 URL、不负责「移除参考」——那三件事都归父页面；
 * · 组件不改写父页面的参考选择：不会自动填需求、不会自动选日期；
 * · 必选入参 open / photographerId / photographerName，
 *   可选 reference / canBook / workId / slotLabel；事件只有 close / sent。
 *
 * 两条建单路径（请求体不同，别混）：
 * · workId 有值  → { workId, date, start, end }：作品详情页，订单仍挂在 work_id 上（改造前的旧分支）；
 * · workId 为空  → { photographerId, referenceWorkId?, date, start, end }：摄影师主页，
 *   参考作品作为参考关系带走，没有参考作品就不带 referenceWorkId 字段。
 */
const props = withDefaults(defineProps<{
  open: boolean
  photographerId: string
  photographerName: string
  /** 参考作品：只有 id / 标题 / 缩略图，表单只展示，不据此推断需求或日期。
   *  可选：详情页不传（本页就是那件作品，不重复展示参考卡），摄影师主页传选中作品或 null。 */
  reference?: { id: string; title: string; thumbnailUrl: string } | null
  /** 是否可以发邀约（摄影师不接单 / 是自己的作品时由父页面传 false） */
  canBook?: boolean
  /** 作品详情页专用：有值走「按作品建单」旧分支；默认 undefined 表示按摄影师建单 */
  workId?: string | null
  /** 副标题里的档期串（如「周六 18:00–21:00 · 雁塔」）；传了才显示「· 档期 X」 */
  slotLabel?: string
  priceNote?: string
}>(), {
  reference: null,
  canBook: true,
  priceNote: '报价未知'
})

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'sent', order: BookingOrder): void
}>()

const scope = ref('')
watch(() => [props.photographerId, props.workId, props.reference?.id], () => { scope.value = '' })
const date = ref('')
const datePicker = ref<InstanceType<typeof ShootDatePicker>>()
const start = ref('')
const end = ref('')
const sending = ref(false)
const submitError = ref('')
const needsOrderLogin = ref(false)
const slotMessage = ref('')
const route = useRoute()

// 与作品详情页改造前一致：按上海时区取「今天」，避免跨时区时把今天判成过去
const today = () => beijingDateKey(Date.now())
const referenceImage = computed(() => (props.reference ? resolveWorkImage(props.reference.thumbnailUrl) : ''))
// 数据里没有独立的价格字段，就写「面议」，不编数字（与改造前一致）

// 打开时清掉上一次的报错；日期 / 时段保留用户自己填过的值，
// 只有发出去之后才清空（改造前就是这个行为）。
watch(() => props.open, (open) => {
  if (open) {
    submitError.value = ''
    needsOrderLogin.value = false
  }
})

watch([() => props.open, () => props.photographerId, date, start, end],
  ([open, id, day, from, to], _, onCleanup) => {
    if (!open) return
    if (!day || day < today() || !from || !to || from >= to) {
      slotMessage.value = '请选择有效的日期和起止时间查看档期。'
      return
    }

    slotMessage.value = '正在核对所选时段…'
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const slot = await getBookingSlotAvailability(id, day, from, to, controller.signal).catch(() => undefined)
      if (!controller.signal.aborted) slotMessage.value = slotAvailabilityLabel(slot)
    }, 250)
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  }, { immediate: true })

function close() {
  // 发送中不允许关闭，避免「请求已发出但用户以为取消了」
  if (!sending.value) emit('close')
}

async function submit() {
  if (!props.open || !props.canBook || sending.value) return
  submitError.value = ''
  needsOrderLogin.value = false
  if (!datePicker.value?.validate()) return
  if (!start.value || !end.value || start.value >= end.value) {
    submitError.value = '请选择有效的期望日期和时段，结束时间须晚于开始时间。'
    return
  }

  sending.value = true
  try {
    // 两条路径分开：详情页 workId 有值 → 按作品建单（改造前的旧分支）；
    // 摄影师主页 workId 为空 → 按摄影师建单，参考作品只作为参考关系带走。
    const order = await createBooking(
      props.workId
        ? { workId: props.workId, scope: scope.value, date: date.value, start: start.value, end: end.value }
        : {
            photographerId: props.photographerId,
            // 没有参考作品就不带这个字段（传 null，api 层会整字段省略）
            referenceWorkId: props.reference?.id ?? null,
            scope: scope.value,
            date: date.value,
            start: start.value,
            end: end.value
          }
    )
    scope.value = ''
    date.value = ''
    start.value = ''
    end.value = ''
    emit('sent', order)
  } catch (error) {
    needsOrderLogin.value = error instanceof ApiError && error.status === 401
    submitError.value = error instanceof Error ? error.message : '暂时无法确认送达，请稍后重试。'
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <BaseModal :open="open" :close-on-backdrop="!sending" labelled-by="booking-title" @close="close">
    <form class="work-booking-form" @submit.prevent="submit">
      <button class="modal-close" type="button" aria-label="关闭约拍" :disabled="sending" @click="close"><X :size="20" /></button>
      <h2 id="booking-title">发起约拍</h2>
      <p>{{ photographerName }}<template v-if="slotLabel"> · 档期 {{ slotLabel }}</template></p>
      <div v-if="reference" class="booking-reference">
        <img :src="referenceImage" :alt="reference.title" />
        <div>
          <span>参考作品</span>
          <strong>{{ reference.title }}</strong>
        </div>
      </div>
      <ShootDatePicker ref="datePicker" v-model="date" :disabled="sending" label="期望日期" placeholder="选择期望日期" />
      <div class="booking-time-fields">
        <label>开始时间<input v-model="start" type="time" :disabled="sending" required /></label>
        <label>结束时间<input v-model="end" type="time" :disabled="sending" required /></label>
      </div>
      <label>修图偏好（选填）<input v-model="scope" maxlength="800" :disabled="sending" placeholder="例如，自然肤色的暖调夜景人像" /></label>
      <p role="status">{{ slotMessage }}</p>
      <div class="booking-summary"><span>{{ workId || reference ? '参考作品服务价' : '服务价' }}</span><strong>{{ priceNote }}</strong></div>
      <p v-if="submitError" class="booking-error" role="alert">{{ submitError }}</p>
      <RouterLink v-if="needsOrderLogin" class="text-button" :to="{ name: 'login', query: { redirect: route.fullPath } }">登录拍社</RouterLink>
      <button class="button button-primary" type="submit" :disabled="sending || !canBook">
        {{ sending ? '发送中…' : '发送约拍请求' }} <ArrowRight :size="17" />
      </button>
    </form>
  </BaseModal>
</template>

<style scoped>
.work-booking-form h2 { margin: 0 0 8px; }
.work-booking-form > p { color: #bac5cc; font-size: 13px; }
.work-booking-form label { display: grid; gap: 6px; min-width: 0; margin-top: 16px; font-size: 13px; }
.work-booking-form input { width: 100%; min-width: 0; padding: 10px; border: 1px solid #45535d; border-radius: 10px; color: inherit; background: #1d2730; color-scheme: dark; }
.schedule-date { margin-top: 16px; }
.booking-time-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.work-booking-form .booking-summary { border-color: #45535d; color: #bac5cc; }
.work-booking-form .booking-summary strong { color: #edf1f4; }
.work-booking-form .booking-error { color: #ffad99; margin: 0 0 12px; }
/* 参考作品：只展示缩略图 + 标题，不预填任何需求字段 */
.booking-reference { display: flex; align-items: center; gap: 10px; min-width: 0; margin-top: 14px; padding: 8px; border: 1px solid #45535d; border-radius: 12px; background: #1d2730; }
.booking-reference img { flex: none; width: 56px; height: 56px; object-fit: cover; border-radius: 8px; background: #0b1015; }
.booking-reference div { display: grid; gap: 4px; min-width: 0; }
.booking-reference span { color: #bac5cc; font-size: 11px; }
.booking-reference strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 500; }
</style>
