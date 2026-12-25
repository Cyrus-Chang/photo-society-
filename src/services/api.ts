import { photographers, posts, searchWorks, works, worksSearchCity } from '../data/mock'
import type { BookingOrder, BudgetFilter, BudgetStatus, DiscoverQuery, MarketPost, PublishedQuote, QuoteStatus, WorkCard, WorkReference } from '../types'
import { amountMinor, isPublishedQuote, quoteFitsBudget } from '../utils/discoverBudget'
import { session, sessionAuthEnabled } from '../utils/session'
import type { SlotAvailability } from '../utils/slotAvailability'
import { fetchDetail, isPhotographerDetail, isWorkDetail } from './detail'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
export const apiBase = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '')

export interface GuestMatchWork {
  id: string
  title: string
  imageUrl: string
  reason: string
}

export async function getGuestMatches(input: string | File, signal: AbortSignal): Promise<GuestMatchWork[]> {
  const isText = typeof input === 'string'
  const unavailable = '匹配服务暂时不可用，请稍后重试。'
  const timeout = AbortSignal.timeout(30_000)
  let response: Response
  try {
    response = await fetch(`${apiBase}/ai/guest-match`, {
      method: 'POST',
      headers: { 'Content-Type': isText ? 'application/json' : input.type },
      body: isText ? JSON.stringify({ text: input }) : input,
      cache: 'no-store',
      signal: AbortSignal.any([signal, timeout])
    })
  } catch {
    throw new Error(timeout.aborted ? '这次匹配超时了，请重试。' : unavailable)
  }
  if (response.status === 413) throw new Error(isText ? '这句需求太长了，请精简后再试。' : '参考图太大了，请缩小后重试。')
  if (response.status === 422 || response.status === 415) {
    throw new Error(isText ? '请用 2–160 个字描述想拍的画面。' : '读不出这张参考图，请换一张 JPG、PNG 或 WebP。')
  }
  if (!response.ok) throw new Error(unavailable)
  const result = await response.json().catch(() => null)
  if (!Array.isArray(result?.works)) throw new Error(unavailable)
  return result.works.map(({ id, title, imageUrl, reason }: GuestMatchWork) => ({ id, title, imageUrl, reason }))
}

export class ApiError extends Error {
  constructor(readonly status: number, detail: string, readonly code = '', readonly retryAfter = 0,
    readonly details?: unknown) {
    super(detail || (status === 429 ? '请求过于频繁，请稍后重试。' : status >= 500 ? '服务暂不可用，请重试。' : `API ${status}`))
  }
}

/** 后端的错误 detail 有两种形态：字符串，或 `{code,message}`
 *  （例如 409 REFERENCE_WORK_UNAVAILABLE「这张参考作品已不可用，请重新选择」）。
 *  两种都取出人话，否则界面会把有意义的业务拒绝显示成「API 409」。 */
function errorDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (detail && typeof detail === 'object') {
    const message = (detail as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return ''
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: { ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...init?.headers }
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const retryAfter = response.headers.get('Retry-After') ?? ''
    const seconds = /^\d+$/.test(retryAfter) ? Number(retryAfter) : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000)
    throw new ApiError(response.status, errorDetail(payload?.error) || errorDetail(payload?.detail) || errorDetail(payload),
      payload?.error?.code ?? payload?.code ?? '', Number.isFinite(seconds) ? Math.max(0, seconds) : 0,
      payload?.error?.details ?? payload?.details ?? payload?.fieldErrors ?? payload?.detail)
  }
  const payload = await response.json()
  return (payload?.data ?? payload) as T
}

/* ===== 约拍页作品检索（2026-11-16 修断点）=====
   原来这里调 `/ai/work-search`：8100 上没有这条路由，请求固定 404 → catch 后回落本地 mock，
   界面上看着像「AI 筛选」，其实全是假数据（等于伪造 AI 结果，违反 C2）。
   现在改调真实检索：POST /api/v1/ai/search  body { text, k, weights?, tags?, city }
   · text  —— 用 DiscoverQuery + 类型/风格拼检索描述，预算单独传给后端做候选过滤
   · k     —— 12（约拍页一次展示的候选量）
   · city  —— 从「西安 · 小寨」这种 location 里取城市段
   · tags  —— 检索标签：词表直接取本地作品的 styles/types，不另造一份词表
   返回体 hits[].id 就是本地 mock 作品的 id，用它回填卡片字段；
   matchReason 取 explanation 中的标签和色彩说明。
   请求失败或超时才走本地关键词兜底，并把 degraded + note 透传给页面。 */
export interface WorksQuerySignals {
  /** 指定摄影师常驻城市，空字符串表示不限。默认从 query.location 取城市。 */
  city?: string
  /** 拍摄类型（人像 / 风景 …），只拼进检索文本 */
  type?: string
  /** 风格词，既拼进文本也作为检索标签 */
  styles?: string[]
  budget?: BudgetFilter
  /** 常驻区和固定档期都按共享的摄影师档期表过滤。 */
  district?: string
  day?: string
  districts?: string[]
  dates?: string[]
  /** true = 只出接单摄影师（摄影爱好者如 cyrus 不进结果） */
  bookableOnly?: boolean
  /** 2026-12-16 客户匹配偏好：只发给后端排序，响应不回传匹配分。 */
  matchProfile?: { mbti: string; zodiac: string; wuxing: string; preferIE: string; preferCommStyle: string }
}

export interface WorksResult {
  data: typeof works
  /** 是否有可展示的 AI 检索命中。 */
  aiUsed: boolean
  /** true = 走的是本地关键词回退，页面必须如实标注，不能写「AI 筛选」 */
  degraded: boolean
  mode: 'vector' | 'mock'
  /** 一句人话的来源说明，直接给页面展示 */
  note: string
  indexed?: number
  budgetStatus?: BudgetStatus
}

/** 检索标签词表：取本地作品自己的 styles/types，避免和作者实际填的词漂移 */
const WORK_TAGS = Array.from(new Set(works.flatMap((item) => [...item.styles, ...(item.types || [])]))).filter(Boolean)

/** DiscoverQuery（+ 类型/风格） → 一句中文检索描述 */
export function buildWorksSearchText(query: DiscoverQuery, signals?: WorksQuerySignals) {
  const parts = [
    worksSearchCity(query.location) ? query.location : '',
    query.scene,
    query.shootAt,
    signals?.type || '',
    ...(signals?.styles || [])
  ]
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const part of parts) {
    const value = String(part || '').replace(/\s+/g, ' ').trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    tokens.push(value)
  }
  return tokens.join(' ')
}

function worksSearchTags(text: string, extra?: string[]) {
  const haystack = text.toLowerCase()
  const tags = WORK_TAGS.filter((tag) => haystack.includes(tag.toLowerCase()))
  for (const tag of extra || []) {
    const value = String(tag || '').trim()
    if (value && !tags.includes(value)) tags.push(value)
  }
  return tags.slice(0, 8)
}

export interface AiSearchHit {
  id: string
  work?: WorkCard
  quote?: PublishedQuote
  quoteMatch?: PublishedQuote
  quoteStatus?: QuoteStatus
  /** 2026-11-17：后端按 manifest 反查后挂回来的作者常驻信息（西安 + 区 + 固定档期） */
  photographer?: {
    id: string
    city?: string
    district?: string
    day?: string
    start?: string
    end?: string
    place?: string
    bookable?: boolean
    slotLabel?: string
  }
  score?: number
  vectorSimilarity?: number
  vectorScore?: number
  tagScore?: number
  colorScore?: number
  tagOverlap?: string[]
  tags?: string[]
  colorEvidence?: string[]
  /** 8100 返回的是结构化对象（sources/matchedTags/colorFeatures），不是一句话 */
  explanation?: {
    sources?: string[]
    matchedTags?: string[]
    colorFeatures?: string[]
    queryContext?: Record<string, unknown>
  } | string
}

export interface AiSearchResponse {
  ok?: boolean
  budgetStatus?: BudgetStatus
  filter?: { budget?: { minMinor?: number; maxMinor?: number; currency: string; billingUnit: string; matchRule: string } }
  count?: number
  indexed?: number
  weights?: Record<string, number>
  query?: Record<string, unknown>
  hits?: AiSearchHit[]
  error?: string
}

/** 优先展示命中标签和色彩说明。 */
export function hitMatchReason(hit: AiSearchHit) {
  const explanation = hit.explanation
  if (explanation && typeof explanation === 'object') {
    const tags = (explanation.matchedTags || []).filter(Boolean)
    const colors = (explanation.colorFeatures || []).filter(Boolean)
    if (tags.length && colors.length) return `命中标签：${tags.join('、')} · 色彩接近：${colors.join('、')}`
    if (tags.length) return `命中标签：${tags.join('、')}`
    if (colors.length) return `色彩接近：${colors.join('、')}`
  }
  if (typeof hit.vectorSimilarity === 'number' || typeof hit.score !== 'number' || !Number.isFinite(hit.score)) return ''
  return `综合匹配度 ${Math.round(hit.score * 100)}%`
}

/** hits[].id → 本地作品；本地没有对应图/作品的条目直接跳过，不编一张卡片出来 */
function joinSearchHits(hits: AiSearchHit[], city: string, budget?: BudgetFilter) {
  const byId = new Map(works.map((item) => [item.id, item]))
  const seen = new Set<string>()
  const data: typeof works = []
  for (const hit of hits) {
    const id = typeof hit?.id === 'string' ? hit.id : ''
    if (!id || seen.has(id)) continue
    const work = hit.work?.id === id ? hit.work : byId.get(id)
    if (!work) continue
    if (budget && (hit.photographer?.id !== work.photographerId || /^(?:https?:)?\/\//i.test(work.imageUrl))) continue
    const authorCity = hit.photographer?.city || photographers.find((person) => person.id === work.photographerId)?.city
    if (city && worksSearchCity(authorCity ?? '') !== city) continue
    seen.add(id)
    const score = typeof hit.score === 'number'
      ? hit.score
      : typeof hit.vectorScore === 'number'
        ? hit.vectorScore
        : typeof hit.vectorSimilarity === 'number'
          ? hit.vectorSimilarity
          : undefined
    const quote = hit.quoteMatch ?? hit.quote
    data.push({
      ...work,
      matchReason: hitMatchReason(hit) || work.matchReason,
      score,
      authorCity,
      authorDistrict: hit.photographer?.district,
      authorSlotLabel: hit.photographer?.slotLabel,
      authorBookable: hit.photographer?.bookable,
      quote: isPublishedQuote(quote) ? quote : undefined,
      quoteStatus: hit.quoteStatus
    })
  }
  return data
}

const SEARCH_TIMEOUT = 15000

export class WorksSearchError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) { super(message) }
}

export async function getWorks(query: DiscoverQuery, signals?: WorksQuerySignals, signal?: AbortSignal): Promise<WorksResult> {
  const text = buildWorksSearchText(query, signals)
  const city = worksSearchCity(signals?.city ?? query.location)
  const tags = worksSearchTags(text, signals?.styles)
  const controller = new AbortController()
  const budget = signals?.budget
  const timer = window.setTimeout(() => controller.abort(), SEARCH_TIMEOUT)
  try {
    const response = await fetch(`${apiBase}/ai/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        // 2026-11-17：区 / 档期 / 可约 的过滤在后端做，候选集要放大，
        // 否则「筛雁塔 + 周六」会把 top-k 筛空。
        k: signals?.district || signals?.day || signals?.bookableOnly ? 40 : 12,
        city,
        tags,
        district: signals?.district || '',
        day: signals?.day || '',
        districts: signals?.districts || [],
        dates: signals?.dates || [],
        bookableOnly: Boolean(signals?.bookableOnly),
        includeQuoteStatus: true,
        ...(signals?.matchProfile ? {
          viewerMbti: signals.matchProfile.mbti || '',
          viewerZodiac: signals.matchProfile.zodiac || '',
          viewerWuxing: signals.matchProfile.wuxing || '',
          preferIE: signals.matchProfile.preferIE || '',
          preferCommStyle: signals.matchProfile.preferCommStyle || ''
        } : {}),
        ...budget
      }),
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      cache: 'no-store'
    })
    if (!response.ok) {
      const error = await response.json().catch(() => null)
      const message = typeof error?.detail?.message === 'string' ? error.detail.message
        : response.status === 422 ? '预算条件无效，请检查金额和计价单位。' : '检索暂不可用，请稍后重试。'
      throw new WorksSearchError(message, response.status, error?.detail?.code)
    }
    const payload = await response.json()
    const result = (payload?.data ?? payload) as AiSearchResponse
    if (result?.ok === false || !Array.isArray(result?.hits)) throw new Error('检索服务响应异常')
    if (budget) {
      const applied = result.filter?.budget
      const min = budget.budgetMin === undefined ? undefined : amountMinor(budget.budgetMin)
      const max = budget.budgetMax === undefined ? undefined : amountMinor(budget.budgetMax)
      if (!applied || applied.matchRule !== 'entire_range' || applied.currency !== budget.currency
          || applied.billingUnit !== budget.billingUnit || applied.minMinor !== min || applied.maxMinor !== max
          || !result.hits.every((hit) => hit && quoteFitsBudget(hit.quoteMatch, budget))) {
        throw new WorksSearchError('检索服务未确认执行预算筛选，请稍后重试。')
      }
    }
    const data = joinSearchHits(result.hits, city, budget)
    if (budget && data.length !== result.hits.length) {
      throw new WorksSearchError('作品目录与报价检索结果暂未同步，请稍后重试。')
    }
    return {
      data,
      aiUsed: data.length > 0,
      degraded: false,
      mode: 'vector',
      note: `向量检索 · 命中 ${data.length} 张 / 索引 ${result.indexed ?? '—'} 张`,
      indexed: typeof result.indexed === 'number' ? result.indexed : undefined,
      budgetStatus: result.budgetStatus
    }
  } catch (error) {
    if (signal?.aborted) throw error
    if (budget) {
      if (error instanceof WorksSearchError) throw error
      throw new WorksSearchError(controller.signal.aborted ? '预算检索超时，请重试。' : '预算检索暂不可用，请稍后重试。')
    }
    return {
      data: searchWorks(query, { ...signals, city }),
      aiUsed: false,
      degraded: true,
      mode: 'mock',
      note: controller.signal.aborted ? '检索服务暂不可用（请求超时）' : '检索服务暂不可用'
    }
  } finally {
    window.clearTimeout(timer)
  }
}

function demoViewerHeaders(): Record<string, string> {
  return !sessionAuthEnabled && session.authed && !session.orderAccountId
    ? { 'X-Paishe-Demo-User': encodeURIComponent(session.loginName) }
    : {}
}

export function browsePortfolio(city: string, signal: AbortSignal): Promise<WorkCard[]> {
  const query = new URLSearchParams({ city })
  return request<WorkCard[]>(`/portfolio/works?${query}`, {
    headers: demoViewerHeaders(), cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
  })
}

export function getWork(id: string, signal?: AbortSignal) {
  return fetchDetail(`${apiBase}/works`, id, demoViewerHeaders(), isWorkDetail, signal)
}

export async function getWorkReference(id: string, signal?: AbortSignal): Promise<WorkReference> {
  if (!id) return { status: 'unavailable' }
  const result = await getWork(id, signal)
  if (result.status === 'success' && result.data.author) {
    return { status: 'ok', work: { ...result.data, author: result.data.author } }
  }
  if (result.status === 'missing' || result.status === 'success') return { status: 'unavailable' }
  return { status: 'error' }
}

export function getPhotographer(id: string, signal?: AbortSignal) {
  return fetchDetail(`${apiBase}/photographers`, id, demoViewerHeaders(), isPhotographerDetail, signal)
}

export interface OrderSessionUser { id: string; name: string; photographerId: string | null; demo: boolean }

export async function loginOrderSession(username: string, password: string) {
  const account = await request<OrderSessionUser>('/session/login', {
    method: 'POST', body: JSON.stringify({ username, password }), signal: AbortSignal.timeout(8000)
  })
  return verifiedSessionAccount(account)
}

export async function registerSessionAccount(name: string, username: string, password: string) {
  const account = await request<OrderSessionUser>('/session/register', {
    method: 'POST', body: JSON.stringify({ name, username, password }), signal: AbortSignal.timeout(8000)
  })
  return verifiedSessionAccount(account)
}

export async function readSessionAccount() {
  const account = await request<OrderSessionUser>('/session/me', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
  return verifiedSessionAccount(account)
}

function verifiedSessionAccount(account: OrderSessionUser) {
  if (!account?.id || typeof account.name !== 'string' || account.demo !== false
      || (account.photographerId !== null && typeof account.photographerId !== 'string')) {
    throw new Error('暂时无法确认登录，请重试。')
  }
  return account
}

export async function logoutOrderSession() {
  const response = await fetch(`${apiBase}/session/logout`, {
    method: 'POST', signal: AbortSignal.timeout(8000)
  })
  if (!response.ok) throw new Error('暂时无法退出，请重试。')
}

export async function getPublishedQuote(photographerId: string, workId?: string, quoteId?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ photographerId })
  if (workId) query.set('workId', workId)
  if (quoteId) query.set('quoteId', quoteId)
  const timeout = AbortSignal.timeout(5000)
  try {
    const summary = await request<{ quote?: PublishedQuote; quoteStatus?: QuoteStatus }>(`/photographer-quotes?${query}`, {
      cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    return { quote: isPublishedQuote(summary?.quote) ? summary.quote : undefined, quoteStatus: summary?.quoteStatus }
  } catch {
    return {}
  }
}

export function uploadPostReference(file: File, key: string, signal: AbortSignal) {
  const body = new FormData()
  body.append('file', file)
  return request<{ id: string }>('/attachments', {
    method: 'POST', body, headers: { ...demoViewerHeaders(), 'Idempotency-Key': key },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)])
  })
}

export function publishRequirement(body: {
  kind: 'requirement' | 'assistant'
  title: string; city: string; location: string; description: string; price: string
  category: string
  spots: number
  timeRange: { startAt: string; endAt: string }; attachmentIds: string[]
  authorMbti: string; authorZodiac: string; authorWuxing: string
  preferIE: string; preferCommStyle: string
}, key: string, signal: AbortSignal) {
  return request<{ id: string; status: string }>('/posts?scope=market', {
    method: 'POST', body: JSON.stringify(body),
    headers: { ...demoViewerHeaders(), 'Idempotency-Key': key },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  })
}

export async function getPostReference(id: string, signal: AbortSignal) {
  const response = await fetch(`${apiBase}/attachments/${encodeURIComponent(id)}`, {
    headers: demoViewerHeaders(), signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  })
  if (!response.ok) throw new Error('参考图暂时无法显示')
  return response.blob()
}

export async function getMarketPosts(signal: AbortSignal): Promise<MarketPost[]> {
  type PublishedPost = Pick<MarketPost, 'id' | 'kind' | 'title' | 'city' | 'location' | 'description' | 'mode' | 'category'> & {
    author: { id: string; name: string }
    timeRange: { startAt: string; endAt: string }
    price: string
    spots: number
    publishedAt?: string
    attachments: { id: string }[]
  }
  const shanghai = 'Asia/Shanghai'
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: shanghai })
  const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: shanghai, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const items: MarketPost[] = []
  // 2026-12-16：接拍列表同时收「找摄影师」与「找摄影助理」；筛选在页面里按客观条件做。
  const query = new URLSearchParams({ scope: 'market', pageSize: '100' })
  do {
    const result = await request<{ items: PublishedPost[]; nextCursor: string | null }>(`/posts?${query}`, {
      headers: demoViewerHeaders(), cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
    })
    if (!Array.isArray(result?.items)) throw new Error('需求列表返回异常')
    for (const post of result.items) {
      if (post.kind !== 'requirement' && post.kind !== 'assistant') continue
      const start = new Date(post.timeRange.startAt)
      const end = new Date(post.timeRange.endAt)
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) continue
      const endDate = date.format(end) === date.format(start) ? '' : date.format(end) + ' '
      const isAssistant = post.kind === 'assistant'
      const canAccept = isAssistant
        ? !!session.orderAccountId && post.author.id !== session.orderAccountId
        : !!session.photographerId && post.author.id !== session.orderAccountId
      items.push({
        ...post, date: date.format(start), time: `${clock.format(start)}–${endDate}${clock.format(end)}`,
        author: post.author.name, avatar: '', budget: post.price,
        startAt: post.timeRange.startAt, endAt: post.timeRange.endAt, publishedAt: post.publishedAt,
        category: post.category || '',
        spots: isAssistant && post.spots > 0 ? `招 ${post.spots} 人` : undefined,
        attachmentIds: post.attachments?.map(item => item.id), status: '招募中',
        canAccept
      })
    }
    if (!result.nextCursor) break
    query.set('cursor', result.nextCursor)
  } while (true)
  return items
}

export function demoRequirements(): MarketPost[] {
  if (sessionAuthEnabled) return []
  return posts.filter(post => post.kind === 'requirement' || post.kind === 'assistant')
    .map(post => ({ ...post, status: '示例', canAccept: false }))
}

/* ===== 接拍页的真实沟通与接单（2026-11-17）=====
   8100 上的 pipeline/business.py 提供 /api/v1/posts/{id}/messages 与 /accept，落 SQLite。
   之前这些路径是 404，页面只有「AI 帮我回一句」的假对话，用户因此说「连聊天功能都没有」。 */
export interface PostMessage {
  id: number
  postId: string
  author: string
  role: 'photographer' | 'client'
  content: string
  created_at: number
}

export interface PostState {
  postId: string
  status: string
  acceptedBy: string
  note: string
  updatedAt: number
}

export async function getPostMessages(postId: string): Promise<PostMessage[]> {
  try {
    const data = await request<{ ok?: boolean; messages?: PostMessage[] }>(`/posts/${encodeURIComponent(postId)}/messages`)
    return Array.isArray(data?.messages) ? data.messages : []
  } catch {
    return []
  }
}

export async function sendPostMessage(postId: string, content: string, author = '摄影师'): Promise<PostMessage | null> {
  try {
    const data = await orderRequest<{ ok?: boolean; message?: PostMessage; error?: string }>(
      `/posts/${encodeURIComponent(postId)}/messages`,
      { method: 'POST', body: JSON.stringify({ content, author, role: 'photographer' }) }
    )
    return data?.message ?? null
  } catch {
    return null
  }
}

export async function getPostState(postId: string): Promise<PostState | null> {
  try {
    return await request<PostState>(`/posts/${encodeURIComponent(postId)}/state`)
  } catch {
    return null
  }
}

export async function acceptPost(
  postId: string
): Promise<{ ok: boolean; error?: string; code?: string; status?: string; acceptedBy?: string; order?: BookingOrder }> {
  try {
    return await orderRequest<{ ok: boolean; error?: string; status?: string; acceptedBy?: string; order?: BookingOrder }>(
      `/posts/${encodeURIComponent(postId)}/accept`,
      { method: 'POST', body: '{}' }
    )
  } catch (err) {
    return { ok: false, code: err instanceof ApiError ? err.code : undefined, error: err instanceof Error ? err.message : '接单请求失败' }
  }
}

function orderRequest<T>(path: string, init?: RequestInit): Promise<T> {
  return request<T>(path, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    headers: demoViewerHeaders()
  })
}

/* ===== 邀约建单（2026-12-06 起支持「按摄影师邀约 + 参考作品」）=====
   两种入参共存，后端 `/bookings` 也按这个契约分流：
   · 按作品邀约（旧路径）：workId 决定摄影师、标题与拍摄地。
   · 按摄影师邀约（新路径）：photographerId 决定建单对象；
     referenceWorkId 只表达「参考了哪张作品」，会作为参考关系持久化。
     它为空时请求体**不带这个字段**（空串会被后端当成「有一张 id 为空的作品」，
     和「没挂参考」不是一回事）。 */
export interface WorkBookingInput {
  workId: string
  date: string
  start: string
  end: string
}

export interface PhotographerBookingInput {
  photographerId: string
  referenceWorkId?: string | null
  date: string
  start: string
  end: string
}

export type BookingInput = (WorkBookingInput | PhotographerBookingInput) & { scope?: string }

export async function getBookingSlotAvailability(photographerId: string, date: string, start: string, end: string,
  signal: AbortSignal): Promise<SlotAvailability | undefined> {
  const params = new URLSearchParams({ startsAt: `${date}T${start}:00+08:00`, endsAt: `${date}T${end}:00+08:00` })
  const data = await request<{ id: string; slotAvailability?: SlotAvailability }>(
    `/photographers/${encodeURIComponent(photographerId)}?${params}`, {
      cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
    }
  )
  return data?.id === photographerId ? data.slotAvailability : undefined
}

export async function createBooking(payload: BookingInput): Promise<BookingOrder> {
  const byWork = 'workId' in payload
  const body = byWork
    ? { workId: payload.workId, date: payload.date, start: payload.start, end: payload.end }
    : {
        photographerId: payload.photographerId,
        ...(payload.referenceWorkId ? { referenceWorkId: payload.referenceWorkId } : {}),
        date: payload.date,
        start: payload.start,
        end: payload.end
      }
  let result: { ok: boolean; order?: BookingOrder }
  try {
    result = await orderRequest('/bookings', { method: 'POST', body: JSON.stringify({ ...body, scope: payload.scope?.trim() || undefined }) })
  } catch (error) {
    if (error instanceof ApiError && [401, 403, 409].includes(error.status)) throw error
    if (error instanceof ApiError && error.status === 422) throw new Error('请选择有效的期望日期和时段。')
    throw new Error('暂时无法确认送达，请稍后重试。')
  }
  const order = result?.order
  if (!result?.ok || !order?.id) throw new Error('暂时无法确认送达，请稍后重试。')
  // 回读校验：旧路径必须回同一张作品且是客户端视角；新路径必须回同一位摄影师。
  // 这两条都不依赖后端是否回 viewerRole（无参考作品的建单可能没有 work_id），
  // 也不编造「送达成功」——订单主体对不上就当作失败。
  const matches = byWork
    ? order.workId === payload.workId && order.viewerRole === 'client'
    : order.photographerId === payload.photographerId
  if (!matches) throw new Error('暂时无法确认送达，请稍后重试。')
  return order
}

/* ===== AI 图片识别（2026-11-15 接入真实模型服务）=====
   走 `/api/v1/ai/classify`：开发期由 vite proxy 转给 127.0.0.1:8100 的 FastAPI 薄 BFF。
   不能复用上面的 request()，因为它固定 Content-Type: application/json，而这里是 multipart。
   失败不静默回退假标签——识别没成就要如实告诉用户，否则等于伪造 AI 结果（C2）。 */
export interface AiTag {
  code: string
  confidence?: number
  aboveThreshold?: boolean
  confidenceSource?: string
  needsReview?: boolean
  source?: string
}

export interface AiConfidenceCalibration {
  method?: string
  binCenters?: number[]
  binAccuracies?: number[]
  looAccuracy?: number
  reviewThreshold?: number
  gateConfidence?: number
  maxPortraitProbability?: number
}

export interface AiClassifyResult {
  style?: AiTag[]
  tone?: AiTag[]
  subject?: AiTag[]
  subjectRaw?: AiTag[]
  subjectVisible?: AiTag[]
  fallback?: string
  latencyMs?: number
  modelVersion?: Record<string, string>
  /** 来源说明：锚图风格的置信度来自留一法间隔分档实测正确率。 */
  confidenceSource?: string | Record<string, string>
  /** 低于服务端业务阈值时为 true，前端应提示人工确认。 */
  needsReview?: boolean
  confidenceThreshold?: number
  confidenceCalibration?: {
    style?: AiConfidenceCalibration
    subject?: AiConfidenceCalibration
  }
  reviewReasons?: string[]
  subjectGate?: {
    passed?: boolean
    reason?: string
    needsReview?: boolean
    personProbability?: number | null
    nonPersonProbability?: number | null
  }
}

/** 冷启动（torch + CLIP）约 45s，留 30s 让用户先看到超时提示而不是无限转圈 */
const CLASSIFY_TIMEOUT = 30000

export async function classifyImage(file: File): Promise<AiClassifyResult> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), CLASSIFY_TIMEOUT)
  const form = new FormData()
  form.append('file', file)
  try {
    const response = await fetch(`${apiBase}/ai/classify`, { method: 'POST', body: form, signal: controller.signal })
    if (!response.ok) throw new Error(`识别服务返回 ${response.status}`)
    const payload = await response.json()
    return (payload?.data ?? payload) as AiClassifyResult
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('识别超时（模型可能正在冷启动，首次约 45 秒）')
    }
    if (error instanceof TypeError) {
      throw new Error('连不上识别服务：确认 8100 已启动，且 dev 代理生效')
    }
    throw error instanceof Error ? error : new Error('识别失败')
  } finally {
    window.clearTimeout(timer)
  }
}

/* ===== 撮合 Agent（2026-11-15）=====
   一句话需求 → 后端真调工具（向量检索 / 查档期）→ 候选摄影师 + 理由。
   返回体带 toolTrace，前端可以原样展示「它到底调了什么」，不做黑箱。 */
export interface AgentWorkHit {
  id: string
  title: string
  imageUrl: string
  city: string
  styles: string[]
  shootDate: string
  score: number
  reason: string
}

export interface AgentCandidate {
  photographerId: string
  name: string
  city: string
  tags: string[]
  nextSlot: string
  responseTime: string
  verified: boolean
  crossCity: boolean
  score?: number
  works: AgentWorkHit[]
  /** 与需求标签直接重合的标签；后端未返回时由 tags 兜底展示。 */
  matchedTags?: string[]
  tagOverlap?: number
  /** 向量检索原始分数，允许缺省以避免伪造分数。 */
  vectorScore?: number
  /** check_slot 的可约结果；nextSlot 保留兼容旧返回。 */
  availability?: string | string[]
  available?: boolean
}

export interface AgentToolStep {
  tool: string
  args: Record<string, unknown>
  result: unknown
}

export interface AgentPoiChoice {
  field: 'origin' | 'destination'
  id: string
}

export interface AgentSession {
  id: string
  revision: number
  expiresInSeconds: number
}

export interface AgentConversationOptions {
  client: string
  session?: AgentSession
  travelConsent: boolean
  poiChoice?: AgentPoiChoice
  signal?: AbortSignal
}

export interface AgentEvidenceStatus {
  status: string
  source?: string
  checkedAt?: string
  validDate?: string
}

export interface AgentQuote {
  quoteId: string
  workId: string | null
  kind: 'fixed' | 'range' | 'starting_at' | 'negotiable'
  source: 'photographer_service_quote' | 'photographer_reference_price'
  currency: 'CNY'
  billingUnit: 'session' | 'hour'
  amountMinMinor: number | null
  amountMaxMinor: number | null
  scope: string | null
  updatedAt: number
  expiresAt: number | null
  budgetMatch: 'unknown' | 'within' | 'over'
}

export type AgentQuotes = AgentEvidenceStatus & { rows?: Record<string, AgentQuote[]> }
export type AgentAvailability = AgentEvidenceStatus & {
  rows?: Record<string, SlotAvailability['availability']>
  availabilityReasons?: Record<string, SlotAvailability['availabilityReason']>
  bookedCounts?: Record<string, number>
  timeRange?: [string, string] | null
}
export type AgentRoute = AgentEvidenceStatus & {
  field?: AgentPoiChoice['field']
  choices?: { id: string; name: string; district?: string }[]
  mode?: 'walking' | 'transit'
  origin?: string
  destination?: string
  distanceM?: number
  durationS?: number
  transferSummary?: string
}
export type AgentWeather = AgentEvidenceStatus & { dayWeather?: string; nightWeather?: string }
export type AgentDaylight = AgentEvidenceStatus & { sunrise?: string; sunset?: string; positionSource?: string }
export type AgentKnowledge = AgentEvidenceStatus & {
  evidence?: {
    id: string
    text: string
    source: string
    scope: string
    version: string
    updated_at: string
    effective_from: string
    effective_until?: string | null
  }[]
}

export interface AgentResult {
  ok: boolean
  mode: string
  slots: {
    city?: string
    budget?: number | string
    budgetRange?: { min?: number; max?: number; label?: string; source?: string }
    when?: string
    date?: string
    timeRange?: string[]
    sun?: string
    styles?: string[]
    people?: number | string
    theme?: string
    raw?: string
  } | null
  query: string
  candidates: AgentCandidate[]
  reply: string
  summary: string
  warnings: string[]
  toolTrace: AgentToolStep[]
  latencyMs: number
  planner?: 'llm' | 'rule' | string
  plannerLatencyMs?: number
  plannerSuccess?: boolean
  plannerError?: string
  plannerStats?: { mode?: string; latencyMs?: number; success?: boolean }
  missingFields?: string[]
  openingLine?: string
  communicationPoints?: string[]
  priceReference?: {
    low?: number
    high?: number
    currency?: string
    source?: string
    note?: string
  }
  session?: AgentSession
  refresh?: string[]
  quotes?: AgentQuotes
  check_slot?: AgentAvailability
  knowledge?: AgentKnowledge
  travel?: { route?: AgentRoute; weather?: AgentWeather; daylight?: AgentDaylight }
}

const AGENT_TIMEOUT = 30000
export async function matchPhotographers(text: string, topN = 3, options?: AgentConversationOptions): Promise<AgentResult> {
  const timeout = AbortSignal.timeout(AGENT_TIMEOUT)
  const signal = options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  const conversation = options && {
    id: options.session?.id,
    revision: options.session?.revision ?? 0,
    travelConsent: options.travelConsent,
    poiChoice: options.poiChoice
  }
  try {
    const response = await fetch(`${apiBase}/ai/agent/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options && { 'X-Paishe-Agent-Client': options.client }) },
      body: JSON.stringify({ text, topN, conversation }),
      cache: 'no-store',
      signal
    })
    if (!response.ok) {
      const payload = await response.json().catch(() => null)
      throw new ApiError(response.status, errorDetail(payload?.detail) || `撮合服务返回 ${response.status}`, payload?.detail?.code)
    }
    const payload = await response.json()
    const result = payload?.data ?? payload
    if (options && (!result?.session || !Array.isArray(result.toolTrace))) throw new Error('撮合服务未返回有效会话')
    return result as AgentResult
  } catch (error) {
    if (timeout.aborted) throw new Error('撮合超时，稍后再试')
    if (error instanceof TypeError) throw new Error('连不上撮合服务：确认 8100 已启动，且 dev 代理生效')
    throw error instanceof Error ? error : new Error('撮合失败')
  }
}

export async function resetAgentSession(client: string, id: string): Promise<void> {
  const response = await fetch(`${apiBase}/ai/agent/session/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paishe-Agent-Client': client },
    body: JSON.stringify({ id }),
    cache: 'no-store',
    signal: AbortSignal.timeout(5_000)
  })
  if (!response.ok && response.status !== 410) throw new Error('服务端暂未确认重置，请稍后再试。')
}

/* ===== 作品文案生成（2026-11-15）=====
   把分类器输出的结构化标签喂给 LLM，产出 3 个标题备选 + 一句话简介。
   没配 LLM key 时后端返回 mode='rule' 的模板兜底，界面必须标明来源（不伪装成模型）。 */
export interface CopyResult {
  mode: 'llm' | 'rule'
  titles: string[]
  intro: string
  tags: string[]
  note: string
  promptVersion?: string
  model?: string
  latencyMs?: number
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
  tokenUsage?: number
  degraded?: boolean
  attempts?: number
  errorCode?: string
}

export type CopyInput = { title?: string; styles?: string[]; tones?: string[] }

function copyPayload(input: CopyInput) {
  return { title: input.title ?? '', styles: input.styles ?? [], tones: input.tones ?? [] }
}

export async function writeCopy(input: CopyInput): Promise<CopyResult> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), AGENT_TIMEOUT)
  try {
    const response = await fetch(`${apiBase}/ai/copywrite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(copyPayload(input)),
      signal: controller.signal
    })
    if (!response.ok) throw new Error(`文案服务返回 ${response.status}`)
    const payload = await response.json()
    return (payload?.data ?? payload) as CopyResult
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('文案生成超时')
    if (error instanceof TypeError) throw new Error('连不上文案服务：确认 8100 已启动，且 dev 代理生效')
    throw error instanceof Error ? error : new Error('文案生成失败')
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * Consume the copywriter SSE endpoint. The server emits small text deltas while
 * it is generating and a final `done` payload containing the validated result.
 * Keeping the parser here means the upload dialog can render immediately while
 * still using the same CopyResult contract as the non-streaming endpoint.
 */
export async function writeCopyStream(input: CopyInput, onDelta?: (text: string) => void, onReset?: () => void): Promise<CopyResult> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), AGENT_TIMEOUT)
  let response: Response
  try {
    response = await fetch(`${apiBase}/ai/copywrite/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(copyPayload(input)),
      signal: controller.signal
    })
    if (!response.ok) throw new Error(`文案服务返回 ${response.status}`)
    if (!response.body) throw new Error('文案流式响应为空')

    const contentType = response.headers.get('content-type') || ''
    if (!contentType.includes('text/event-stream')) {
      const payload = await response.json()
      return (payload?.data ?? payload) as CopyResult
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let finalResult: CopyResult | null = null
    const consumeEvent = (rawEvent: string) => {
      const lines = rawEvent.split(/\r?\n/)
      let eventName = ''
      const dataLines: string[] = []
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
      }
      if (!dataLines.length) return
      const raw = dataLines.join('\n')
      if (raw === '[DONE]') return
      let payload: any = raw
      try { payload = JSON.parse(raw) } catch { /* plain text delta */ }

      const result = payload?.result ?? payload?.data
      if (result && typeof result === 'object' && Array.isArray(result.titles)) {
        finalResult = result as CopyResult
      } else if (payload && typeof payload === 'object' && Array.isArray(payload.titles)) {
        finalResult = payload as CopyResult
      }

      if (eventName === 'reset') onReset?.()

      const delta = typeof payload === 'string'
        ? payload
        : payload?.delta ?? payload?.text ?? payload?.content ?? payload?.token ?? payload?.choices?.[0]?.delta?.content
      if (typeof delta === 'string' && delta && eventName !== 'done') onDelta?.(delta)
    }

    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
      let separator = buffer.search(/\r?\n\r?\n/)
      while (separator >= 0) {
        const event = buffer.slice(0, separator)
        const separatorLength = buffer.slice(separator).startsWith('\r\n\r\n') ? 4 : 2
        buffer = buffer.slice(separator + separatorLength)
        consumeEvent(event)
        separator = buffer.search(/\r?\n\r?\n/)
      }
      if (done) break
    }
    if (buffer.trim()) consumeEvent(buffer)
    if (!finalResult) throw new Error('文案流式响应未返回最终结果')
    return finalResult
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('文案生成超时')
    if (error instanceof TypeError) throw new Error('连不上文案服务：确认 8100 已启动，且 dev 代理生效')
    throw error instanceof Error ? error : new Error('文案生成失败')
  } finally {
    window.clearTimeout(timer)
  }
}

/* =========================================================================
   以图搜图：样片 → 口味最接近的摄影师（2026-11-16，任务 2）
   后端契约（服务尚未实现，先按契约写，404/超时必须优雅降级）：
     POST /api/v1/ai/similar   multipart 字段 file，query topK（默认 3）
     → { ok, styleMatch:{code,name,confidence},
         matches:[{ photographerId, name, city, matchPercent, styleOverlap,
                    tags, sameCity, works:[{id,title,imageUrl,score}] }],
         warnings, latencyMs }
   这里刻意**不 throw**：「样片检索服务未就绪」是一等公民分支。
   组件拿到 available:false 后改调 classify 拿风格标签 + 本地作品标签近似匹配，
   并在界面上明确标注，绝不假装是全站向量比对。
   ========================================================================= */
export interface SimilarWork {
  id: string
  title: string
  imageUrl: string
  score?: number
}

export interface SimilarStyleMatch {
  code?: string
  name?: string
  confidence?: number
}

export interface SimilarMatch {
  photographerId: string
  name: string
  city?: string
  /** 与样片的重合度百分比（0—100）。只有真接口会给；降级路径由标签重合度算出并另行标注。 */
  matchPercent?: number
  styleOverlap?: string[] | number
  tags?: string[]
  sameCity?: boolean
  works?: SimilarWork[]
}

export interface SimilarResponse {
  ok?: boolean
  styleMatch?: SimilarStyleMatch
  matches?: SimilarMatch[]
  warnings?: string[]
  latencyMs?: number
}

export interface SimilarUnavailableReason {
  /** HTTP 状态码；网络层失败给 'network'，超时给 'timeout' */
  status: number | 'timeout' | 'network'
  message: string
}

export type SimilarOutcome =
  | { available: true; data: SimilarResponse }
  | { available: false; reason: SimilarUnavailableReason }

const SIMILAR_TIMEOUT = 30000

export async function findSimilarPhotographers(file: File, topK = 3): Promise<SimilarOutcome> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), SIMILAR_TIMEOUT)
  const form = new FormData()
  form.append('file', file)
  try {
    const response = await fetch(`${apiBase}/ai/similar?topK=${encodeURIComponent(String(topK))}`, {
      method: 'POST',
      body: form,
      signal: controller.signal
    })
    if (!response.ok) {
      return { available: false, reason: { status: response.status, message: `样片检索服务返回 ${response.status}` } }
    }
    const payload = await response.json()
    const data = (payload?.data ?? payload) as SimilarResponse
    if (!data || data.ok === false || !Array.isArray(data.matches)) {
      return { available: false, reason: { status: 200, message: '样片检索服务返回体不是约定结构' } }
    }
    return { available: true, data }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { available: false, reason: { status: 'timeout', message: '样片检索超时' } }
    }
    if (error instanceof TypeError) {
      return { available: false, reason: { status: 'network', message: '连不上样片检索服务' } }
    }
    return { available: false, reason: { status: 'network', message: error instanceof Error ? error.message : '样片检索失败' } }
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * 降级路径专用：按风格标签在**本地作品**上做近似匹配。
 * 这不是向量比对——重合度 = 样片标签里能在该作者作品上找到对应标签的比例。
 * 界面必须照实标注，不能写成「全站向量比对」。
 */
export function matchPhotographersByTags(labels: string[], topK = 3, city?: string): SimilarMatch[] {
  const wanted = Array.from(new Set(labels.map((label) => String(label || '').trim()).filter(Boolean)))
  if (!wanted.length) return []
  const byId = new Map(photographers.map((item) => [item.id, item]))
  const buckets = new Map<string, {
    hits: Set<string>
    works: Array<{ work: (typeof works)[number]; score: number }>
  }>()
  for (const work of works) {
    const own = [...work.styles, ...(work.types || [])]
    const hits: string[] = []
    let score = 0
    for (const label of wanted) {
      let exact = false
      let partial = false
      for (const tag of own) {
        if (tag === label) { exact = true; break }
        if (tag.includes(label) || label.includes(tag)) partial = true
      }
      if (exact) { hits.push(label); score += 2 }
      else if (partial) { hits.push(label); score += 1 }
    }
    if (!hits.length) continue
    const bucket = buckets.get(work.photographerId) || { hits: new Set<string>(), works: [] }
    hits.forEach((hit) => bucket.hits.add(hit))
    bucket.works.push({ work, score })
    buckets.set(work.photographerId, bucket)
  }
  return Array.from(buckets.entries())
    .map(([photographerId, bucket]) => {
      const person = byId.get(photographerId)
      const matched = Array.from(bucket.hits)
      // 重合度口径：命中标签数 ÷ 样片标签数。这是标签覆盖率，不是「像不像」的概率。
      const matchPercent = Math.round((matched.length / wanted.length) * 100)
      const topWorks = bucket.works
        .slice()
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .map(({ work }) => ({ id: work.id, title: work.title, imageUrl: work.imageUrl }))
      return {
        photographerId,
        name: person?.name || bucket.works[0].work.photographerName,
        // 2026-11-17：作者的常驻城市不能拿作品的拍摄地兜底（那会把「人在西安、照片拍在上海」说成人也在上海）
        city: person?.city || '',
        matchPercent,
        styleOverlap: matched,
        tags: matched,
        sameCity: Boolean(city && person?.city === city),
        works: topWorks
      } satisfies SimilarMatch
    })
    .sort((a, b) => {
      const diff = (b.matchPercent ?? 0) - (a.matchPercent ?? 0)
      if (diff !== 0) return diff
      return (b.works?.length ?? 0) - (a.works?.length ?? 0)
    })
    .slice(0, topK)
}

/* =========================================================================
   审美画像 · 多图找摄影师（2026-12-17，任务 11）
   后端契约：
     POST /api/v1/ai/embed          multipart file → { dim:512, vector:[512], color24:[24] }
     POST /api/v1/ai/taste/recommend  JSON { likes, excludes, city, bookableOnly, ... }
       → { ok, mode:'taste', supportedDimensions, unsupportedFacets, conflicts,
           notes, unknownMood, matches:[{ photographerId, name, city, matchPercent,
           matchedItems, uncertainItems, works:[{id,title,imageUrl,...}] }],
           warnings, counts, latencyMs }
       无画像 → { ok:false, fallback:'no_profile' }（前端回到原排序，不报错）
   与 /ai/similar 同一原则：不 throw，服务不可用是一等公民分支；
   只发送派生特征（向量+标签选择），参考原图永不离开浏览器。
   ========================================================================= */
export interface TasteFacets {
  tone: string[]
  mood: string[]
  composition: string[]
}

export interface TasteImagePayload {
  vec: number[]
  facets: TasteFacets
  label: string
}

export interface TasteWorkEvidence {
  id: string
  title: string
  imageUrl: string
  city?: string
  score?: number
  vectorSimilarity?: number
  colorScore?: number
  tagOverlap?: string[]
  excludePenalty?: number
}

export interface TasteMatch {
  photographerId: string
  name: string
  city?: string
  sameCity?: boolean
  matchPercent?: number
  matchedItems?: string[]
  uncertainItems?: string[]
  works?: TasteWorkEvidence[]
}

export interface TasteRecommendResponse {
  ok?: boolean
  fallback?: string
  matches?: TasteMatch[]
  supportedDimensions?: string[]
  unsupportedFacets?: string[]
  conflicts?: string[]
  notes?: string[]
  unknownMood?: string[]
  warnings?: string[]
  counts?: Record<string, number>
  latencyMs?: number
}

export type TasteOutcome =
  | { available: true; data: TasteRecommendResponse }
  | { available: false; reason: SimilarUnavailableReason }

export async function embedImage(file: File): Promise<{ vector: number[]; color24: number[] }> {
  const form = new FormData()
  form.append('file', file)
  const response = await fetch(`${apiBase}/ai/embed`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) throw new Error(`特征提取服务返回 ${response.status}`)
  const payload = await response.json()
  const data = payload?.data ?? payload
  const vector = Array.isArray(data?.vector) ? data.vector.map(Number) : []
  const color24 = Array.isArray(data?.color24) ? data.color24.map(Number) : []
  if (vector.length !== 512) throw new Error('特征返回结构不是约定的 512 维向量')
  if (color24.length !== 24) throw new Error('特征缺少 color24 色调通道，色调偏好暂不可用')
  return { vector, color24 }
}

const TASTE_TIMEOUT = 30_000

export async function recommendTaste(input: {
  likes: TasteImagePayload[]
  excludes: TasteImagePayload[]
  city?: string
  districts?: string[]
  dates?: string[]
  bookableOnly?: boolean
  budgetMin?: string
  budgetMax?: string
  currency?: string
  billingUnit?: string
  topK?: number
}): Promise<TasteOutcome> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TASTE_TIMEOUT)
  try {
    const response = await fetch(`${apiBase}/ai/taste/recommend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        likes: input.likes,
        excludes: input.excludes,
        city: input.city || '',
        districts: input.districts || [],
        dates: input.dates || [],
        bookableOnly: Boolean(input.bookableOnly),
        ...(input.budgetMin ? { budgetMin: input.budgetMin } : {}),
        ...(input.budgetMax ? { budgetMax: input.budgetMax } : {}),
        ...(input.budgetMin || input.budgetMax ? { currency: input.currency || 'CNY', billingUnit: input.billingUnit || 'session' } : {}),
        topK: input.topK ?? 3
      }),
      signal: controller.signal
    })
    if (!response.ok) {
      let message = `审美推荐服务返回 ${response.status}`
      try {
        const detail = (await response.json())?.detail
        if (detail?.message) message = detail.message
      } catch { /* 非结构化错误体就按状态码说 */ }
      return { available: false, reason: { status: response.status, message } }
    }
    const payload = await response.json()
    const data = (payload?.data ?? payload) as TasteRecommendResponse
    if (!data || !Array.isArray(data.matches)) {
      return { available: false, reason: { status: 200, message: '审美推荐返回体不是约定结构' } }
    }
    return { available: true, data }
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      return { available: false, reason: { status: 'timeout', message: '审美推荐超时' } }
    }
    if (error instanceof TypeError) {
      return { available: false, reason: { status: 'network', message: '连不上审美推荐服务' } }
    }
    return { available: false, reason: { status: 'network', message: error instanceof Error ? error.message : '审美推荐失败' } }
  } finally {
    window.clearTimeout(timer)
  }
}

/* =========================================================================
   AI 约拍对话框（2026-11-16，第七轮 P0）
   POST /api/v1/ai/chat/reply
     body { message, persona?, context?, history? }
     → { reply, mode: 'model' | 'fallback' | 'guard', guard, persona, intent, promptVersion, modelReady, modelError, latencyMs }
   fallback 为模板回复，guard 为模型回复被数字守卫拦截后改用模板。
   ========================================================================= */
export interface ChatContext {
  name?: string
  city?: string
  price?: string
  nextSlot?: string
  count?: string
  scene?: string
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export type ChatReplyMode = 'model' | 'fallback' | 'guard' | 'unknown'

export interface ChatReply {
  reply: string
  mode: ChatReplyMode
  guard?: string[]
  persona: string
  intent?: string
  promptVersion?: string
  modelReady?: boolean
  modelError?: string
  latencyMs?: number
}

const CHAT_TIMEOUT = 30000

export async function replyChat(input: {
  message: string
  persona?: string
  /** chat=约拍页对话；draft=接拍页让 AI 起草一句回复 */
  mode?: 'chat' | 'draft'
  context?: ChatContext
  history?: ChatTurn[]
}): Promise<ChatReply> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), CHAT_TIMEOUT)
  try {
    const response = await fetch(`${apiBase}/ai/chat/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: input.message,
        persona: input.persona || 'zhaoye',
        mode: input.mode || 'chat',
        context: input.context || {},
        history: (input.history || []).slice(-8).map(({ role, content }) => ({ role, content }))
      }),
      signal: controller.signal
    })
    if (!response.ok) throw new Error(`对话服务返回 ${response.status}`)
    const payload = await response.json()
    const data = (payload?.data ?? payload) as Omit<ChatReply, 'mode'> & { mode?: unknown }
    if (!data || typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('对话服务没有返回内容')
    const { mode } = data
    return { ...data, mode: mode === 'model' || mode === 'fallback' || mode === 'guard' ? mode : 'unknown' }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('AI 回复超时（模型可能正在冷启动）')
    if (error instanceof TypeError) throw new Error('连不上对话服务：确认 8100 已启动且 dev 代理生效')
    throw error instanceof Error ? error : new Error('AI 回复失败')
  } finally {
    window.clearTimeout(timer)
  }
}
