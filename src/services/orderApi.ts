import type { OrderDetail, OrderMessage, OrderStatus, OrderSummary } from '../types'
import { request } from './api'

function orderRequest<T>(path: string, init?: RequestInit) {
  return request<T>(path, {
    ...init, credentials: 'same-origin', cache: 'no-store', signal: init?.signal ?? AbortSignal.timeout(10000)
  })
}

export async function getOrders(status?: OrderStatus, cursor?: string, signal?: AbortSignal) {
  const query = new URLSearchParams()
  if (status) query.set('status', status)
  if (cursor) query.set('cursor', cursor)
  const result = await orderRequest<{ ok: boolean; items: OrderSummary[]; hasOrders: boolean; nextCursor: string | null }>(
    `/orders${query.size ? `?${query}` : ''}`, { signal }
  )
  if (!result?.ok || !Array.isArray(result.items) || typeof result.hasOrders !== 'boolean') {
    throw new Error('订单服务返回异常，请重试。')
  }
  return result
}

export async function getOrder(id: string, signal?: AbortSignal) {
  const result = await orderRequest<{ ok: boolean; order: OrderDetail }>(`/orders/${encodeURIComponent(id)}`, { signal })
  if (!result?.ok || result.order?.id !== id || !Array.isArray(result.order.history)) {
    throw new Error('订单详情返回异常，请重试。')
  }
  return result.order
}

export async function getOrderMessages(id: string, cursor?: string, signal?: AbortSignal) {
  const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  const result = await orderRequest<{ ok: boolean; messages: OrderMessage[]; nextCursor: string | null }>(
    `/orders/${encodeURIComponent(id)}/messages${suffix}`, { signal }
  )
  if (!result?.ok || !Array.isArray(result.messages)) throw new Error('留言返回异常，请重试。')
  return result
}

export async function sendOrderMessage(id: string, content: string, operationKey: string) {
  const result = await orderRequest<{ ok: boolean; message: OrderMessage }>(`/orders/${encodeURIComponent(id)}/messages`, {
    method: 'POST', headers: { 'Idempotency-Key': operationKey }, body: JSON.stringify({ content })
  })
  if (!result?.ok || result.message?.orderId !== id) throw new Error('暂时无法确认留言是否送达，请重试。')
  return result.message
}

export async function updateOrderStatus(id: string, status: OrderStatus, expectedVersion: number, operationKey: string) {
  const result = await orderRequest<{ ok: boolean; order: OrderDetail; operationId: string }>(`/orders/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: { 'Idempotency-Key': operationKey }, body: JSON.stringify({ status, expectedVersion })
  })
  if (!result?.ok || result.order?.id !== id || !result.operationId) throw new Error('暂时无法确认订单是否更新，请重试。')
  return result.order
}
