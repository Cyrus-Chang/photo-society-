import type { DetailResult, PhotographerDetail, WorkDetail } from '../types'

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isImagePath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
}

function authorFields(data: JsonRecord) {
  return typeof data.id === 'string' && Boolean(data.id) && typeof data.name === 'string' && Boolean(data.name)
    && typeof data.city === 'string' && typeof data.nextSlot === 'string'
    && (data.avatar === undefined || data.avatar === '' || isImagePath(data.avatar))
    && (data.role === undefined || data.role === 'photographer' || data.role === 'enthusiast')
}

function workFields(data: JsonRecord) {
  return typeof data.id === 'string' && Boolean(data.id) && typeof data.title === 'string' && Boolean(data.title)
    && isImagePath(data.imageUrl) && typeof data.city === 'string' && typeof data.location === 'string'
    && isTextList(data.styles) && (data.types === undefined || isTextList(data.types))
}

export function isWorkDetail(value: unknown): value is WorkDetail {
  if (!isRecord(value) || !workFields(value)) return false
  if (value.viewer === 'guest') {
    return value.author === undefined && value.photographerId === undefined && value.canBook === undefined
  }
  if ((value.viewer !== 'member' && value.viewer !== 'demo') || typeof value.canBook !== 'boolean') return false
  if (value.author === undefined) return value.photographerId === undefined && !value.canBook
  return isRecord(value.author) && authorFields(value.author) && value.author.id === value.photographerId
    && (value.viewer !== 'demo' || !value.canBook)
}

export function isPhotographerDetail(value: unknown): value is PhotographerDetail {
  if (!isRecord(value) || !authorFields(value)) return false
  if ((value.viewer !== 'member' && value.viewer !== 'demo')
      || typeof value.bio !== 'string' || typeof value.responseTime !== 'string'
      || !isTextList(value.tags) || !isTextList(value.devices) || typeof value.verified !== 'boolean'
      || typeof value.canBook !== 'boolean' || typeof value.canContact !== 'boolean'
      || !Array.isArray(value.works)) return false
  if (value.acceptingBookings !== undefined && typeof value.acceptingBookings !== 'boolean') return false
  const wallpaper = value.wallpaper
  if (wallpaper != null && (!isRecord(wallpaper) || !(
    (wallpaper.kind === 'preset' && typeof wallpaper.id === 'string') ||
    (wallpaper.kind === 'custom' && isImagePath(wallpaper.url))
  ))) return false
  if (value.slots !== undefined && (!Array.isArray(value.slots) || !value.slots.every((slot) =>
    isRecord(slot) && typeof slot.id === 'string' && slot.timeZone === 'Asia/Shanghai'
    && typeof slot.startsAt === 'string' && Number.isFinite(Date.parse(slot.startsAt))
    && typeof slot.endsAt === 'string' && Date.parse(slot.endsAt) > Date.parse(slot.startsAt)))) return false
  const works = value.works
  return works.every((work) => isRecord(work) && workFields(work) && work.photographerId === value.id
    && typeof work.canBook === 'boolean' && (value.viewer !== 'demo' || !work.canBook))
    && (value.canBook || !works.some((work) => work.canBook))
    && (value.viewer !== 'demo' || (!value.canBook && !value.canContact))
}

function retryAfterTime(value: string | null) {
  if (!value) return undefined
  const time = /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value)
  return Number.isFinite(time) ? time : undefined
}

export async function fetchDetail<T extends { id: string }>(
  url: string, id: string, headers: HeadersInit, validate: (value: unknown) => value is T, signal?: AbortSignal
): Promise<DetailResult<T>> {
  if (signal?.aborted) return { status: 'failed' }
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(cancel, 8000)
  try {
    const response = await fetch(`${url}/${encodeURIComponent(id)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers,
      signal: controller.signal
    })
    const payload: unknown = await response.json().catch(() => null)
    const body = isRecord(payload) ? payload : undefined
    const requestId = typeof body?.requestId === 'string' && body.requestId.length <= 100
      ? body.requestId || undefined : undefined
    if (response.status === 200 && body?.code === 'OK' && validate(body.data) && body.data.id === id) {
      return { status: 'success', data: body.data }
    }
    if (requestId && typeof body?.message === 'string') {
      if (response.status === 404 && body.code === 'RESOURCE_NOT_FOUND') return { status: 'missing', requestId }
      if (response.status === 401 && ['AUTH_REQUIRED', 'AUTH_UNAUTHORIZED', 'AUTH_TOKEN_EXPIRED'].includes(String(body.code))) {
        return { status: 'login', requestId }
      }
      if (response.status === 403 && typeof body.code === 'string') return { status: 'forbidden', requestId }
    }
    return {
      status: 'failed', requestId,
      retryAfter: response.status === 429 ? retryAfterTime(response.headers.get('Retry-After')) : undefined
    }
  } catch {
    return { status: 'failed' }
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}
