import { reactive, ref } from 'vue'
import { StudioApiError, cancelStudioUpload, publishStudioWork, reserveStudioUpload, uploadStudioImage,
  type Publication, type StudioWork } from '../services/studio'

type UploadState = 'invalid' | 'queued' | 'uploading' | 'ready' | 'publishing' | 'published' | 'failed' | 'cancelling'
const maximumFiles = 6
const maximumBytes = 10 * 1024 * 1024

export interface QueueImage {
  key: string
  file: File
  preview: string
  title: string
  state: UploadState
  progress: number
  error: string
  uploadId?: string
  publication?: Publication
  controller?: AbortController
}

const busyStates: UploadState[] = ['uploading', 'publishing', 'cancelling']
export const uploadLabels: Record<UploadState, string> = {
  invalid: '校验失败', queued: '待上传', uploading: '上传中', ready: '待发布', publishing: '发布中',
  published: '已发布', failed: '处理失败', cancelling: '取消中'
}

export function makeRequestKey() {
  // getRandomValues 也可用于本地 HTTP 演示页面。
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function fileError(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type)) return '请选择 JPG 或 PNG 图片'
  if (!file.size || file.size > maximumBytes) return '单张图片必须大于 0 且不超过 10 MiB'
  return ''
}

export function useStudioUploads(onPublish: (work: StudioWork) => void, onUnauthorized: () => void) {
  const items = ref<QueueImage[]>([])
  const notice = ref('')

  function append(files: File[]) {
    const space = maximumFiles - items.value.length
    notice.value = files.length > space ? '整队最多 6 张，超出上限的图片未添加。' : ''
    for (const file of files.slice(0, space)) {
      const error = fileError(file)
      items.value.push(reactive({
        key: makeRequestKey(), file, title: file.name.replace(/\.[^.]+$/, '').trim().slice(0, 100),
        preview: error ? '' : URL.createObjectURL(file), state: error ? 'invalid' : 'queued', progress: 0, error
      }))
    }
  }

  function fail(item: QueueImage, error: unknown) {
    item.error = error instanceof Error ? error.message : '操作失败，请重试'
    item.state = 'failed'
    if (error instanceof StudioApiError && (error.status === 401 || error.code === 'SESSION_CHANGED')) onUnauthorized()
  }

  async function save(item: QueueImage, tags: Omit<Publication, 'uploadId' | 'title'>) {
    if (busyStates.includes(item.state) || item.state === 'invalid' || item.state === 'published') return
    const title = item.title.trim()
    if (!title) {
      item.error = '请填写作品标题'
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    item.controller = controller
    item.error = ''
    try {
      if (!item.publication) {
        item.state = 'uploading'
        const record = await reserveStudioUpload(item.file, item.key, signal)
        if (signal.aborted) return
        item.uploadId = record.id
        if (record.status !== 'ready') {
          item.progress = 0
          await uploadStudioImage(record.id, item.file, signal, (percentage) => { item.progress = percentage })
        }
        if (signal.aborted) return
        item.state = 'ready'
        item.publication = { ...tags, title, uploadId: record.id }
      }
      item.state = 'publishing'
      const work = await publishStudioWork(item.publication, item.key, signal)
      if (signal.aborted) return
      item.state = 'published'
      onPublish(work)
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof StudioApiError && ['UPLOAD_INACTIVE', 'RESOURCE_NOT_FOUND'].includes(error.code)) {
          item.uploadId = undefined
          item.publication = undefined
          item.key = makeRequestKey()
        }
        fail(item, error)
      }
    } finally {
      if (item.controller === controller) item.controller = undefined
    }
  }

  function remove(item: QueueImage) {
    if (item.preview) URL.revokeObjectURL(item.preview)
    items.value = items.value.filter((candidate) => candidate !== item)
  }

  async function cancel(item: QueueImage) {
    if (item.state === 'publishing' || item.state === 'cancelling') return
    item.controller?.abort()
    if (!item.uploadId || item.state === 'published') {
      remove(item)
      return
    }
    item.state = 'cancelling'
    const controller = new AbortController()
    item.controller = controller
    try {
      await cancelStudioUpload(item.uploadId, controller.signal)
      if (!controller.signal.aborted) remove(item)
    } catch (error) {
      if (!controller.signal.aborted) fail(item, error)
    } finally {
      if (item.controller === controller) item.controller = undefined
    }
  }

  function reset() {
    for (const item of items.value) {
      item.controller?.abort()
      if (item.preview) URL.revokeObjectURL(item.preview)
    }
    items.value = []
    notice.value = ''
  }

  return { items, notice, append, save, cancel, reset }
}
