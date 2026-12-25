<script setup lang="ts">
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, MapPin, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import BaseModal from './BaseModal.vue'

const props = defineProps<{ city: string; options: string[]; districts: string[]; dates: string[] }>()
const emit = defineEmits<{ apply: [districts: string[], dates: string[]] }>()
const open = ref(false)
const calendar = ref(false)
const picked = ref<string[]>([])
const today = ref('')
const month = ref(new Date())
const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const pad = (n: number) => String(n).padStart(2, '0')
const monthKey = computed(() => `${month.value.getFullYear()}-${pad(month.value.getMonth() + 1)}`)
const days = computed(() => {
  const count = new Date(month.value.getFullYear(), month.value.getMonth() + 1, 0).getDate()
  return Array.from({ length: count }, (_, i) => monthKey.value + '-' + pad(i + 1))
})
const shortDate = (iso: string) => Number(iso.slice(5, 7)) + '月' + Number(iso.slice(8)) + '日'

function show(isCalendar: boolean) {
  calendar.value = isCalendar
  today.value = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  picked.value = isCalendar ? props.dates.filter(date => date >= today.value) : [...props.districts]
  const first = isCalendar && picked.value.length ? picked.value[0] : today.value
  month.value = new Date(first.slice(0, 7) + '-01T12:00:00')
  open.value = true
}

function moveMonth(by: number) {
  month.value = new Date(month.value.getFullYear(), month.value.getMonth() + by, 1)
}

function toggle(value: string) {
  picked.value = picked.value.includes(value) ? picked.value.filter(item => item !== value) : [...picked.value, value]
  if (calendar.value) picked.value.sort()
}

function apply() {
  if (calendar.value) emit('apply', props.districts, picked.value)
  else emit('apply', picked.value, props.dates)
  open.value = false
}
</script>

<template>
  <button v-if="options.length" class="filter-trigger" type="button" aria-haspopup="dialog" :class="{ chosen: districts.length }" @click="show(false)">
    <MapPin :size="14" />{{ districts.length > 1 ? `已选 ${districts.length} 个区` : districts[0] || '全部区' }}<ChevronDown :size="14" />
  </button>
  <button class="filter-trigger" type="button" aria-haspopup="dialog" :class="{ chosen: dates.length }" @click="show(true)">
    <CalendarDays :size="14" />{{ dates.length > 1 ? `已选 ${dates.length} 天` : dates.length ? shortDate(dates[0]) : '全部日期' }}<ChevronDown :size="14" />
  </button>
  <BaseModal :open="open" labelled-by="author-filter-title" size="sm" @close="open = false">
    <section class="picker">
      <div class="picker-head">
        <h2 id="author-filter-title">{{ calendar ? '选择档期' : city + ' · 常驻区' }}</h2>
        <button type="button" aria-label="关闭" @click="open = false"><X :size="19" /></button>
      </div>
      <p>{{ calendar ? '可跨月多选，任一天有空即可匹配' : '可多选，匹配常驻任一区域的摄影师' }}</p>
      <template v-if="calendar">
        <div class="month-nav">
          <button type="button" aria-label="上个月" :disabled="monthKey <= today.slice(0, 7)" @click="moveMonth(-1)"><ChevronLeft :size="18" /></button>
          <strong aria-live="polite">{{ month.getFullYear() }} 年 {{ month.getMonth() + 1 }} 月</strong>
          <button type="button" aria-label="下个月" @click="moveMonth(1)"><ChevronRight :size="18" /></button>
        </div>
        <div class="month-grid">
          <span v-for="day in weekdays" :key="day">{{ day }}</span>
          <button v-for="(date, i) in days" :key="date" type="button"
            :style="i === 0 ? { gridColumnStart: month.getDay() || 7 } : undefined"
            :aria-label="date" :aria-pressed="picked.includes(date)" :aria-current="date === today ? 'date' : undefined"
            :disabled="date < today || (picked.length >= 100 && !picked.includes(date))" @click="toggle(date)">{{ i + 1 }}</button>
        </div>
        <div v-if="picked.length" class="date-tags">
          <button v-for="date in picked" :key="date" type="button" :aria-label="'移除 ' + date" @click="toggle(date)">
            {{ date.slice(0, 4) === today.slice(0, 4) ? '' : date.slice(0, 4) + '年' }}{{ shortDate(date) }} <X :size="12" />
          </button>
        </div>
        <p v-if="picked.length >= 100" role="status">最多可选 100 天</p>
      </template>
      <div v-else class="district-grid">
        <button v-for="item in options" :key="item" type="button" :aria-pressed="picked.includes(item)" @click="toggle(item)">
          {{ item }}<Check v-if="picked.includes(item)" :size="14" />
        </button>
      </div>
      <div class="picker-foot">
        <button type="button" :disabled="!picked.length" @click="picked = []">清空</button>
        <button type="button" class="apply" @click="apply">确定{{ picked.length ? `（${picked.length}）` : '' }}</button>
      </div>
    </section>
  </BaseModal>
</template>

<style scoped>
.filter-trigger, .picker button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  background: transparent; color: inherit; min-width: 0; padding: 0; border-radius: 10px;
  font-size: 13px; line-height: 1.3; white-space: nowrap;
}
.filter-trigger {
  padding: 0 12px; color: #edf2f5; background: #0d171fee; min-height: 39px;
  border: 1px solid #ffffff38; border-radius: 999px;
}
.filter-trigger:hover, .filter-trigger.chosen { border-color: #f2a487; color: #ffb89d; }
.picker { color: #edf2f5; font-variant-numeric: tabular-nums; }
.picker-head, .picker-foot, .month-nav { display: flex; align-items: center; justify-content: space-between; }
.picker h2 { font-size: 20px; margin: 0; font-weight: 600; }
.picker p { margin: 4px 0 0; font-size: 13px; color: #b3c0ca; }
.picker button { min-height: 36px; }
.picker-head button, .month-nav button { width: 36px; }
.picker button:disabled { color: #67727c; cursor: default; }
.month-nav { margin: 18px 0 6px; }
.month-nav strong { font-size: 16px; font-weight: 500; }
.month-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; text-align: center; }
.month-grid span { font-size: 12px; line-height: 30px; color: #9caebd; }
.month-grid button { font-size: 14px; min-height: 39px; }
.month-grid [aria-current] { box-shadow: inset 0 0 0 1px #e99878; }
.district-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(103px, 1fr)); gap: 8px; margin-top: 22px; }
.district-grid button { border: 1px solid #ffffff24; min-height: 43px; background: #ffffff05; }
.picker button:enabled:hover { background: #ffffff14; }
.picker button[aria-pressed=true], .picker .apply { background: #f0a080; border-color: #f0a080; color: #181c21; font-weight: 600; }
.picker button[aria-pressed=true]:hover, .picker .apply:hover { background: #ffb596; }
.date-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; max-height: 100px; overflow: auto; }
.date-tags button { color: #ffc4aa; background: #ed956b1c; min-height: 29px; padding: 0 9px; font-size: 12px; }
.picker-foot { margin-top: 20px; border-top: 1px solid #ffffff20; padding-top: 16px; }
.picker-foot button { padding: 0 10px; }
.picker-foot .apply { min-width: 112px; min-height: 40px; border-radius: 99px; }
@media (prefers-reduced-motion: no-preference) {
  .picker button, .filter-trigger { transition: background-color .15s ease-out, color .15s ease-out, border-color .15s ease-out; }
}
</style>
