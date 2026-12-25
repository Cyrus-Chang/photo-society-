import { ApiError, apiBase } from '../../services/api'
import { session } from '../../utils/session'

/** DELETE /me/works/{id} 返回 204 空响应体，通用 request() 会去解析 JSON，所以这里直接用 fetch。 */
export async function hideStudioWork(id: string, signal?: AbortSignal): Promise<void> {
  const limit = AbortSignal.timeout(10_000)
  const response = await fetch(`${apiBase}/me/works/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    cache: 'no-store',
    headers: { 'X-Paishe-Expected-Account': session.orderAccountId },
    signal: signal ? AbortSignal.any([signal, limit]) : limit
  })
  if (response.ok) return
  const payload = await response.json().catch(() => null)
  const detail = payload?.error ?? payload?.detail ?? payload
  const message = typeof detail === 'string' ? detail : typeof detail?.message === 'string' ? detail.message : ''
  const code = detail?.code ?? payload?.code ?? ''
  throw new ApiError(response.status, message, typeof code === 'string' ? code : '')
}
