import type { WorkCard } from '../types'
import { session } from '../utils/session'
import { ApiError, apiBase, request as requestJson } from './api'

export { ApiError as StudioApiError }

function request<T>(path: string, init: RequestInit) {
  return requestJson<T>(path, {
    ...init, headers: { 'X-Paishe-Expected-Account': session.orderAccountId, ...init.headers }
  })
}

export interface StudioProfile {
  id: string
  name: string
  city: string
  acceptingBookings: boolean
  timeZone: 'Asia/Shanghai'
  devices: string[]
}

export interface PublicSlot {
  id: string
  startsAt: string
  endsAt: string
  timeZone: 'Asia/Shanghai'
  place: string
}

export interface StudioSlot extends PublicSlot {
  status: 'active' | 'expired' | 'cancelled'
  note: string
}

export interface StudioWork extends WorkCard {
  indexStatus: 'pending' | 'indexed' | 'failed'
}

export interface StudioData {
  photographer: StudioProfile | null
  canActivate: boolean
  slots: StudioSlot[]
  portfolio: StudioWork[]
  legacyWorks?: Pick<WorkCard, 'id' | 'title' | 'imageUrl'>[]
  stats: { upcomingSlots: number; views: number | null; newInvites: number | null } | null
}

export interface PhotographerCertification {
  id?: string
  status: 'not_applied' | 'below_threshold' | 'pending_review' | 'approved' | 'needs_changes'
  score?: number
  passScore?: number
  reviewerNote?: string
}

export interface SlotInput {
  date: string
  start: string
  end: string
  timeZone: 'Asia/Shanghai'
  place: string
  note: string
}

export interface Publication {
  uploadId: string
  title: string
  styles: string[]
  types: string[]
  city: string
  location: string
}

interface UploadRecord {
  id: string
  status: 'awaiting_content' | 'ready' | 'used' | 'cancelled'
}

const slotDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' })
const slotTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', timeStyle: 'short' })

export function formatSlot(slot: Pick<PublicSlot, 'startsAt' | 'endsAt'>) {
  return slotDate.format(new Date(slot.startsAt)) + '–' + slotTime.format(new Date(slot.endsAt))
}

function timeout(signal?: AbortSignal) {
  const limit = AbortSignal.timeout(10_000)
  return signal ? AbortSignal.any([signal, limit]) : limit
}

function write<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown,
                  key?: string, signal?: AbortSignal) {
  return request<T>(path, {
    method, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store',
    headers: key ? { 'Idempotency-Key': key } : {}, signal: timeout(signal)
  })
}

export const getStudio = (signal?: AbortSignal) => request<StudioData>('/me/studio', {
  cache: 'no-store', signal: timeout(signal)
})
export const activateStudio = (signal?: AbortSignal) => write<StudioProfile>('POST', '/me/studio/profile', undefined, undefined, signal)
export const getPhotographerCertification = (signal: AbortSignal) =>
  request<PhotographerCertification>('/me/studio/certification', { cache: 'no-store', signal: timeout(signal) })
export const submitPhotographerCertification = (samples: string[], signal: AbortSignal) =>
  request<PhotographerCertification>('/me/studio/certification', {
    method: 'POST', body: JSON.stringify({ samples, consent: true }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)])
  })
export const patchPhotographer = (changes: Partial<Pick<StudioProfile, 'acceptingBookings' | 'devices' | 'city'>>, signal?: AbortSignal) =>
  write<StudioProfile>('PATCH', '/me/photographer', changes, undefined, signal)
export const createStudioSlot = (slot: SlotInput, key: string, signal?: AbortSignal) =>
  write<StudioSlot>('POST', '/me/studio/slots', slot, key, signal)
export const cancelStudioSlot = (id: string, signal?: AbortSignal) =>
  write<StudioSlot>('DELETE', '/me/studio/slots/' + encodeURIComponent(id), undefined, undefined, signal)
export const reserveStudioUpload = (file: File, key: string, signal: AbortSignal) =>
  write<UploadRecord>('POST', '/me/uploads', { fileName: file.name, sizeBytes: file.size, mediaType: file.type }, key, signal)
export const cancelStudioUpload = (id: string, signal?: AbortSignal) =>
  write<UploadRecord>('DELETE', '/me/uploads/' + encodeURIComponent(id), undefined, undefined, signal)
export const publishStudioWork = (body: Publication, key: string, signal: AbortSignal) =>
  write<StudioWork>('POST', '/me/works', body, key, signal)

export function uploadStudioImage(id: string, file: File, signal: AbortSignal, progress: (value: number) => void) {
  return new Promise<UploadRecord>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    xhr.open('PUT', apiBase + '/me/uploads/' + encodeURIComponent(id) + '/content')
    xhr.responseType = 'json'
    xhr.timeout = 120_000
    xhr.setRequestHeader('Content-Type', file.type)
    xhr.setRequestHeader('X-Paishe-Expected-Account', session.orderAccountId)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100))
    }
    xhr.onload = () => {
      const payload = xhr.response
      if (xhr.status >= 200 && xhr.status < 300 && payload?.id === id) resolve(payload)
      else reject(new ApiError(xhr.status, payload?.message || '图片上传失败，请重试', payload?.code, 0, payload?.detail))
    }
    xhr.onerror = () => reject(new Error('上传连接中断，请重试'))
    xhr.ontimeout = () => reject(new Error('上传超时，请重试'))
    xhr.onabort = () => reject(new DOMException('已取消上传', 'AbortError'))
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    xhr.send(file)
  })
}
