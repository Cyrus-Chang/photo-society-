/**
 * 匹配选项（2026-12-16）
 *
 * 这里只放「选项 + 离线推算」，不保存任何状态、不调用接口。
 * 匹配计算只在后端（ai-classifier/pipeline/matching.py）；前端只负责让用户选：
 * 自己的 MBTI / 星座 / 五行 / 生日，以及希望摄影师（或助理）是 I 人还是 E 人、
 * 喜欢什么样的拍摄沟通风格。匹配分数与理由不回传、不展示。
 */

export const POST_CATEGORIES = [
  '人像写真',
  '情侣',
  '婚纱',
  '古风·汉服',
  '毕业照',
  '城市街拍',
  '旅拍',
  '夜景·灯光',
  '活动·跟拍',
  '商业·产品',
  '亲子·家庭',
  '其他'
] as const

export const CATEGORY_HINTS: Record<string, string> = {
  情侣: '生活感、互动引导为主，对摄影师的沟通和调动能力要求更高',
  婚纱: '正式套系，造型、场地与流程更重'
}

export const COMM_STYLES = ['温和引导', '直接干练', '高能量', '慢热'] as const

export const MBTI_OPTIONS = [
  'INTJ', 'INTP', 'ENTJ', 'ENTP', 'INFJ', 'INFP', 'ENFJ', 'ENFP',
  'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ', 'ISTP', 'ISFP', 'ESTP', 'ESFP'
] as const

export const ZODIAC_SIGNS = [
  '白羊座', '金牛座', '双子座', '巨蟹座', '狮子座', '处女座',
  '天秤座', '天蝎座', '射手座', '摩羯座', '水瓶座', '双鱼座'
] as const

export const WUXING = ['金', '木', '水', '火', '土'] as const

export const IE_OPTIONS = [
  { value: '', label: '不限' },
  { value: 'I', label: 'I 人（偏内向）' },
  { value: 'E', label: 'E 人（偏外向）' }
] as const

export interface MatchFormValue {
  mbti: string
  birthday: string
  zodiac: string
  wuxing: string
  preferIE: string
  preferCommStyle: string
}

export function emptyMatchForm(): MatchFormValue {
  return { mbti: '', birthday: '', zodiac: '', wuxing: '', preferIE: '', preferCommStyle: '' }
}

/** 12 星座起始日：按「月日」找到最后一个不晚于生日的起点。 */
const ZODIAC_STARTS: [number, number, string][] = [
  [1, 20, '水瓶座'],
  [2, 19, '双鱼座'],
  [3, 21, '白羊座'],
  [4, 20, '金牛座'],
  [5, 21, '双子座'],
  [6, 22, '巨蟹座'],
  [7, 23, '狮子座'],
  [8, 23, '处女座'],
  [9, 23, '天秤座'],
  [10, 24, '天蝎座'],
  [11, 23, '射手座'],
  [12, 22, '摩羯座']
]

export function deriveZodiac(birthday: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday)
  if (!match) return ''
  const monthDay = Number(match[2]) * 100 + Number(match[3])
  let sign = '摩羯座'
  for (const [month, day, name] of ZODIAC_STARTS) {
    if (monthDay >= month * 100 + day) sign = name
  }
  return sign
}

/**
 * 年命纳音五行（按公历出生年份；甲子=1984，60 年一循环，每两年共用一个纳音）。
 * 例：1990 庚午 → 路旁土；2026 丙午 → 天河水。用户也可以手改结果。
 */
const NAYIN_ELEMENTS = [
  '金', '火', '木', '土', '金', '火', '水', '土', '金', '木',
  '水', '土', '火', '木', '水', '金', '火', '木', '土', '金',
  '火', '水', '土', '金', '木', '水', '土', '火', '木', '水'
] as const

export function deriveNayinWuxing(birthday: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday)
  if (!match) return ''
  const year = Number(match[1])
  if (!Number.isFinite(year)) return ''
  const cycle = ((year - 4) % 60 + 60) % 60
  return NAYIN_ELEMENTS[Math.floor(cycle / 2)] || ''
}

export function isDateInput(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}
