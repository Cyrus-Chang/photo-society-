export type PostKind = 'requirement' | 'availability' | 'companion' | 'assistant'
export type CompanionMode = 'paid-companion' | 'pure-companion'
export type OrderStatus = 'pending' | 'confirmed' | 'shooting-done' | 'settled' | 'cancelled' | 'declined' | 'expired'

export type BillingUnit = 'session' | 'hour'
export type BudgetStatus = 'available' | 'auth_required' | 'unavailable'
export type QuoteStatus = 'priced' | 'starting_at' | 'negotiable' | 'unknown'

export interface BudgetFilter {
  budgetMin?: string
  budgetMax?: string
  currency: 'CNY'
  billingUnit: BillingUnit
}

export interface PublishedQuote {
  quoteId: string
  source: 'photographer_service_quote' | 'photographer_reference_price'
  amountMinMinor: number
  amountMaxMinor: number
  currency: 'CNY'
  billingUnit: BillingUnit
}

export interface WorkCard {
  id: string
  imageUrl: string
  title: string
  photographerId: string
  photographerName: string
  photographerAvatar: string
  location: string
  city: string
  styles: string[]
  types?: string[]
  device?: string
  shootDate: string
  canBook: boolean
  matchReason?: string
  /** 真接口检索分数，仅用于命中结果补齐排序；本地 mock 不依赖此字段。 */
  score?: number
  accent?: string
  /** 作者自己写的详细介绍；没写时页面用统一占位文案，不代为编造 */
  story?: string
  series?: string
  /**
   * 2026-11-17：后端命中里带回来的作者常驻信息。
   * 注意与 location/city 的区别：location/city 是**这张作品拍在哪**，
   * 这四个字段是**作者人在哪、哪个区、什么时候有档期**。
   */
  authorCity?: string
  authorDistrict?: string
  authorSlotLabel?: string
  authorBookable?: boolean
  quote?: PublishedQuote
  quoteStatus?: QuoteStatus
}

export interface DetailAuthor {
  sample?: boolean
  id: string
  name: string
  city: string
  avatar?: string
  role?: 'photographer' | 'enthusiast'
  nextSlot: string
}

export type WorkDetailFields = Pick<WorkCard, 'id' | 'imageUrl' | 'title' | 'location' | 'city' | 'styles' | 'types' | 'story' | 'series'>

export type PublishedWallpaper = { kind: 'preset'; id: string } | { kind: 'custom'; url: string } | null

export interface WorkDetail extends WorkDetailFields {
  viewer: 'guest' | 'member' | 'demo'
  photographerId?: string
  author?: DetailAuthor
  canBook?: boolean
}

export interface PortfolioWork extends WorkDetailFields {
  photographerId: string
  canBook: boolean
}

export interface PhotographerDetail extends DetailAuthor {
  viewer: 'member' | 'demo'
  bio: string
  tags: string[]
  devices: string[]
  verified: boolean
  responseTime: string
  canBook: boolean
  canContact: boolean
  wallpaper?: PublishedWallpaper
  works: PortfolioWork[]
  acceptingBookings?: boolean
  slots?: { id: string; startsAt: string; endsAt: string; timeZone: 'Asia/Shanghai' }[]
}

export type DetailResult<T> =
  | { status: 'success'; data: T }
  | { status: 'missing' | 'login' | 'forbidden'; requestId?: string }
  | { status: 'failed'; requestId?: string; retryAfter?: number }

export type WorkReference =
  | { status: 'ok'; work: WorkDetail & { author: DetailAuthor } }
  | { status: 'unavailable' }
  | { status: 'error' }

export interface Photographer {
  id: string
  name: string
  avatar: string
  city: string
  bio: string
  tags: string[]
  devices: string[]
  role?: 'photographer' | 'enthusiast'
  responseTime: string
  nextSlot: string
  works: string[]
  verified: boolean
  /**
   * 2026-11-17 用户口径：摄影师的「人」都在西安，作品的拍摄地另存 works.location / works.city。
   * district / availability 来自 src/data/photographer-availability.json（前端与 8100 共用真源）。
   */
  district?: string
  availability?: {
    day: string
    start: string
    end: string
    place: string
    /** 展示与筛选共用的固定串，例如「周六 18:00–21:00 · 雁塔 · 小寨 / 大雁塔」 */
    label: string
  }
  /** 是否接单：摄影爱好者（如 cyrus 本人）为 false，不进「可约」结果，作品仍可展示 */
  bookable?: boolean
}

export interface MarketPost {
  id: string
  kind: PostKind
  title: string
  city: string
  location: string
  date: string
  time: string
  author: string
  avatar: string
  description: string
  budget?: string
  spots?: string
  mode?: CompanionMode
  status: string
  canAccept?: boolean
  attachmentIds?: string[]
  /** 2026-12-16 接拍筛选：题材（发帖时选择；旧帖可能为空，按「其他」归） */
  category?: string
  /** 开拍时段的真实时间（ISO，用于日期/时段筛选与排序） */
  startAt?: string
  endAt?: string
  /** 发布时间（ISO，用于「最新发布」排序） */
  publishedAt?: string
}

export interface BookingOrder {
  id: string
  workId: string | null
  photographerId: string
  photographerName: string
  photographerAvatar: string
  client?: string
  viewerRole?: 'client' | 'photographer'
  title: string
  location: string
  date: string
  time: string
  price: string
  status: OrderStatus
  statusLabel: string
  updatedAt: string
  /**
   * 订单的参考作品（2026-12-07 对齐当前契约）：
   * · 'available'——该作品仍在当前目录里；id / title / thumbnailUrl 是**读取订单时**按目录实时补的
   *   （不是建单时冻结的快照，作品改名或换图后会跟着变）。
   * · 'unavailable'——作品已从目录中消失或不再可用，只回 status，**不带 title 与缩略图**；
   *   前端不得拿旧数据补一个标题或缩略图出来。
   * · 纯按摄影师、没挂参考作品的老路径为 null / 缺省。
   */
  referenceWork?: { status: 'available' | 'unavailable'; id?: string; title?: string; thumbnailUrl?: string } | null
}

export type OrderParticipant = 'initiator' | 'recipient'
export type OrderAction = 'accept' | 'decline' | 'cancel' | 'mark_shooting_done' | 'record_settlement'

export interface OrderTerms {
  startsAt: string | null
  endsAt: string | null
  date: string | null
  time: string | null
  location: string | null
  price: string | null
  scope?: string | null
}

export interface OrderContact {
  state: 'available' | 'unavailable'
  canReadHistory: boolean
  reason: 'ORDER_CLOSED' | 'SEND_NOT_ALLOWED' | 'CHANNEL_UNAVAILABLE' | null
  kind?: 'order_thread'
  path?: string
}

export interface OrderSummary extends BookingOrder {
  source: 'work' | 'market' | 'demo'
  participantRole: OrderParticipant
  counterparty: { displayName: string; avatarUrl: string | null }
  createdAt: string
  expiresAt: string | null
  version: number
  allowedActions: OrderAction[]
  contact: OrderContact
}

export interface OrderDetail extends OrderSummary {
  requested: (OrderTerms & { submittedAt: string }) | null
  confirmation: { version: number; confirmedAt: string; confirmedByRole: OrderParticipant; terms: OrderTerms } | null
  historyComplete: boolean
  history: { seq: number; from: OrderStatus | null; to: OrderStatus; at: string; actorRole: OrderParticipant | 'system' }[]
}

export interface OrderMessage {
  id: number
  orderId: string
  senderRole: OrderParticipant
  displayName: string
  content: string
  createdAt: string
}

export interface DiscoverQuery {
  location: string
  scene: string
  shootAt: string
}

export interface FilterPayload {
  date: string
  /** 拍摄时段：清晨 / 上午 / 午后 / 黄昏 / 夜晚 */
  slot: string
  city: string
  address: string
  type: string
  styles: string[]
  ai: boolean
}
