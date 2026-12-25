import type { Router } from 'vue-router'
import type { WorksResult } from '../services/api'
import { discoverReturnPath } from './discoverBudget'

const RETURN_KEY = 'psDiscoverReturn'
interface DiscoverReturn {
  workId: string
  top: number
  showElsewhere: boolean
  sidebarOpen: boolean
}
let cached: { snapshot: DiscoverReturn; searchKey: string; result?: WorksResult } | undefined

export function rememberDiscoverReturn(snapshot: DiscoverReturn, searchKey: string, result?: WorksResult) {
  const key = (window.history.state?.[RETURN_KEY] as number | undefined) ?? performance.now()
  window.history.replaceState({ ...window.history.state, [RETURN_KEY]: key }, '')
  cached = { snapshot, searchKey: searchKey + ':' + key, result }
}

export function takeDiscoverReturn(searchKey: string) {
  const key = window.history.state?.[RETURN_KEY]
  if (!cached || cached.searchKey !== searchKey + ':' + key) return
  return cached
}

export function hasDiscoverHistory() {
  const back: unknown = window.history.state?.back
  return typeof back === 'string' && back === discoverReturnPath(back)
}

export function returnToDiscover(router: Router, value: unknown) {
  if (hasDiscoverHistory()) router.back()
  else void router.push(discoverReturnPath(value))
}
