/** 办公页的视图与深链解析：/studio/office?view=overview|messages|schedule|profile，order/project/conversation 深链。 */

export type OfficeView = 'overview' | 'messages' | 'schedule' | 'profile' | 'retouch'

export interface OfficeTab {
  key: Exclude<OfficeView, 'retouch'>
  label: string
}

export const OFFICE_TABS: OfficeTab[] = [
  { key: 'overview', label: 'Agent 工作台' },
  { key: 'messages', label: '客户私信' },
  { key: 'schedule', label: '日程与档期' },
  { key: 'profile', label: '摄影师资料' }
]

const VIEW_KEYS = new Set<OfficeView>(['overview', 'messages', 'schedule', 'profile', 'retouch'])

function first(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value
  return typeof raw === 'string' ? raw.trim() : ''
}

/** 解析视图：带 order/project 深链时一律进修图台；带 conversation 且无 view 时进私信。 */
export function parseOfficeView(query: Record<string, unknown>): OfficeView {
  if (first(query.order) || first(query.project)) return 'retouch'
  const view = first(query.view) as OfficeView
  if (VIEW_KEYS.has(view) && view !== 'retouch') return view
  if (first(query.conversation)) return 'messages'
  return 'overview'
}

export interface OfficeQuery {
  view?: OfficeView
  conversation?: string
  order?: string
  project?: string
}

/** 构造跳转 query：未提供的字段不写入，保持地址干净；总览不写 view。 */
export function officeQuery(input: OfficeQuery): Record<string, string> {
  const q: Record<string, string> = {}
  if (input.conversation) q.conversation = input.conversation
  if (input.order) q.order = input.order
  if (input.project) q.project = input.project
  if (input.view && input.view !== 'overview' && !q.order && !q.project) q.view = input.view
  return q
}

export function officeLocation(input: OfficeQuery) {
  return { name: 'studio-office', query: officeQuery(input) }
}

export function firstString(value: unknown): string {
  return first(value)
}
