import { ref, watch, type Ref } from 'vue'
import { getStudio, patchPhotographer, StudioApiError } from '../../services/studio'
import type { StudioData, StudioProfile, StudioWork } from '../../services/studio'
import type { WorkCard } from '../../types'
import { isCertifiedPhotographer, session } from '../../utils/session'
import { hideStudioWork } from './studioWorks'

export type StudioState = 'idle' | 'loading' | 'ready' | 'failed'

export interface PhotographerStudioOptions {
  onUnauthorized?: () => void
  source?: Ref<StudioData | undefined>
}

const MAX_DEVICES = 12

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

function isUnauthorized(error: unknown) {
  return error instanceof StudioApiError && (error.status === 401 || error.code === 'SESSION_CHANGED')
}

/** 5xx 与网络中断都算「结果未知」：读回工作台对账，而不是猜保存成了没有。 */
function isAmbiguous(error: unknown) {
  return !(error instanceof StudioApiError) || error.status >= 500
}

/**
 * 个人作品集和工作台摄影师资料的数据源。
 * 只有已认证摄影师（session.photographerId 存在）才会请求 /me/studio；
 * 未认证用户保持 idle，页面展示认证入口。
 */
export function usePhotographerStudio(options: PhotographerStudioOptions = {}) {
  const studio = options.source ?? ref<StudioData>()
  const state = ref<StudioState>('idle')
  const error = ref('')
  const actionError = ref('')
  const notice = ref('')
  const saving = ref(false)
  const hiding = ref(false)

  let loadVersion = 0

  function reset() {
    loadVersion += 1
    if (!options.source) studio.value = undefined
    state.value = 'idle'
    error.value = ''
    actionError.value = ''
    notice.value = ''
  }

  async function load(quiet = false) {
    if (!isCertifiedPhotographer.value) return
    const version = ++loadVersion
    if (!quiet) {
      state.value = 'loading'
      error.value = ''
    }
    try {
      const data = await getStudio()
      if (version !== loadVersion) return
      studio.value = data
      state.value = 'ready'
      error.value = ''
    } catch (cause) {
      if (version !== loadVersion) return
      if (isUnauthorized(cause)) {
        options.onUnauthorized?.()
        return
      }
      if (quiet) return
      state.value = 'failed'
      error.value = messageOf(cause, '暂时无法读取摄影师资料，请稍后重试。')
    }
  }

  async function patchProfile(changes: Partial<Pick<StudioProfile, 'city' | 'devices' | 'acceptingBookings'>>) {
    if (!studio.value) return false
    saving.value = true
    actionError.value = ''
    notice.value = ''
    try {
      const photographer = await patchPhotographer(changes)
      if (studio.value) studio.value = { ...studio.value, photographer: { ...studio.value.photographer, ...photographer } }
      notice.value = '已保存。'
      return true
    } catch (cause) {
      if (isUnauthorized(cause)) options.onUnauthorized?.()
      const message = messageOf(cause, '保存失败，请重试。')
      if (!isUnauthorized(cause) && isAmbiguous(cause)) {
        try {
          const data = await getStudio()
          studio.value = data
        } catch {
          actionError.value = '暂时无法确认保存结果，请刷新重试。'
          return false
        }
      }
      actionError.value = message
      return false
    } finally {
      saving.value = false
    }
  }

  function saveCity(city: string) {
    const value = String(city ?? '').trim()
    if (!value || !studio.value) return Promise.resolve(false)
    return patchProfile({ city: value })
  }

  function addDevice(value: string) {
    const name = String(value ?? '').trim()
    if (!name || !studio.value) return Promise.resolve(false)
    const devices = studio.value.photographer?.devices ?? []
    if (devices.includes(name)) return Promise.resolve(false)
    if (devices.length >= MAX_DEVICES) {
      actionError.value = `常用设备最多 ${MAX_DEVICES} 台，请先移除一台。`
      return Promise.resolve(false)
    }
    return patchProfile({ devices: [...devices, name] })
  }

  function removeDevice(device: string) {
    if (!studio.value) return Promise.resolve(false)
    const devices = (studio.value.photographer?.devices ?? []).filter((item) => item !== device)
    return patchProfile({ devices })
  }

  async function hideWork(work: Pick<WorkCard, 'id'> & { title?: string }) {
    if (!work?.id) return false
    hiding.value = true
    actionError.value = ''
    notice.value = ''
    try {
      await hideStudioWork(work.id)
    } catch (cause) {
      if (isUnauthorized(cause)) options.onUnauthorized?.()
      actionError.value = messageOf(cause, '下架失败，请重试。')
      return false
    } finally {
      hiding.value = false
    }
    if (studio.value) {
      studio.value = { ...studio.value, portfolio: studio.value.portfolio.filter((item) => item.id !== work.id) }
    }
    notice.value = `已下架《${work.title || '该作品'}》。`
    return true
  }

  function addWork(work: StudioWork | WorkCard) {
    if (!work?.id || !studio.value) return
    if (studio.value.portfolio.some((item) => item.id === work.id)) return
    studio.value = { ...studio.value, portfolio: [work as StudioWork, ...studio.value.portfolio] }
  }

  const stopWatch = watch(
    [() => session.authed, () => session.orderAccountId, () => session.photographerId],
    () => {
      reset()
      if (!options.source) void load()
    },
    { immediate: true }
  )

  // 办公页共用已加载的档案，避免重复请求和保存后回显旧值。
  const stopSource = options.source && watch(options.source, (value) => {
    state.value = value ? 'ready' : 'loading'
  }, { immediate: true })

  function stop() {
    stopSource?.()
    stopWatch()
  }

  return {
    studio, state, error, actionError, notice, saving, hiding,
    load, saveCity, addDevice, removeDevice, hideWork, addWork, reset, stop
  }
}

export type PhotographerStudioStore = ReturnType<typeof usePhotographerStudio>
