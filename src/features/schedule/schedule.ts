/**
 * 摄影师日程/档期纯逻辑（无 DOM、无网络），供办公页与 /discover/slots 共用。
 * 所有时间按北京时间（UTC+8，无夏令时）换算与展示，不依赖运行机器时区。
 */
import type { OrderSummary, OrderStatus } from '../../types'
import type { PublicSlot, SlotInput } from '../../services/studio'

export const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

/** 订单摘要里后端附带的时段（types.ts 的 OrderSummary 尚未声明，这里局部补全）。 */
export type OrderWithSlot = OrderSummary & {
  slot?: { kind: 'requested' | 'confirmed'; startsAt: string; endsAt: string } | null
}

export interface TimeRange {
  startsAt: string
  endsAt: string
}

/** 把毫秒时间戳格式化成北京时间「12月28日 15:30」。 */
export function formatBeijing(ms: number): string {
  const d = new Date(ms + BEIJING_OFFSET_MS)
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${hh}:${mm}`
}

export function formatBeijingTime(ms: number): string {
  const d = new Date(ms + BEIJING_OFFSET_MS)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/** 北京时间的 YYYY-MM-DD（用于按天分组）。 */
export function beijingDateKey(ms: number): string {
  const d = new Date(ms + BEIJING_OFFSET_MS)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

/** 北京时间某天某时刻的毫秒时间戳；非法输入返回 null。 */
export function beijingToMs(date: string, time: string): number | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const tm = /^(\d{2}):(\d{2})$/.exec(time)
  if (!dm || !tm) return null
  const [y, mo, d] = [Number(dm[1]), Number(dm[2]), Number(dm[3])]
  const [h, mi] = [Number(tm[1]), Number(tm[2])]
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const ms = Date.UTC(y, mo - 1, d, h, mi) - BEIJING_OFFSET_MS
  // 防止 2 月 31 日这类被 Date 自动进位的日期
  if (beijingDateKey(ms) !== date) return null
  return ms
}

export interface SlotCheck {
  ok: boolean
  error?: string
  range?: { startMs: number; endMs: number }
}

/** 校验档期表单：日期/时间合法且结束晚于开始。 */
export function validateSlotInput(input: Pick<SlotInput, 'date' | 'start' | 'end'>): SlotCheck {
  if (!input.date || !input.start || !input.end) return { ok: false, error: '请选择日期和起止时间。' }
  const startMs = beijingToMs(input.date, input.start)
  const endMs = beijingToMs(input.date, input.end)
  if (startMs === null || endMs === null) return { ok: false, error: '日期或时间格式不正确，请重新选择。' }
  if (endMs <= startMs) return { ok: false, error: '结束时间须晚于开始时间。' }
  if (endMs - startMs < 30 * 60 * 1000) return { ok: false, error: '单段档期至少 30 分钟。' }
  return { ok: true, range: { startMs, endMs } }
}

export function rangeOf(slot: Pick<PublicSlot, 'startsAt' | 'endsAt'>): { startMs: number; endMs: number } | null {
  const startMs = Date.parse(slot.startsAt)
  const endMs = Date.parse(slot.endsAt)
  return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? { startMs, endMs } : null
}

export function overlaps(a: { startMs: number; endMs: number }, b: { startMs: number; endMs: number }): boolean {
  return a.startMs < b.endMs && b.startMs < a.endMs
}

/** 找与候选时段重叠的已发布档期或已确认订单（暂停接单不影响已有记录展示）。 */
export function findConflict(
  candidate: { startMs: number; endMs: number },
  slots: PublicSlot[],
  orders: OrderWithSlot[] = []
): { kind: 'slot'; item: PublicSlot } | { kind: 'order'; item: OrderWithSlot } | null {
  for (const slot of slots) {
    const status = (slot as { status?: string }).status
    if (status && status !== 'active') continue
    const r = rangeOf(slot)
    if (r && overlaps(candidate, r)) return { kind: 'slot', item: slot }
  }
  for (const order of orders) {
    if (order.status !== 'confirmed') continue
    const r = orderRange(order)
    if (r && overlaps(candidate, r)) return { kind: 'order', item: order }
  }
  return null
}

/** 订单的北京时间时段：优先用后端 slot，其次用 date+time（仅当 time 是 HH:mm–HH:mm 形式）。 */
export function orderRange(order: OrderWithSlot): { startMs: number; endMs: number } | null {
  if (order.slot?.startsAt && order.slot?.endsAt) {
    const r = rangeOf(order.slot)
    if (r) return r
  }
  if (!order.date) return null
  const m = /^(\d{1,2}:\d{2})\s*[-–—~至]\s*(\d{1,2}:\d{2})$/.exec(order.time || '')
  if (!m) return null
  const pad = (t: string) => (t.length === 4 ? '0' + t : t)
  const s = beijingToMs(order.date, pad(m[1]))
  const e = beijingToMs(order.date, pad(m[2]))
  return s !== null && e !== null && e > s ? { startMs: s, endMs: e } : null
}

export const ORDER_STATUS_TEXT: Record<OrderStatus, string> = {
  pending: '待确认',
  confirmed: '已确认',
  'shooting-done': '已拍摄',
  settled: '已结算',
  cancelled: '已取消',
  declined: '已拒绝',
  expired: '已过期'
}

/** 摄影师作为接收方的已确认及后续订单，按开始时间升序（无时段的排最后）。 */
export function confirmedOrders(orders: OrderWithSlot[]): OrderWithSlot[] {
  return orders
    .filter((o) => o.participantRole === 'recipient' && (o.status === 'confirmed' || o.status === 'shooting-done'))
    .sort((a, b) => (orderRange(a)?.startMs ?? Infinity) - (orderRange(b)?.startMs ?? Infinity))
}

/** 下一场拍摄：开始时间晚于 now 的最近一场已确认订单。 */
export function nextShoot(orders: OrderWithSlot[], now: number): OrderWithSlot | undefined {
  return orders
    .filter((o) => o.participantRole === 'recipient' && o.status === 'confirmed')
    .map((o) => ({ o, r: orderRange(o) }))
    .filter((x): x is { o: OrderWithSlot; r: { startMs: number; endMs: number } } => !!x.r && x.r.endMs > now)
    .sort((a, b) => a.r.startMs - b.r.startMs)[0]?.o
}

/** 可修图项目：已确认 / 已拍摄 / 已结算的接收方订单。 */
export function projectOrders(orders: OrderWithSlot[]): OrderWithSlot[] {
  return orders.filter((o) => o.participantRole === 'recipient'
    && ['confirmed', 'shooting-done', 'settled'].includes(o.status))
}

/** 分页合并：按 id 去重，保持首次出现顺序。 */
export function mergeById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const seen = new Set(current.map((x) => x.id))
  return [...current, ...incoming.filter((x) => !seen.has(x.id))]
}

/** 按北京时间日期分组，用于日程清单。 */
export function groupByBeijingDay<T>(items: T[], rangeOfItem: (item: T) => { startMs: number } | null) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const r = rangeOfItem(item)
    const key = r ? beijingDateKey(r.startMs) : '未定日期'
    const list = groups.get(key) ?? []
    list.push(item)
    groups.set(key, list)
  }
  return [...groups.entries()].map(([day, list]) => ({ day, items: list }))
}
