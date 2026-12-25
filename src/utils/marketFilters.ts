/**
 * 接拍页（/market）筛选与排序（2026-12-16）
 *
 * 只处理「单子本身」的客观条件：帖子类型、题材、城市、拍摄日期、时段、预算/报酬、排序。
 * 不含任何性格匹配（MBTI / 星座 / 五行只在后端给客户推荐摄影师时用，前端不展示）。
 * 纯函数模块，不依赖 Vue，便于用 Node 直接测试。
 */
import type { MarketPost } from '../types'

export type KindFilter = 'all' | 'requirement' | 'assistant'
export type DateFilter = '' | 'today' | 'tomorrow' | '3d' | '7d' | 'weekend' | 'custom'
export type SlotFilter = '' | 'morning' | 'afternoon' | 'evening'
export type BudgetFilterKey = '' | 'under500' | '500-1000' | '1000-2000' | 'over2000' | 'negotiable'
export type SortKey = 'latest' | 'soonest' | 'budgetDesc'

export interface MarketFilterState {
  kind: KindFilter
  category: string
  date: DateFilter
  customDate: string
  slot: SlotFilter
  budget: BudgetFilterKey
  sort: SortKey
}

export const defaultMarketFilters: MarketFilterState = {
  kind: 'all',
  category: '',
  date: '',
  customDate: '',
  slot: '',
  budget: '',
  sort: 'latest'
}

export const KIND_LABELS: Record<KindFilter, string> = {
  all: '全部类型',
  requirement: '拍摄需求',
  assistant: '找摄影助理'
}

export const DATE_OPTIONS: { value: DateFilter; label: string }[] = [
  { value: '', label: '不限' },
  { value: 'today', label: '今天' },
  { value: 'tomorrow', label: '明天' },
  { value: '3d', label: '3 天内' },
  { value: '7d', label: '7 天内' },
  { value: 'weekend', label: '本周末' },
  { value: 'custom', label: '指定日期' }
]

export const SLOT_OPTIONS: { value: SlotFilter; label: string }[] = [
  { value: '', label: '不限' },
  { value: 'morning', label: '上午 06–12' },
  { value: 'afternoon', label: '下午 12–18' },
  { value: 'evening', label: '晚上 18–24' }
]

export const BUDGET_OPTIONS: { value: BudgetFilterKey; label: string }[] = [
  { value: '', label: '不限' },
  { value: 'under500', label: '500 以下' },
  { value: '500-1000', label: '500–1000' },
  { value: '1000-2000', label: '1000–2000' },
  { value: 'over2000', label: '2000 以上' },
  { value: 'negotiable', label: '未标价·面议' }
]

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'latest', label: '最新发布' },
  { value: 'soonest', label: '开拍时间最近' },
  { value: 'budgetDesc', label: '报酬从高到低' }
]

export const DATE_LABELS: Record<Exclude<DateFilter, ''>, string> = {
  today: '今天',
  tomorrow: '明天',
  '3d': '3 天内',
  '7d': '7 天内',
  weekend: '本周末',
  custom: '指定日期'
}

export const SLOT_LABELS: Record<Exclude<SlotFilter, ''>, string> = {
  morning: '上午 06–12',
  afternoon: '下午 12–18',
  evening: '晚上 18–24'
}

export const BUDGET_LABELS: Record<Exclude<BudgetFilterKey, ''>, string> = {
  under500: '500 以下',
  '500-1000': '500–1000',
  '1000-2000': '1000–2000',
  over2000: '2000 以上',
  negotiable: '未标价·面议'
}

const SHANGHAI = 'Asia/Shanghai'
const DAY_FORMAT = new Intl.DateTimeFormat('sv-SE', { timeZone: SHANGHAI })
const HOUR_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: SHANGHAI, hour: '2-digit', hourCycle: 'h23' })

/** 任意时间 → 北京时间日期（YYYY-MM-DD）。 */
export function shanghaiDay(value: string | number | Date | undefined): string {
  if (value === undefined || value === '' || value === null) return ''
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return DAY_FORMAT.format(date)
}

/** 今天的北京时间日期；测试可以传入固定 now。 */
export function todayInShanghai(now: Date = new Date()): string {
  return DAY_FORMAT.format(now)
}

/** 在 YYYY-MM-DD 上增减天数（按正午计算，避开夏令时/时区边界）。 */
export function addDays(iso: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  const date = new Date(`${iso}T12:00:00+08:00`)
  if (!Number.isFinite(date.getTime())) return iso
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** 最近的周末（周六、周日）；今天是周日时返回「昨天、今天」。 */
export function upcomingWeekend(today: string): [string, string] {
  const dayOfWeek = new Date(`${today}T12:00:00+08:00`).getUTCDay()
  if (dayOfWeek === 0) return [addDays(today, -1), today]
  const delta = (6 - dayOfWeek + 7) % 7
  const saturday = addDays(today, delta)
  return [saturday, addDays(saturday, 1)]
}

export function shortDay(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  return `${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`
}

/**
 * 从价格文本里取「最低报价」：
 * 「¥ 600—900」→ 600；「450 起」→ 450；没有数字（含「面议」）→ null。
 */
export function parseBudgetLow(price?: string): number | null {
  if (typeof price !== 'string' || !price.trim()) return null
  const numbers = price.replace(/[，,\s]/g, '').match(/\d+(?:\.\d+)?/g)
  if (!numbers?.length) return null
  const values = numbers.map(Number).filter(Number.isFinite)
  return values.length ? Math.min(...values) : null
}

/** 按最低报价归入一个预算区间；没有数字或写着面议都归「未标价·面议」。 */
export function budgetBandOf(price?: string): Exclude<BudgetFilterKey, ''> {
  const low = parseBudgetLow(price)
  if (low === null) return 'negotiable'
  if (low < 500) return 'under500'
  if (low < 1000) return '500-1000'
  if (low < 2000) return '1000-2000'
  return 'over2000'
}

export function categoryOf(post: MarketPost): string {
  return post.category || '其他'
}

/** 开拍时间所在的北京时间小时；取不到返回 NaN。 */
export function startHour(post: MarketPost): number {
  if (!post.startAt) return Number.NaN
  const date = new Date(post.startAt)
  if (!Number.isFinite(date.getTime())) return Number.NaN
  return Number(HOUR_FORMAT.format(date))
}

export function matchesDate(post: MarketPost, state: MarketFilterState, today: string): boolean {
  if (!state.date) return true
  if (state.date === 'custom' && !state.customDate) return true
  const day = shanghaiDay(post.startAt)
  if (!day) return false
  switch (state.date) {
    case 'today':
      return day === today
    case 'tomorrow':
      return day === addDays(today, 1)
    case '3d':
      return day >= today && day <= addDays(today, 2)
    case '7d':
      return day >= today && day <= addDays(today, 6)
    case 'weekend': {
      const [saturday, sunday] = upcomingWeekend(today)
      return day === saturday || day === sunday
    }
    case 'custom':
      return day === state.customDate
    default:
      return true
  }
}

export function matchesSlot(post: MarketPost, slot: SlotFilter): boolean {
  if (!slot) return true
  const hour = startHour(post)
  if (!Number.isFinite(hour)) return false
  if (slot === 'morning') return hour >= 6 && hour < 12
  if (slot === 'afternoon') return hour >= 12 && hour < 18
  // 18:00 之后算晚上；00:00–06:00 也归晚上（跨夜收尾）。
  return hour >= 18 || hour < 6
}

export function matchesBudget(post: MarketPost, budget: BudgetFilterKey): boolean {
  if (!budget) return true
  return budgetBandOf(post.budget) === budget
}

export interface MarketFilterContext {
  /** 空串或「全部城市」表示不限城市 */
  city: string
  search: string
  /** 固定「今天」（YYYY-MM-DD），便于测试与跨午夜一致 */
  today?: string
}

export const ALL_CITIES = '全部城市'

function searchHit(post: MarketPost, keyword: string): boolean {
  const value = keyword.trim()
  if (!value) return true
  return [post.title, post.location, post.city, post.description]
    .some((field) => (field || '').toLowerCase().includes(value.toLowerCase()))
}

/** 先不带 kind 过滤，用于算三种类型各自的数量（其它条件照常生效）。 */
export function filterIgnoringKind(posts: MarketPost[], state: MarketFilterState, context: MarketFilterContext): MarketPost[] {
  const city = context.city === ALL_CITIES ? '' : context.city
  const today = context.today || todayInShanghai()
  return posts.filter((post) =>
    (post.kind === 'requirement' || post.kind === 'assistant')
    && (city === '' || post.city === city)
    && (!state.category || categoryOf(post) === state.category)
    && matchesDate(post, state, today)
    && matchesSlot(post, state.slot)
    && matchesBudget(post, state.budget)
    && searchHit(post, context.search))
}

export function applyMarketFilters(posts: MarketPost[], state: MarketFilterState, context: MarketFilterContext): MarketPost[] {
  return filterIgnoringKind(posts, state, context)
    .filter((post) => state.kind === 'all' || post.kind === state.kind)
}

export function filterKindCounts(posts: MarketPost[], state: MarketFilterState, context: MarketFilterContext) {
  const remaining = filterIgnoringKind(posts, state, context)
  const requirement = remaining.filter((post) => post.kind === 'requirement').length
  const assistant = remaining.filter((post) => post.kind === 'assistant').length
  return { all: requirement + assistant, requirement, assistant }
}

function timeValue(value?: string): number | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

export function sortMarketPosts(posts: MarketPost[], sort: SortKey): MarketPost[] {
  const indexed = posts.map((post, index) => ({ post, index }))
  if (sort === 'soonest') {
    indexed.sort((a, b) => {
      const left = timeValue(a.post.startAt)
      const right = timeValue(b.post.startAt)
      if (left === null && right === null) return a.index - b.index
      if (left === null) return 1
      if (right === null) return -1
      return left - right || a.index - b.index
    })
  } else if (sort === 'budgetDesc') {
    indexed.sort((a, b) => {
      const left = parseBudgetLow(a.post.budget)
      const right = parseBudgetLow(b.post.budget)
      if (left === null && right === null) return a.index - b.index
      if (left === null) return 1
      if (right === null) return -1
      return right - left || a.index - b.index
    })
  } else {
    indexed.sort((a, b) => {
      const left = timeValue(a.post.publishedAt) ?? 0
      const right = timeValue(b.post.publishedAt) ?? 0
      return right - left || a.index - b.index
    })
  }
  return indexed.map((item) => item.post)
}

export function hasActiveMarketFilter(state: MarketFilterState, city: string, search: string): boolean {
  return city !== ALL_CITIES
    || Boolean(search.trim())
    || state.kind !== 'all'
    || Boolean(state.category)
    || Boolean(state.date)
    || Boolean(state.slot)
    || Boolean(state.budget)
}

export interface MarketFilterChip {
  key: string
  label: string
  clear: () => MarketFilterState
}

/** 已选条件摘要（不含排序；排序不是筛选）。 */
export function describeMarketFilters(state: MarketFilterState, city: string, search: string, today: string): MarketFilterChip[] {
  const chips: MarketFilterChip[] = []
  const patch = (part: Partial<MarketFilterState>) => ({ ...state, ...part })
  if (state.kind !== 'all') chips.push({ key: 'kind', label: KIND_LABELS[state.kind], clear: () => patch({ kind: 'all' }) })
  if (state.category) chips.push({ key: 'category', label: state.category, clear: () => patch({ category: '' }) })
  if (city && city !== ALL_CITIES) chips.push({ key: 'city', label: city, clear: () => patch({}) })
  if (state.date) {
    const label = state.date === 'custom'
      ? (state.customDate ? shortDay(state.customDate) : DATE_LABELS.custom)
      : (state.date === '3d' || state.date === '7d' || state.date === 'weekend' ? DATE_LABELS[state.date] : `${DATE_LABELS[state.date]}${state.date === 'today' ? ` · ${shortDay(today)}` : ''}`)
    chips.push({ key: 'date', label, clear: () => patch({ date: '', customDate: '' }) })
  }
  if (state.slot) chips.push({ key: 'slot', label: SLOT_LABELS[state.slot], clear: () => patch({ slot: '' }) })
  if (state.budget) chips.push({ key: 'budget', label: BUDGET_LABELS[state.budget], clear: () => patch({ budget: '' }) })
  if (search.trim()) chips.push({ key: 'search', label: `「${search.trim()}」`, clear: () => patch({}) })
  return chips
}
