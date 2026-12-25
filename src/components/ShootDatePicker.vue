<script setup lang="ts">
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { beijingDateKey } from '../features/schedule/schedule'

const props = defineProps<{ label: string; placeholder: string; disabled?: boolean }>()
const value = defineModel<string>({ required: true })
const id = useId()
const today = ref(beijingDateKey(Date.now()))
const month = ref(new Date(`${today.value.slice(0, 7)}-01T00:00:00Z`))
const monthFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long' })
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const calendarOpen = ref(false)
const panel = ref<HTMLElement>()
const dateTrigger = ref<HTMLButtonElement>()
const dateMissing = ref(false)
const calendar = computed(() => {
  const year = month.value.getUTCFullYear()
  const index = month.value.getUTCMonth()
  const offset = (month.value.getUTCDay() + 6) % 7
  const length = new Date(Date.UTC(year, index + 1, 0)).getUTCDate()
  const dates = Array.from({ length }, (_, day) => {
    const date = new Date(Date.UTC(year, index, day + 1))
    return { value: date.toISOString().slice(0, 10), label: dateFormat.format(date), day: day + 1 }
  })
  return { offset, dates }
})

// 月份只用于浏览，点选具体日期才写回表单。
function showMonth(day: string) {
  month.value = new Date(`${day.slice(0, 7)}-01T00:00:00Z`)
}

function changeMonth(step: number) {
  month.value = new Date(Date.UTC(month.value.getUTCFullYear(), month.value.getUTCMonth() + step, 1))
}

const activeDay = computed(() => {
  const first = month.value.toISOString().slice(0, 10)
  return value.value >= today.value && value.value.slice(0, 7) === first.slice(0, 7)
    ? value.value : first < today.value ? today.value : first
})

function onOutside(event: Event) {
  if (!panel.value?.contains(event.target as Node)) calendarOpen.value = false
}

function cleanup() {
  document.removeEventListener('pointerdown', onOutside)
  document.removeEventListener('focusin', onOutside)
}

watch(calendarOpen, async open => {
  if (!open) return cleanup()
  document.addEventListener('pointerdown', onOutside)
  document.addEventListener('focusin', onOutside)
  await nextTick()
  panel.value?.querySelector('.date-calendar')?.scrollIntoView({ block: 'nearest' })
})
onBeforeUnmount(cleanup)

function toggleCalendar() {
  if (!calendarOpen.value) {
    today.value = beijingDateKey(Date.now())
    showMonth(value.value >= today.value ? value.value : today.value)
  }
  calendarOpen.value = !calendarOpen.value
}

function closeCalendar() {
  calendarOpen.value = false
  dateTrigger.value?.focus()
}

function selectDate(day: string) {
  today.value = beijingDateKey(Date.now())
  if (day && day < today.value) return
  value.value = day
  dateMissing.value = false
  closeCalendar()
}

function onKeydown(event: KeyboardEvent) {
  if (!calendarOpen.value) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    closeCalendar()
    return
  }
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
  if (!step) return
  event.preventDefault()
  const from = (event.target as HTMLElement).dataset.day
  const day = from ? new Date(Date.parse(from) + step * 86400000).toISOString().slice(0, 10) : activeDay.value
  if (day < today.value) return
  showMonth(day)
  nextTick(() => panel.value?.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)?.focus())
}

function validate() {
  today.value = beijingDateKey(Date.now())
  dateMissing.value = !value.value || value.value < today.value
  if (dateMissing.value) dateTrigger.value?.focus()
  return !dateMissing.value
}
defineExpose({ validate })
</script>

<template>
  <div ref="panel" class="schedule-date" @keydown="onKeydown">
    <div class="date-label">
      <span :id="id + '-label'">{{ label }}</span>
      <button v-if="value" type="button" :disabled="disabled" @click="selectDate('')">清除日期</button>
    </div>
    <button ref="dateTrigger" class="date-trigger" type="button" :disabled="disabled"
      :aria-expanded="calendarOpen" :aria-controls="id" :aria-labelledby="id + '-label ' + id + '-value'"
      :aria-invalid="dateMissing" :aria-describedby="dateMissing ? id + '-error' : undefined" @click="toggleCalendar">
      <span :id="id + '-value'" :class="{ placeholder: !value }">{{ value ? dateFormat.format(new Date(value + 'T00:00:00Z')) : placeholder }}</span>
      <CalendarDays :size="18" aria-hidden="true" />
    </button>
    <small v-if="dateMissing" :id="id + '-error'" role="alert">{{ value ? '日期已过，请重新选择。' : '请选择' + label.split('（')[0] + '。' }}</small>
    <div v-if="calendarOpen" :id="id" class="date-calendar" role="group" aria-label="拍摄日历">
      <div class="calendar-head">
        <strong aria-live="polite">{{ monthFormat.format(month) }}</strong>
        <button type="button" aria-label="上个月" :disabled="disabled || month.toISOString().slice(0, 7) <= today.slice(0, 7)" @click="changeMonth(-1)"><ChevronLeft :size="18" /></button>
        <button type="button" class="today" :disabled="disabled" @click="selectDate(today)">今天</button>
        <button type="button" aria-label="下个月" :disabled="disabled" @click="changeMonth(1)"><ChevronRight :size="18" /></button>
      </div>
      <div class="calendar-grid">
        <span v-for="day in weekdays" :key="day" aria-hidden="true">{{ day }}</span>
        <span v-for="offset in calendar.offset" :key="`offset-${offset}`" aria-hidden="true" />
        <button v-for="date in calendar.dates" :key="date.value" type="button"
          :data-day="date.value" :tabindex="date.value === activeDay ? 0 : -1"
          :aria-label="date.label" :aria-current="date.value === today ? 'date' : undefined"
          :aria-pressed="date.value === value" :disabled="disabled || date.value < today"
          @click="selectDate(date.value)">{{ date.day }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.schedule-date { min-width: 0; color: #edf1f4; font-size: 13px; }
.date-label { display: flex; justify-content: space-between; align-items: center; min-height: 20px; margin-bottom: 6px; }
.date-label button { color: #efab91; padding: 0; font-size: 12px; background: none; border: none; }
.date-trigger, .date-calendar { width: 100%; border: 1px solid #45535d; border-radius: 10px; }
.date-trigger { display: flex; justify-content: space-between; align-items: center; gap: 8px; min-height: 44px; padding: 9px 12px; text-align: left; background: var(--date-surface, #1d2730); color: inherit; font: inherit; }
.date-trigger svg { flex: none; color: #f3a081; }
.date-trigger[aria-expanded='true'], .date-trigger:hover:enabled { border-color: #e9896b; }
.placeholder { color: #a8b6c1; }
.date-calendar { margin-top: 8px; padding: clamp(8px, 1.2vw, 14px); background: #121b23; scroll-margin-block: 12px; }
.calendar-head { display: flex; align-items: center; gap: 5px; padding: 0 0 9px 6px; border-bottom: 1px solid #2e3942; }
.calendar-head strong { margin-right: auto; font-size: 15px; }
.calendar-head button, .calendar-grid button {
  display: grid; place-items: center; min-width: 0; min-height: 36px; padding: 0;
  border: 1px solid transparent; border-radius: 8px; background: transparent;
  color: inherit; font: inherit; font-variant-numeric: tabular-nums;
}
.calendar-head button { width: 36px; border-color: #34434e; }
.calendar-head .today { width: 48px; color: #ffb69a; }
.calendar-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; text-align: center; }
.calendar-grid > span { padding: 9px 0 5px; color: #a6b5c1; font-size: 12px; }
.calendar-grid button[aria-current='date'] { border-color: #e9896b; color: #ffb598; }
.date-calendar button:hover:enabled { background: #2c3842; }
.calendar-grid button[aria-pressed='true'] { background: #f09a79; color: #20120d; font-weight: 700; }
button:disabled { opacity: .38; cursor: default; }
button:focus-visible { outline: 2px solid #ffb598; outline-offset: 1px; }
small { display: block; margin-top: 6px; color: #ffad99; }
</style>
