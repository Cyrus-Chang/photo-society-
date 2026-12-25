/**
 * 客户匹配资料的本机读写（2026-12-16）
 *
 * 前端只负责「选」：MBTI 存在登录会话里（session.ts），
 * 生日 / 星座 / 五行 / 对摄影师的 I·E 与沟通风格偏好存在本机 profile 里。
 * 需要匹配时把这些值随请求发给后端，由后端排序；结果里不回传匹配分。
 */
import { profile, saveProfile } from './profile'
import { session, setMbti } from './session'
import { deriveNayinWuxing, deriveZodiac, emptyMatchForm, type MatchFormValue } from './matchOptions'

export interface MatchProfileInput {
  mbti: string
  zodiac: string
  wuxing: string
  preferIE: string
  preferCommStyle: string
}

/** 资料页/发帖页共用的初始值：资料里没存过就按生日现算。 */
export function currentMatchForm(): MatchFormValue {
  return {
    ...emptyMatchForm(),
    mbti: session.mbti || '',
    birthday: profile.birthday || '',
    zodiac: profile.zodiac || deriveZodiac(profile.birthday || ''),
    wuxing: profile.wuxing || deriveNayinWuxing(profile.birthday || ''),
    preferIE: profile.preferPhotographerIE || '',
    preferCommStyle: profile.preferCommStyle || ''
  }
}

/** 随 /ai/search 发给后端的匹配输入。 */
export function currentMatchProfile(): MatchProfileInput | undefined {
  if (!profile.matchProfile) return undefined
  const form = currentMatchForm()
  return {
    mbti: form.mbti,
    zodiac: form.zodiac,
    wuxing: form.wuxing,
    preferIE: form.preferIE,
    preferCommStyle: form.preferCommStyle
  }
}

/** 资料页和发帖页的回写：只保存选择，不保存任何匹配结果。 */
export function persistMatchForm(form: MatchFormValue): void {
  setMbti(form.mbti || '')
  saveProfile({
    birthday: form.birthday || '',
    zodiac: form.zodiac || '',
    wuxing: form.wuxing || '',
    preferPhotographerIE: form.preferIE === 'I' || form.preferIE === 'E' ? form.preferIE : '',
    preferCommStyle: form.preferCommStyle || ''
  })
}
