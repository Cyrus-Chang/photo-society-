/** 仅用于兼容旧书签，个人信息页已改为单页。 */
export type ProfileTabKey = 'basic' | 'photographer' | 'portfolio' | 'personalize'

const PROFILE_TAB_KEYS: ProfileTabKey[] = ['basic', 'photographer', 'portfolio', 'personalize']
export const DEFAULT_PROFILE_TAB: ProfileTabKey = 'basic'

const isTabKey = (value: string): value is ProfileTabKey => (PROFILE_TAB_KEYS as string[]).includes(value)

function normalize(value: unknown): ProfileTabKey | null {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase()
  return isTabKey(key) ? key : null
}

/** 兼容 vue-router 的 query 值（字符串 / 字符串数组 / 缺省）。 */
export function parseProfileTab(value: unknown): ProfileTabKey {
  const candidates = Array.isArray(value) ? value : [value]
  for (const candidate of candidates) {
    const key = normalize(candidate)
    if (key) return key
  }
  return DEFAULT_PROFILE_TAB
}
