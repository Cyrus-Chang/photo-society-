import { shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { DetailResult } from '../types'
import { session } from './session'

export type DetailState<T> = DetailResult<T> | { status: 'loading' }

export function useDetail<T>(
  routeName: 'work' | 'photographer',
  getDetail: (id: string, signal: AbortSignal) => Promise<DetailResult<T>>,
  reset: () => void
) {
  const route = useRoute()
  const state = shallowRef<DetailState<T>>({ status: 'loading' })
  const attempt = shallowRef(0)

  watch(
    [() => route.name, () => route.params.id, () => session.authed, () => session.loginName,
      () => session.since, () => session.orderAccountId, attempt],
    async ([name, id], _, onCleanup) => {
      state.value = { status: 'loading' }
      reset()
      if (name !== routeName || typeof id !== 'string') return

      // 清理函数同步作废旧请求。即使网络层未能取消，它也不能提交结果。
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      await Promise.resolve()
      if (controller.signal.aborted) return
      const result = await getDetail(id, controller.signal)
      if (!controller.signal.aborted) state.value = result
    },
    { immediate: true, flush: 'sync' }
  )

  return { state, retry: () => { attempt.value++ } }
}
