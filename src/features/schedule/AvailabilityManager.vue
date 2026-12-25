<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { CalendarPlus, ChevronLeft, ChevronRight, X } from 'lucide-vue-next'
import {
  StudioApiError, cancelStudioSlot, createStudioSlot, formatSlot, type SlotInput, type StudioSlot
} from '../../services/studio'
import { makeRequestKey } from '../../utils/studioUploads'
import { session } from '../../utils/session'
import { officeLocation } from '../office/officeView'
import { beijingDateKey, confirmedOrders, formatBeijingTime, orderRange, findConflict, validateSlotInput, type OrderWithSlot } from './schedule'

/**
 * 可约档期管理（办公页日程视图与 /discover/slots 共用）。
 * 只调用真实 /me/studio/slots 接口；同一表单内容重复提交复用同一 Idempotency-Key，避免重复发布。
 */
const props = defineProps<{
  slots: StudioSlot[]
  orders?: OrderWithSlot[]
  /** 已确认订单占用的时段也计入冲突提示（暂停接单不影响展示） */
  readonly?: boolean
}>()

const emit = defineEmits<{ (event: 'changed', slot: StudioSlot): void }>()

const today = beijingDateKey(Date.now())
const form = reactive<SlotInput>({ date: today, start: '', end: '', timeZone: 'Asia/Shanghai', place: '', note: '' })
const busy = ref(false)
const cancelling = ref('')
const error = ref('')
const notice = ref('')
let attempt: { fingerprint: string; key: string } | undefined
let controller = new AbortController()

const statusText: Record<StudioSlot['status'], string> = {
  active: '已发布', expired: '已过期', cancelled: '已取消'
}
const month = computed(() => form.date.slice(0, 7))
const mondayFirst = ['一', '二', '三', '四', '五', '六', '日']
const days = computed(() => {
  const start = new Date(month.value + '-01T00:00:00Z')
  const offset = (start.getUTCDay() + 6) % 7
  const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate()
  return Array.from({ length: Math.ceil((offset + last) / 7) * 7 }, (_, i) => {
    const date = new Date(start.getTime() + (i - offset) * 86400000)
    return date.toISOString().slice(0, 10)
  })
})
function selectDay(day: string) {
  if (busy.value) return
  form.date = day
  error.value = notice.value = ''
}
function changeMonth(step: number) {
  const first = new Date(month.value + '-01T00:00:00Z')
  first.setUTCMonth(first.getUTCMonth() + step)
  selectDay(first.toISOString().slice(0, 10))
}
const shoots = computed(() => confirmedOrders(props.orders ?? []).map(order => {
  const range = orderRange(order)
  return { order, date: range ? beijingDateKey(range.startMs) : order.date,
    time: range ? formatBeijingTime(range.startMs) : order.time || '待定' }
}))
const selectedShoots = computed(() => shoots.value.filter(item => item.date === form.date))
const slotDay = (slot: StudioSlot) => beijingDateKey(Date.parse(slot.startsAt))
const ordered = computed(() => props.slots.filter(s => slotDay(s) === form.date)
  .sort((a, b) => a.startsAt.localeCompare(b.startsAt)))
const marks = computed(() => {
  const result = new Map<string, { available: number; booked: number }>()
  function mark(day: string, key: 'available' | 'booked') {
    const counts = result.get(day) ?? { available: 0, booked: 0 }
    counts[key]++
    result.set(day, counts)
  }
  for (const slot of activeSlots.value) mark(slotDay(slot), 'available')
  for (const item of shoots.value) if (item.date) mark(item.date, 'booked')
  return result
})
const activeSlots = computed(() => props.slots.filter((s) => s.status === 'active'))

function message(e: unknown, fallback: string) {
  return e instanceof StudioApiError ? e.message : fallback
}

function handleUnauthorized(e: unknown) {
  if (e instanceof StudioApiError && (e.status === 401 || e.code === 'SESSION_CHANGED')) {
    error.value = '登录已失效，请重新登录后再试。'
    return true
  }
  return false
}

async function submit() {
  if (busy.value || props.readonly) return
  error.value = ''
  notice.value = ''
  const check = validateSlotInput(form)
  if (!check.ok || !check.range) { error.value = check.error || '请检查档期时间。'; return }
  const conflict = findConflict(check.range, activeSlots.value, props.orders ?? [])
  if (conflict) {
    error.value = conflict.kind === 'order'
      ? `与已确认订单「${conflict.item.title || conflict.item.counterparty.displayName}」时间重叠，请换一个时段。`
      : `与已发布档期「${formatSlot(conflict.item)}」时间重叠，请换一个时段。`
    return
  }
  const input = { ...form }
  const fingerprint = JSON.stringify(input)
  if (attempt?.fingerprint !== fingerprint) attempt = { fingerprint, key: makeRequestKey() }
  const { signal } = controller
  busy.value = true
  try {
    const saved = await createStudioSlot(input, attempt.key, signal)
    if (signal.aborted) return
    attempt = undefined
    emit('changed', saved)
    notice.value = saved.status === 'active' ? '档期已发布（北京时间）。' : '已取得先前提交的档期状态。'
    Object.assign(form, { start: '', end: '', place: '', note: '' })
  } catch (e) {
    if (signal.aborted || handleUnauthorized(e)) return
    error.value = message(e, '档期发布失败，表单已保留，请重试。')
    const conflictInfo = e instanceof StudioApiError
      ? (e.details as { conflict?: StudioSlot } | undefined)?.conflict : undefined
    if (conflictInfo) error.value += ' · ' + formatSlot(conflictInfo) + '（北京时间）'
  } finally {
    if (!signal.aborted) busy.value = false
  }
}

async function cancel(id: string) {
  if (cancelling.value || props.readonly) return
  const { signal } = controller
  cancelling.value = id
  error.value = ''
  notice.value = ''
  try {
    const saved = await cancelStudioSlot(id, signal)
    if (signal.aborted) return
    emit('changed', saved)
    notice.value = '档期已取消。'
  } catch (e) {
    if (!signal.aborted && !handleUnauthorized(e)) error.value = message(e, '取消失败，请重试。')
  } finally {
    if (!signal.aborted) cancelling.value = ''
  }
}

function resetForAccount() {
  form.date = today
  controller.abort()
  controller = new AbortController()
  attempt = undefined
  busy.value = false
  cancelling.value = ''
  error.value = ''
  notice.value = ''
  Object.assign(form, { start: '', end: '', place: '', note: '' })
}

watch(() => session.orderAccountId, resetForAccount)
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <section class="avail" aria-label="可约档期管理">
    <div class="calendar">
      <header>
        <strong>{{ month.slice(0, 4) }} 年 {{ Number(month.slice(5)) }} 月</strong>
        <button type="button" @click="changeMonth(-1)" aria-label="上个月"><ChevronLeft :size="17" /></button>
        <button type="button" @click="selectDay(today)">今天</button>
        <button type="button" @click="changeMonth(1)" aria-label="下个月"><ChevronRight :size="17" /></button>
      </header>
      <div class="month">
        <span v-for="d in mondayFirst" :key="d">{{ d }}</span>
        <button v-for="day in days" :key="day" type="button" :disabled="busy"
          :aria-label="day" :aria-pressed="day === form.date" :aria-current="day === today ? 'date' : undefined"
          :class="{ adjacent: !day.startsWith(month), today: day === today }" @click="selectDay(day)">
          {{ Number(day.slice(8)) }}
          <small><i v-if="marks.get(day)?.available" class="available" /><i v-if="marks.get(day)?.booked" class="booked" /></small>
        </button>
      </div>
      <footer><i class="available" />可约档期<i class="booked" />已确认拍摄<span>北京时间 UTC+8</span></footer>
    </div>

    <div class="day-panel">
      <h2>{{ Number(form.date.slice(5,7)) }} 月 {{ Number(form.date.slice(8)) }} 日
        <small>{{ selectedShoots.length }} 场拍摄 · {{ marks.get(form.date)?.available ?? 0 }} 个可约时段</small>
      </h2>
      <RouterLink v-for="item in selectedShoots" :key="item.order.id" class="shoot" :to="officeLocation({ order: item.order.id })">
        <strong>{{ item.time }} · {{ item.order.title || item.order.counterparty.displayName }}</strong>
        <span>{{ item.order.location || '地点待定' }} · 进入修图台 →</span>
      </RouterLink>
      <form v-if="form.date >= today" class="avail-form" @submit.prevent="submit">
      <label><span>开始</span><input v-model="form.start" type="time" required :disabled="busy" /></label>
      <label><span>结束</span><input v-model="form.end" type="time" required :disabled="busy" /></label>
      <label class="wide"><span>地点（选填）</span><input v-model="form.place" maxlength="120" :disabled="busy" placeholder="例如：西安永宁门" /></label>
      <label class="wide"><span>私有备注（选填）</span><input v-model="form.note" maxlength="300" :disabled="busy" /></label>
      <button class="btn primary" type="submit" :disabled="busy || readonly">
        <CalendarPlus :size="15" />{{ busy ? '发布中…' : '发布档期' }}
      </button>
    </form>
    <p v-else class="hint">过去的日期仅可查看。</p>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="notice" class="ok" role="status">{{ notice }}</p>

    <ul v-if="ordered.length" class="slot-list">
      <li v-for="slot in ordered" :key="slot.id" class="slot">
        <div>
          <strong>{{ formatSlot(slot) }}</strong>
          <p>{{ [slot.place, statusText[slot.status], slot.note].filter(Boolean).join(' · ') }}</p>
        </div>
        <button v-if="slot.status === 'active' && !readonly" class="btn ghost" type="button"
          :disabled="!!cancelling" @click="cancel(slot.id)">
          <X :size="14" />{{ cancelling === slot.id ? '取消中…' : '取消档期' }}
        </button>
      </li>
    </ul>
    </div>
  </section>
</template>

<style scoped>
.avail { display:grid; grid-template-columns:minmax(0,1.65fr) minmax(330px,1fr); border:1px solid var(--office-line); background:#101923; border-radius:16px; overflow:hidden }
.calendar,.day-panel { min-width:0; padding:clamp(16px,2.2vw,30px) }
header,footer,.btn,h2 { display:flex; align-items:center; gap:8px }
header strong { font-size:21px; font-weight:550; margin-right:auto }
button,input { color:inherit; font:inherit; border:1px solid #314050; background:#162330; padding:8px 12px; border-radius:8px; min-width:0 }
button { cursor:pointer }
button:hover { background:#243647 }
button:disabled { opacity:.5; cursor:wait }
header button { height:34px; display:grid; place-items:center; padding:0 10px; font-size:13px }
.month { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:4px; margin:18px 0 }
.month span { text-align:center; font-size:12px; padding:10px 0; color:#91a4b7 }
.month button { position:relative; border-color:transparent; background:transparent; padding:0; height:clamp(56px,5vw,78px); font:16px ui-monospace,monospace }
.month button.adjacent { color:#617080 }
.month button.today { border-color:#567c83 }
.month button:hover { background:#20313e }
.month button[aria-pressed=true] { background:#72e4df; color:#082626; font-weight:700 }
.month small { position:absolute; display:flex; gap:4px; bottom:13%; left:50%; transform:translateX(-50%) }
i { display:inline-block; width:7px; height:7px; border-radius:50%; background:#72e4df }
i.booked { background:#f8a879 }
[aria-pressed=true] .available { background:#176661 }
[aria-pressed=true] .booked { background:#ac4811 }
footer, .hint,h2 small,.shoot span,.slot p,.avail-form span { color:#9cafc1; font:12px/1.6 system-ui,sans-serif }
footer { border-top:1px solid var(--office-line); padding-top:16px; flex-wrap:wrap }
footer .booked { margin-left:12px }
footer span { margin-left:auto }
.day-panel { background:#141f2b; border-left:1px solid var(--office-line); display:grid; align-content:start; gap:18px }
h2 { margin:0; font-size:20px; font-weight:550; justify-content:space-between; flex-wrap:wrap }
.shoot,.slot { display:grid; gap:4px; padding:8px 12px; border-left:3px solid #f8a879; background:#101923; text-decoration:none; color:#fff }
.slot { border-color:#72e4df }
.slot-list { list-style:none; display:grid; gap:10px; padding:0; margin:0 }
.slot p { overflow-wrap:anywhere; margin:0 }
.avail-form { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px }
.avail-form label { display:grid; gap:6px; min-width:0 }
.avail-form input { min-height:42px; width:100%; box-sizing:border-box; background:#0d1620 }
.wide,.primary { grid-column:1/-1 }
.primary { background:#72e4df; color:#092323; justify-content:center; min-height:44px; font-weight:600; margin-top:6px }
.primary:hover { background:#99f1ec }
.ghost { justify-self:start; color:#ffbf9c; padding:5px 0; border:0; background:none; font-size:12px }
.err,.ok { font-size:13px; margin:0; color:#ffb894 }
.ok { color:#72e4df }
@media(max-width:850px){
 .avail { grid-template-columns:minmax(0,1fr) }
 .day-panel { border:0; border-top:1px solid var(--office-line) }
 .month button { height:46px; font-size:14px }
 header strong { font-size:17px }
 .month { gap:2px; margin:10px 0 }
 footer { gap:5px; font-size:11px }
}
</style>
