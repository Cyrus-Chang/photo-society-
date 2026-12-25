<script setup lang="ts">
/**
 * 接拍页单行筛选条（2026-12-16）
 * 只筛单子本身的客观条件：类型 / 题材 / 城市 / 拍摄日期 / 时段 / 预算·报酬 / 排序。
 * 所有筛选项都在同一行；窄屏时整行横向滚动，不折行。点选立即生效。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowDownWideNarrow, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Layers, MapPin, Tag, Wallet } from 'lucide-vue-next'
import {
  todayInShanghai, KIND_LABELS,
  BUDGET_OPTIONS, DATE_OPTIONS, SLOT_OPTIONS, SORT_OPTIONS,
  type KindFilter, type MarketFilterState
} from '../utils/marketFilters'
import { POST_CATEGORIES } from '../utils/matchOptions'

const props = defineProps<{
  modelValue: MarketFilterState
  kindCounts: { all: number; requirement: number; assistant: number }
  cities: string[]
  /** 当前城市；『全部城市』表示不限 */
  city: string
}>()
const emit = defineEmits<{
  'update:modelValue': [value: MarketFilterState]
  'update:city': [value: string]
}>()

function patch(part: Partial<MarketFilterState>) {
  emit('update:modelValue', { ...props.modelValue, ...part })
}

type Option = { label: string; value: string; count?: number }
const fields = computed(() => {
  const state = props.modelValue
  const kinds = (Object.keys(KIND_LABELS) as KindFilter[]).map(value => ({
    value, label: value === 'all' ? '全部' : KIND_LABELS[value], count: props.kindCounts[value]
  }))
  const choices = (items: readonly string[], label = '不限') =>
    [{ value: '', label }, ...items.map(value => ({ value, label: value }))]

  function field<T extends string>(key: string, caption: string, title: string, icon: typeof Tag,
    value: T, options: (Option & { value: T })[], select: (v: T) => void) {
    const selected = options.find(item => item.value === value)
    return {
      key, caption, title, icon, value, active: value !== options[0].value,
      label: key === 'date' && value === 'custom' ? state.customDate.replace(/-/g, '/') : selected?.label || value,
      count: selected?.count,
      options: options.map(item => ({ ...item, choose: () => select(item.value) }))
    }
  }

  return [
    field('kind', '类型', '帖子类型', Layers, state.kind, kinds, kind => patch({ kind })),
    field('category', '题材', '拍摄题材', Tag, state.category, choices(POST_CATEGORIES), category => patch({ category })),
    field('city', '城市', '拍摄城市', MapPin, props.city === '全部城市' ? '' : props.city,
      choices(props.cities, '全部城市'), city => emit('update:city', city || '全部城市')),
    field('date', '日期', '拍摄日期', CalendarDays, state.date, DATE_OPTIONS.filter(item => item.value !== 'custom'), date => patch({ date })),
    field('slot', '时段', '拍摄时段', Clock, state.slot, SLOT_OPTIONS, slot => patch({ slot })),
    field('budget', '预算', '预算或报酬', Wallet, state.budget, BUDGET_OPTIONS, budget => patch({ budget })),
    field('sort', '排序', '排序方式', ArrowDownWideNarrow, state.sort, SORT_OPTIONS, sort => patch({ sort }))
  ]
})

const openKey = ref('')
const current = computed(() => fields.value.find(field => field.key === openKey.value))
const panel = ref<HTMLElement>()
let trigger: HTMLButtonElement
const today = ref(todayInShanghai())
const month = ref(new Date())
const monthKey = computed(() => month.value.toISOString().slice(0, 7))
const dayCount = computed(() => new Date(Date.UTC(month.value.getUTCFullYear(), month.value.getUTCMonth() + 1, 0)).getUTCDate())
const isoDay = (day: number) => monthKey.value + '-' + String(day).padStart(2, '0')

function moveMonth(delta: number) {
  month.value = new Date(Date.UTC(month.value.getUTCFullYear(), month.value.getUTCMonth() + delta, 1))
}

function close(restore = true) {
  openKey.value = ''
  if (restore) trigger.focus({ preventScroll: true })
}

function position() {
  const el = panel.value
  if (!el) return
  const box = trigger.getBoundingClientRect()
  const width = document.documentElement.clientWidth
  const height = window.innerHeight
  const row = trigger.parentElement!.getBoundingClientRect()
  if (box.bottom < 0 || box.top > height || box.right < Math.max(0, row.left) || box.left > Math.min(width, row.right)) {
    close(false)
    return
  }
  const below = height - box.bottom - 20
  const above = box.top - 20
  const flip = below < el.scrollHeight && above > below
  el.style.maxHeight = Math.max(flip ? above : below, 120) + 'px'
  const left = width < 480 ? (width - el.offsetWidth) / 2 : box.left
  el.style.left = Math.max(12, Math.min(left, width - el.offsetWidth - 12)) + 'px'
  el.style.top = (flip ? box.top - el.offsetHeight - 8 : box.bottom + 8) + 'px'
}

async function toggle(key: string, event: Event) {
  if (openKey.value === key) return close()
  trigger = event.currentTarget as HTMLButtonElement
  today.value = todayInShanghai()
  const selected = props.modelValue.date === 'custom' ? props.modelValue.customDate : ''
  month.value = new Date((selected >= today.value ? selected : today.value).slice(0, 7) + '-01T00:00:00Z')
  openKey.value = key
  await nextTick()
  position()
  const el = panel.value
  if (!el) return
  const target = el.querySelector<HTMLElement>('[aria-pressed=true]') || el.querySelector('button')
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'nearest' })
}

function outside(event: Event) {
  const node = event.target as Node
  if (!panel.value?.contains(node) && !trigger.contains(node)) close(false)
}

watch(openKey, (key, _, cleanup) => {
  if (!key) return
  document.addEventListener('pointerdown', outside)
  document.addEventListener('focusin', outside)
  window.addEventListener('resize', position)
  window.addEventListener('scroll', position, true)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside)
    document.removeEventListener('focusin', outside)
    window.removeEventListener('resize', position)
    window.removeEventListener('scroll', position, true)
  })
})
watch(month, position, { flush: 'post' })

function navigate(event: KeyboardEvent) {
  const buttons = Array.from(panel.value!.querySelectorAll('button:enabled')) as HTMLButtonElement[]
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  const columns = buttons[index]?.closest('.days') ? 7 : buttons[index]?.closest('.tiles') ? 3 : 1
  const steps: Record<string, number> = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: 1, ArrowLeft: -1 }
  if (event.key === 'Tab') return close()
  if (!(event.key in steps)) return
  event.preventDefault()
  buttons[index + steps[event.key]]?.focus()
}
</script>

<template>
  <div class="ps-filter-row" role="group" aria-label="接拍筛选条件">
    <button v-for="field in fields" :key="field.key" type="button" class="filter"
      :class="{ active: field.active }" :aria-label="field.title + ' ' + field.label"
      aria-haspopup="dialog" :aria-expanded="openKey === field.key"
      @click="toggle(field.key, $event)" @keydown.down.prevent="toggle(field.key, $event)">
      <span>{{ field.caption }}</span><b>{{ field.label }}</b>
      <small v-if="field.count != null">{{ field.count }}</small>
      <ChevronDown :size="14" />
    </button>
  </div>

  <Teleport to="body">
    <section v-if="current" :key="current.key" ref="panel" class="filter-panel" :class="current.key"
      role="dialog" :aria-label="current.title" @keydown.esc.stop="close()" @keydown="navigate">
      <header><component :is="current.icon" :size="16" />{{ current.title }}</header>
      <div class="options" :class="{ tiles: ['date', 'category', 'city'].includes(current.key) }">
        <button v-for="item in current.options" :key="item.value" type="button"
          :aria-pressed="current.value === item.value" @click="item.choose(); close()">
          {{ item.label }}
          <small v-if="item.count != null">{{ item.count }}</small>
          <Check v-if="current.value === item.value" :size="15" />
        </button>
      </div>
      <template v-if="current.key === 'date'">
        <div class="month">
          <strong aria-live="polite">{{ month.getUTCFullYear() }} 年 {{ month.getUTCMonth() + 1 }} 月</strong>
          <button type="button" aria-label="上个月" :disabled="monthKey <= today.slice(0, 7)" @click="moveMonth(-1)"><ChevronLeft :size="17" /></button>
          <button type="button" aria-label="下个月" @click="moveMonth(1)"><ChevronRight :size="17" /></button>
        </div>
        <div class="days" role="group" aria-label="指定拍摄日期">
          <span v-for="day in '一二三四五六日'" :key="day">{{ day }}</span>
          <button v-for="day in dayCount" :key="isoDay(day)" type="button"
            :style="day === 1 ? { gridColumnStart: month.getUTCDay() || 7 } : undefined"
            :disabled="isoDay(day) < today" :aria-label="isoDay(day)"
            :aria-current="today === isoDay(day) ? 'date' : undefined"
            :aria-pressed="modelValue.date === 'custom' && modelValue.customDate === isoDay(day)"
            @click="patch({ date: 'custom', customDate: isoDay(day) }); close()">{{ day }}</button>
        </div>
      </template>
    </section>
  </Teleport>
</template>

<style scoped>
.ps-filter-row {
  display: flex;
  align-items: center;
  gap: 7px;
  scrollbar-width: none;
  overscroll-behavior-x: contain;
}
.filter, .filter-panel button {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  min-height: 38px;
  font: inherit;
  font-size: 13px;
  line-height: 1.35;
  border: 1px solid transparent;
  color: #e9edf0;
  background: transparent;
  cursor: pointer;
  border-radius: 9px;
}
.filter {
  flex: none;
  white-space: nowrap;
  padding: 0 9px 0 12px;
  border-color: #ffffff26;
  background: #e5f1ff09;
  border-radius: 99px;
}
.filter span { font-size: 11px; color: #a4abb3; }
.filter b { font-weight: 500; max-width: 10em; overflow: hidden; text-overflow: ellipsis; }
.filter svg { color: #9da6ae; }
.filter[aria-expanded=true] svg { transform: rotate(180deg); }
.filter:hover, .filter-panel button:enabled:hover { background: #ffffff10; border-color: #ffffff2b; }
.filter.active, .filter[aria-expanded=true], .filter-panel button[aria-pressed=true] {
  border-color: #ee967975;
  color: #ffb69a;
  background: #ee926d1c;
}
.filter:is(.active, [aria-expanded=true]) :is(span, svg) { color: inherit; }
.filter small, .options small {
  padding: 1px 5px;
  font-size: 11px;
  color: inherit;
  background: #ffffff12;
  border-radius: 20px;
}
.filter:focus-visible, .filter-panel button:focus-visible { outline: 2px solid #ffbf9e; outline-offset: -2px; }

.filter-panel {
  position: fixed;
  z-index: 1000;
  box-sizing: border-box;
  width: 206px;
  max-width: calc(100vw - 24px);
  padding: 8px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #ffffff38 transparent;
  color: #edf1f4;
  font-variant-numeric: tabular-nums;
  background: linear-gradient(145deg, #22262c, #15181d 75%);
  border: 1px solid #ffffff24;
  border-radius: 17px;
  box-shadow: 0 16px 44px #0008, 0 3px 9px #0003;
}
.filter-panel header, .month {
  display: flex;
  align-items: center;
  gap: 8px;
}
.filter-panel header {
  padding: 7px 9px 12px;
  border-bottom: 1px solid #ffffff17;
  margin-bottom: 7px;
  font-size: 13px;
  font-weight: 600;
}
.filter-panel header svg { color: #f4a688; }
.options { display: grid; gap: 3px; }
.options svg { margin-left: auto; }
.filter-panel:is(.city, .category, .date) { width: 342px; padding: 14px; }
.filter-panel:is(.city, .category, .date) header { padding: 2px 2px 12px; border: 0; margin: 0; }
.tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.tiles button { background: #ffffff08; justify-content: center; padding: 4px; overflow-wrap: anywhere; }
.tiles svg { display: none; }
:is(.city, .category) .tiles button:first-child { grid-column: 1 / -1; }
.month { margin-top: 14px; padding-top: 10px; border-top: 1px solid #ffffff1a; }
.month strong { margin-right: auto; padding-left: 5px; font-size: 15px; font-weight: 550; }
.month button { min-height: 32px; padding: 0 7px; background: #ffffff08; }
.days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 3px; text-align: center; }
.days span { font-size: 12px; line-height: 34px; color: #a4abb3; }
.days span:nth-child(n+6) { color: #edab91; }
.days button { justify-content: center; padding: 0; font-size: 14px; }
.filter-panel button:disabled { color: #646b75; cursor: default; }
.days button[aria-current] { border-color: #f4a68890; color: #ffb599; }
.days button[aria-pressed=true] { background: #f5a486; color: #221b19; font-weight: 600; }
.filter-panel button[aria-pressed=true]:hover { background: #fbb397; color: #211915; }
@media (prefers-reduced-motion: no-preference) {
  .filter, .filter svg, .filter-panel button { transition: background-color .16s, border-color .16s, transform .16s; }
  .filter-panel { animation: reveal .15s ease-out; }
  @keyframes reveal { from { opacity: 0; transform: translateY(-4px); } }
}
</style>

