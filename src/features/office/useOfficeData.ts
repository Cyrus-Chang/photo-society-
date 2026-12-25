import { onBeforeUnmount, ref, watch } from 'vue'
import { getOrders } from '../../services/orderApi'
import { StudioApiError, activateStudio, getStudio, patchPhotographer, type StudioData } from '../../services/studio'
import { session, signOut } from '../../utils/session'
import { useRouter } from 'vue-router'
import { mergeById, type OrderWithSlot } from '../schedule/schedule'

/**
 * 办公页数据源：只读聚合 /me/studio 与 /orders（逐页读全量，按账号切换清空并中止旧请求）。
 * 写操作（接单开关、档期）由调用方通过这里暴露的方法执行，失败时回读对账。
 */
export function useOfficeData() {
  const router = useRouter()
  const studio = ref<StudioData>()
  const studioState = ref<'loading' | 'ready' | 'failed' | 'login'>('loading')
  const studioError = ref('')
  const orders = ref<OrderWithSlot[]>([])
  const ordersBusy = ref(false)
  const ordersError = ref('')
  const ordersLoaded = ref(false)
  let generation = 0
  let controller = new AbortController()

  function handleUnauthorized(error: unknown) {
    if (!(error instanceof StudioApiError) || (error.status !== 401 && error.code !== 'SESSION_CHANGED')) return false
    if (session.orderAccountId) signOut()
    const current = router.currentRoute.value
    void router.replace({ name: 'login', query: { redirect: current.name === 'login' ? '/studio/office' : current.fullPath } })
    return true
  }

  const errText = (error: unknown, fallback: string) =>
    error instanceof StudioApiError ? error.message : (error instanceof Error && error.message) || fallback

  async function loadStudio(quiet = false) {
    if (!session.orderAccountId) { studioState.value = 'login'; return }
    const gen = ++generation
    const { signal } = controller
    if (!quiet) studioState.value = 'loading'
    try {
      let result = await getStudio(signal)
      if (signal.aborted || gen !== generation) return
      // 与旧工作台一致：可激活但还没有档案时自动建立摄影师档案（仅首次）
      if (result.canActivate && !result.photographer) {
        await activateStudio(signal)
        if (signal.aborted || gen !== generation) return
        result = await getStudio(signal)
      }
      if (signal.aborted || gen !== generation) return
      studio.value = result
      studioState.value = 'ready'
      studioError.value = ''
    } catch (error) {
      if (signal.aborted || gen !== generation || handleUnauthorized(error)) return
      if (quiet) return
      studioError.value = errText(error, '暂时无法读取工作台，请重试。')
      studioState.value = 'failed'
    }
  }

  async function loadOrders(quiet = false) {
    if (!session.orderAccountId) return
    const gen = generation
    const { signal } = controller
    if (!quiet) ordersBusy.value = true
    ordersError.value = ''
    try {
      let cursor: string | undefined
      let list: OrderWithSlot[] = []
      let guard = 0
      do {
        const page = await getOrders(undefined, cursor, signal)
        if (signal.aborted || gen !== generation) return
        list = mergeById(list, page.items as OrderWithSlot[])
        cursor = page.nextCursor || undefined
      } while (cursor && ++guard < 20)
      orders.value = list
      ordersLoaded.value = true
    } catch (error) {
      if (signal.aborted || gen !== generation || handleUnauthorized(error)) return
      ordersError.value = errText(error, '订单读取失败，请重试。')
    } finally {
      if (!signal.aborted && gen === generation) ordersBusy.value = false
    }
  }

  function reload() {
    generation += 1
    void loadStudio()
    void loadOrders()
  }

  async function setAccepting(value: boolean): Promise<boolean> {
    if (!studio.value?.photographer) return false
    const previous = studio.value.photographer
    studio.value.photographer = { ...previous, acceptingBookings: value }
    try {
      const saved = await patchPhotographer({ acceptingBookings: value }, controller.signal)
      if (!studio.value) return false
      studio.value.photographer = saved
      return true
    } catch (error) {
      if (studio.value) studio.value.photographer = previous
      if (handleUnauthorized(error)) return false
      studioError.value = errText(error, '保存失败，请重试。')
      // 5xx 无法确认是否写入：回读对账
      if (!(error instanceof StudioApiError) || error.status >= 500) await loadStudio(true)
      return false
    }
  }

  function replaceSlot(slot: StudioData['slots'][number]) {
    if (!studio.value) return
    studio.value.slots = [slot, ...studio.value.slots.filter((item) => item.id !== slot.id)]
      .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
  }

  function reset() {
    controller.abort()
    controller = new AbortController()
    generation += 1
    studio.value = undefined
    studioState.value = 'loading'
    studioError.value = ''
    orders.value = []
    ordersError.value = ''
    ordersLoaded.value = false
    ordersBusy.value = false
  }

  watch(() => [session.orderAccountId, session.photographerId], () => {
    reset()
    void loadStudio()
    void loadOrders()
  }, { immediate: true, flush: 'post' })

  onBeforeUnmount(() => { controller.abort() })

  return { studio, studioState, studioError, orders, ordersBusy, ordersError, ordersLoaded,
    loadStudio, loadOrders, reload, setAccepting, replaceSlot, handleUnauthorized, errText }
}
