/**
 * 审美画像的本机存储（2026-12-17，任务 11 第二轮：账号隔离）
 *
 * 隐私与隔离口径：
 * - 默认**不持久化参考原图**：图片本体（File / dataURL / objectURL）永远不进
 *   localStorage；落盘的只有派生特征（512 CLIP + 24 color24 数值）与勾选标签，
 *   且必须用户明确同意（consent）后才写。
 * - **按稳定内部账号 ID 隔离**：存储键 `paishe.taste.v1.<orderAccountId>`。
 *   匿名（未登录）默认纯内存，退出/换号立即清空内存、预览与对象 URL。
 * - 旧版无主固定键 `paishe.taste.v1` 的记录**不自动归给下一个账号**：
 *   界面提示，由用户显式「归入本账号」或「删除」，未决断前不删除。
 * - 换号会递增 epoch：页面发起的 embed / classify / recommend 请求在响应
 *   回来时比对 epoch，对不上即拒收，防止旧账号结果渲染到新账号界面上。
 * - 多标签页：监听 storage 事件，别页删除或更新画像时本页同步重载。
 *
 * 服务端始终无状态（recommend 只收数值特征），跨用户隔离由「不落服务端 +
 * 本机按账号分键」共同保证。
 */
import { reactive, ref, watch } from 'vue'
import type { TasteFacets, TasteImagePayload } from '../services/api'
import { session } from './session'

export type TasteDecision = 'like' | 'exclude'

export interface TasteImageItem {
  id: string
  /** 536 维派生特征：前 512 CLIP + 后 24 color24（与后端 serve.build_inputs 同构） */
  vec: number[]
  decision: TasteDecision
  facets: TasteFacets
  /** 构图想法的文字记录——现有特征不理解构图，只作为不确定项展示 */
  compositionNote: string
  /** AI 识别出的风格/影调中文名（来自 /ai/classify），供界面预填勾选 */
  aiStyle: string[]
  aiTone: string[]
  /** 会话内预览用的 objectURL，刻意不参与持久化，换号即 revoke */
  preview: string
  fileName: string
}

interface TasteState {
  items: TasteImageItem[]
  /** 当前账号是否明确同意把画像（派生特征）保存到本机 */
  consent: boolean
  savedAt: number
}

/** 旧版无主固定键（第二轮起只读不写，等待用户认领或删除） */
const LEGACY_KEY = 'paishe.taste.v1'
const ownerKey = (id: string) => `${LEGACY_KEY}.${id}`

let owner = ''
let epoch = 0
const legacyPending = ref(false)

function emptyState(): TasteState {
  return { items: [], consent: false, savedAt: 0 }
}

/** 从存储里读回来的条目一律剥掉 preview：原图不落盘，重开只有特征。 */
function sanitize(raw: unknown): TasteImageItem[] {
  if (!Array.isArray(raw)) return []
  const out: TasteImageItem[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Partial<TasteImageItem>
    if (!Array.isArray(item.vec) || item.vec.length !== 536) continue
    if (item.decision !== 'like' && item.decision !== 'exclude') continue
    const facets = item.facets
    out.push({
      id: String(item.id || `t-${out.length}`),
      vec: item.vec.map(Number),
      decision: item.decision,
      facets: {
        tone: Array.isArray(facets?.tone) ? facets.tone.map(String) : [],
        mood: Array.isArray(facets?.mood) ? facets.mood.map(String) : [],
        composition: Array.isArray(facets?.composition) ? facets.composition.map(String) : []
      },
      compositionNote: typeof item.compositionNote === 'string' ? item.compositionNote : '',
      aiStyle: Array.isArray(item.aiStyle) ? item.aiStyle.map(String) : [],
      aiTone: Array.isArray(item.aiTone) ? item.aiTone.map(String) : [],
      preview: '',
      fileName: typeof item.fileName === 'string' ? item.fileName : ''
    })
  }
  return out
}

function readKey(key: string): TasteState | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<TasteState>
    const items = sanitize(parsed.items)
    // 存储里出现即代表当时同意过；恢复后 consent 保持开启。
    return { items, consent: items.length > 0, savedAt: Number(parsed.savedAt) || 0 }
  } catch {
    return null
  }
}

export const taste = reactive<TasteState>(emptyState())

function checkLegacy() {
  try {
    legacyPending.value = localStorage.getItem(LEGACY_KEY) !== null
  } catch {
    legacyPending.value = false
  }
}

function revokeAll() {
  for (const item of taste.items) if (item.preview) URL.revokeObjectURL(item.preview)
}

/** 换号：立即清空内存 / 预览 / 结果归属，再加载新账号自己的存储。 */
function switchOwner(next: string) {
  if (next === owner) return
  revokeAll()
  Object.assign(taste, emptyState())
  owner = next
  epoch += 1
  if (owner) {
    const saved = readKey(ownerKey(owner))
    if (saved) Object.assign(taste, saved)
  }
  checkLegacy()
}

watch(() => session.orderAccountId, (id) => switchOwner(String(id || '')))
switchOwner(String(session.orderAccountId || ''))

/** 当前画像归属的内部账号 ID；匿名是空串。 */
export function tasteOwner(): string {
  return owner
}

/** 换号即递增；异步请求回来时比对，不一致说明人已换，结果必须丢弃。 */
export function tasteEpoch(): number {
  return epoch
}

function persist() {
  checkLegacy()
  if (!owner) return // 匿名画像只在内存，不落盘
  const key = ownerKey(owner)
  if (!taste.consent) {
    try { localStorage.removeItem(key) } catch { /* 隐私模式无所谓 */ }
    taste.savedAt = 0
    return
  }
  try {
    const payload = {
      items: taste.items.map(({ preview, ...rest }) => rest),
      savedAt: Date.now()
    }
    localStorage.setItem(key, JSON.stringify(payload))
    taste.savedAt = payload.savedAt
  } catch { /* 写不进去不影响本次会话，内存画像照常可用 */ }
}

// consent 开关联动：打开即保存，关闭即删除本账号已存画像（支持撤销授权）。
watch(() => taste.consent, (on) => { if (!on) { revokeAll(); taste.items = [] } persist() })

export function saveTaste() {
  persist()
}

export function addTasteImage(item: Omit<TasteImageItem, 'id'>): string {
  const id = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  taste.items.push({ id, ...item })
  if (taste.consent) persist()
  return id
}

export function removeTasteImage(id: string) {
  const index = taste.items.findIndex((item) => item.id === id)
  if (index >= 0) {
    const [gone] = taste.items.splice(index, 1)
    if (gone.preview) URL.revokeObjectURL(gone.preview)
    if (taste.consent) persist()
  }
}

/** 清空全部：画像条目与本账号存储一起清。 */
export function clearTaste() {
  revokeAll()
  taste.items = []
  taste.consent = false
  taste.savedAt = 0
  if (owner) {
    try { localStorage.removeItem(ownerKey(owner)) } catch { /* 同上 */ }
  }
}

/** 是否存在旧版无主画像记录等待用户决断（不自动归属、不自动删除）。 */
export function pendingLegacyTaste(): boolean {
  return legacyPending.value
}

/** 用户显式认领：旧记录并入当前账号。认领即表示同意继续保存在本账号键下；
 *  匿名认领只进内存。旧键随即移除——这是用户授权的迁移，不是自动归属。 */
export function adoptLegacyTaste() {
  const saved = readKey(LEGACY_KEY)
  try { localStorage.removeItem(LEGACY_KEY) } catch { /* 删不掉也继续 */ }
  if (saved) {
    const known = new Set(taste.items.map((item) => item.id))
    for (const item of saved.items) if (!known.has(item.id)) taste.items.push(item)
    if (saved.items.length) taste.consent = true
  }
  legacyPending.value = false
  persist()
}

/** 用户显式删除旧无主记录。 */
export function discardLegacyTaste() {
  try { localStorage.removeItem(LEGACY_KEY) } catch { /* 同上 */ }
  legacyPending.value = false
}

export function tasteLikes(): TasteImageItem[] {
  return taste.items.filter((item) => item.decision === 'like')
}

export function tasteExcludes(): TasteImageItem[] {
  return taste.items.filter((item) => item.decision === 'exclude')
}

/** 发给后端的载荷：只有向量与勾选，没有任何图片数据。 */
export function tastePayload(items: TasteImageItem[]): TasteImagePayload[] {
  return items.map((item) => ({
    vec: item.vec,
    facets: item.facets,
    label: item.fileName || item.id
  }))
}

export function hasTasteProfile(): boolean {
  return tasteLikes().length > 0
}

// 多标签页：别页写/删本账号键时重载，避免旧数据继续参与推荐。
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (!owner || event.key !== ownerKey(owner)) return
    revokeAll()
    const saved = event.newValue === null ? null : readKey(ownerKey(owner))
    Object.assign(taste, saved ?? emptyState())
  })
}
