import type { WorkReference } from '../../types'
import type { ConversationPeer } from '../messages/types'

/**
 * 访客体验窗口的纯规则：把「能不能私聊 / 为什么不能」「引用哪张作品」「铃铛未读文案」「会话里点约拍去哪」
 * 从组件里抽出来，便于在 node:test 里直接验证；组件只负责渲染。
 */

export interface ContactGate {
  viewer?: string
  canContact: boolean
  /** 作品集预览（未绑定账号的作者）：不能虚构收件人 */
  portfolioPreview: boolean
  /** 正在看自己的主页 */
  ownLocalPortfolio: boolean
}

/** 后端对 canContact / canBook 分别授权；不能私聊时必须说清原因，避免用户以为按钮丢了。 */
export function contactBlockReason(input: ContactGate): string {
  if (!input.viewer || input.canContact) return ''
  if (input.portfolioPreview) return '作品集预览：这位作者暂未开通私信'
  if (input.ownLocalPortfolio) return '这是你自己的主页，不能给自己发私信'
  if (input.viewer === 'demo') return '演示浏览：登录后可向摄影师发起私信'
  return '这位摄影师暂未开通私信'
}

/** 私信抽屉只携带已经校验通过的参考作品；校验中 / 失效时不带引用，避免把没核实的作品发出去。 */
export function chatReferenceOf(
  referenceState: string,
  work: Extract<WorkReference, { status: 'ok' }>['work'] | null | undefined
): WorkReference | undefined {
  return referenceState === 'valid' && work ? { status: 'ok', work } : undefined
}

/** 私信面板里「发起约拍邀约」：只有对方确实是摄影师才跳转；客户不能被当成摄影师邀约。 */
export function inboxBookingRoute(peer: Pick<ConversationPeer, 'id' | 'role'> | null | undefined, workId?: string) {
  if (!peer || peer.role !== 'photographer' || !peer.id) return null
  return {
    name: 'photographer' as const,
    params: { id: peer.id },
    query: workId ? { work: workId } : {}
  }
}

/** 顶栏 / 移动端铃铛角标：>99 显示 99+，0 不显示。 */
export function unreadBadge(count: number): string {
  const value = Math.max(0, Math.floor(Number(count) || 0))
  if (value <= 0) return ''
  return value > 99 ? '99+' : String(value)
}

export function unreadAriaLabel(count: number): string {
  const value = Math.max(0, Math.floor(Number(count) || 0))
  return value > 0 ? `打开私信，${value} 条未读` : '打开私信'
}
