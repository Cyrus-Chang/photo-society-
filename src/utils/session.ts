import { computed, reactive } from 'vue'
import { canonicalName } from './account'

export const sessionAuthEnabled = import.meta.env.VITE_AUTH_MODE === 'session'

export type RoleKey = 'visitor' | 'enthusiast' | 'photographer' | 'creator' | 'studio'

export interface Identity {
  key: RoleKey
  label: string
  hint: string
  entry: string
}

export const identities: Identity[] = [
  { key: 'visitor', label: '影像体验者', hint: '想被拍，先看作品再约人', entry: '约拍 · 摄影师推荐' },
  { key: 'enthusiast', label: '摄影爱好者', hint: '想拍别人，也想找人一起拍', entry: '作品流 · 约拍 · 搭子' },
  { key: 'photographer', label: '摄影师', hint: '开放档期，接单，管理作品', entry: '工作台 · 接单' },
  { key: 'creator', label: '主题创作者 / 拍摄搭档', hint: '分享主题想法，寻找拍摄同好', entry: '主题共创 · 搭子匹配' },
  { key: 'studio', label: '照相馆 / 写真馆入驻', hint: '展示门店与作品，寻找拍摄客户', entry: '门店 · 作品展示' }
]

interface SessionState {
  authed: boolean
  name: string
  loginName: string
  orderAccountId: string
  photographerId: string
  role: RoleKey | ''
  since: number
  /** MBTI：登录/注册后第一次填资料时可填，用于「搭子匹配」；没填就不参与性格加权 */
  mbti: string
}

const STORAGE_KEY = 'paishe.session.v1'
const roleKey = (id: string) => `paishe.account.role.${id}`

function read(): SessionState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) throw new Error('empty')
    const parsed = JSON.parse(raw) as Partial<SessionState>
    const name = typeof parsed.name === 'string' ? canonicalName(parsed.name) : ''
    return {
      authed: !sessionAuthEnabled && Boolean(parsed.authed),
      // 旧会话里的「小满」跟着账号一起改名成 cyrus，避免刷新后还显示旧称呼
      name,
      loginName: typeof parsed.loginName === 'string' ? canonicalName(parsed.loginName) : name,
      orderAccountId: typeof parsed.orderAccountId === 'string' ? parsed.orderAccountId : '',
      photographerId: typeof parsed.photographerId === 'string' ? parsed.photographerId : '',
      role: (parsed.role as string) === 'partner' ? 'creator' : (parsed.role as RoleKey) || '',
      since: Number(parsed.since) || 0,
      mbti: typeof parsed.mbti === 'string' ? parsed.mbti : ''
    }
  } catch {
    return { authed: false, name: '', loginName: '', orderAccountId: '', photographerId: '', role: '', since: 0, mbti: '' }
  }
}

export const session = reactive<SessionState>(read())

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch {
    /* 隐私模式下忽略，不影响本次会话 */
  }
}

export const isAuthed = computed(() => session.authed)
export const isCertifiedPhotographer = computed(() => Boolean(session.authed && session.orderAccountId && session.photographerId))
export const hasRole = computed(() => Boolean(session.role))
export const roleLabel = computed(() => identities.find((item) => item.key === session.role)?.label ?? '')

export function signIn(name: string, mbti = '', account?: { id: string; photographerId: string | null }) {
  let role: RoleKey | '' = ''
  if (account) {
    try {
      const saved = localStorage.getItem(roleKey(account.id))
      role = identities.find((identity) => identity.key === saved)?.key ?? ''
    } catch { /* 登录不依赖浏览器存储 */ }
  }
  session.authed = true
  session.name = name.trim() || '访客'
  session.loginName = session.name
  session.orderAccountId = account?.id ?? ''
  session.photographerId = account?.photographerId ?? ''
  session.role = role
  session.since = Date.now()
  session.mbti = mbti
  if (!mbti && account) {
    try { session.mbti = localStorage.getItem('paishe.mbti.' + account.id) || '' } catch { /* 本机存储不可用 */ }
  }
  persist()
}

export function resumeSession(account: { id: string; name: string; photographerId: string | null }) {
  if (session.orderAccountId !== account.id) {
    signIn(account.name, '', account)
    return
  }
  session.loginName = account.name
  session.photographerId = account.photographerId ?? ''
  session.authed = true
  if (session.role) chooseRole(session.role)
  else persist()
}

/** 资料页改「显示称呼」用；只改当前会话里的展示名，密码登录的账号名仍以手机号为准 */
export function setName(name: string) {
  session.name = name.trim() || '访客'
  persist()
}

export function chooseRole(role: RoleKey) {
  session.role = role
  if (session.orderAccountId) {
    try { localStorage.setItem(roleKey(session.orderAccountId), role) } catch { /* 仍可在当前会话使用 */ }
  }
  persist()
}

/** 首次填资料时补 MBTI；传空字符串表示「先不填」，之后还能在资料里改 */
export function setMbti(mbti: string) {
  session.mbti = mbti.trim().toUpperCase()
  if (session.orderAccountId) {
    try { localStorage.setItem('paishe.mbti.' + session.orderAccountId, session.mbti) } catch { /* 仍在本次会话可用 */ }
  }
  persist()
}

export function signOut() {
  session.authed = false
  session.name = ''
  session.loginName = ''
  session.orderAccountId = ''
  session.photographerId = ''
  session.role = ''
  session.since = 0
  session.mbti = ''
  persist()
}
