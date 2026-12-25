/* 测试专用：替代 src/services/api.ts 的请求封装。
   真实模块在 SSR 下会经 import.meta.glob 预载全部图片资源而卡住，
   这里按原实现逐字保留 request / ApiError / errorDetail 的语义，只把 apiBase 固定为 /api/v1。 */

const apiBase = '/api/v1'

export class ApiError extends Error {
  constructor(readonly status: number, detail: string, readonly code = '', readonly retryAfter = 0,
    readonly details?: unknown) {
    super(detail || (status === 429 ? '请求过于频繁，请稍后重试。' : status >= 500 ? '服务暂不可用，请重试。' : `API ${status}`))
  }
}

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
