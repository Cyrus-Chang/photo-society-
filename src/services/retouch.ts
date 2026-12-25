import { apiBase } from './api'
import { session } from '../utils/session'

export interface Model { modelKey:string; label:string; mode:string; available:boolean; reason?:string }
export interface Version { modelKey:string; modelVersion:string; reportedVersion?:string; planRevision:number }
export interface Batch {
  version:number
  state:'sent'|'revise'|'accepted'
  note?:string
  items:(Version & {assetId:string; origin:string})[]
}
export interface Project {
  role:'photographer'|'client'
  scope:string|null
  batches:Batch[]
  automatic:Model
  sources:string[]
  references:string[]
}
export interface Plan {
  sourceAssetId:string; groupAssetIds:string[]; referenceAssetIds:string[]
  planId:string; revision:number; goal:string; modelSelection:string; modelKey:string
  modelVersion:string; estimatedCny:number|null; prompt:string; confirmed:boolean
  recipeIds:string[]; preserve:string[]
  referenceAnalysis?: { labels:string[]; count:number; mode:string }
  operations:{type:string; params:Record<string,number>}[]
}
export interface Job extends Version {
  jobId:string; sourceAssetId:string; planId:string; kind:'preview'|'batch'
  resultAssetId:string|null; errorCode:string|null; awaitingImport:boolean
  state:'queued'|'running'|'failed'|'succeeded'|'canceled'
}
export function provenance(v:Version & {origin?:string}) {
  const manual = v.origin === 'manual' || v.modelKey === 'midjourney'
  return 'V' + v.planRevision + ' · ' + (manual ? '手动导入 · ' : '') + v.modelKey + ' / ' + (v.reportedVersion || v.modelVersion)
}

export const deliveryPath = (id:string) => '/orders/' + encodeURIComponent(id) + '/delivery'

// 固定创建组件时的账号，避免切号后旧任务在新会话继续写入。
export function privateApi() {
  const account = session.orderAccountId
  return async function request<T>(path:string, data?:unknown, key?:string):Promise<T> {
    if (!account || session.orderAccountId !== account) throw Error('请重新登录并刷新订单')
    // 旧版本地预览的 /api 代理固定指向原服务。仅该回环实例可选用独立修图服务。
    const companion = import.meta.env.VITE_STUDIO_COMPANION === '1' &&
      location.origin === 'http://127.0.0.1:5173'
    const base = companion ? 'http://127.0.0.1:8188/api/v1' : apiBase
    const response = await fetch(base + path, {
      credentials:companion ? 'include' : 'same-origin',
      method:data === undefined ? 'GET' : 'POST', cache:'no-store',
      headers:{'X-Paishe-Expected-Account':account,
        ...(data instanceof Blob ? {} : {'Content-Type':'application/json'}),
        ...(key ? {'Idempotency-Key':key} : {})},
      body:data instanceof Blob ? data : JSON.stringify(data)
    })
    if (!response.ok) {
      const detail = (await response.json().catch(() => null))?.detail
      throw Error(detail?.message || '请求失败，请重试（' + response.status + '）')
    }
    if (session.orderAccountId !== account) throw Error('登录账号已切换')
    return response.headers.get('content-type')?.startsWith('image/') ? response.blob() as Promise<T> : response.json()
  }
}
export async function download(path:string) {
  const file = await privateApi()<Blob>(path)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = path.split('/').pop() + (file.type === 'image/png' ? '.png' : '.jpg')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
