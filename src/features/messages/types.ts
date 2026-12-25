/** 私信域类型。与 A1 后端 /api/v1/conversations 系列接口共用同一 JSON 结构。 */

export type ConversationRole = 'photographer' | 'client'

export interface ConversationPeer {
  id: string
  name: string
  avatar: string | null
  role: ConversationRole
}

export interface ConversationLastMessage {
  id: string
  senderId: string
  text: string
  createdAt: string
}

export interface Conversation {
  id: string
  photographerId: string
  peer: ConversationPeer
  unreadCount: number
  lastMessage: ConversationLastMessage | null
}

export interface ConversationPage {
  items: Conversation[]
  nextCursor: string | null
}

/** 消息里附带的待咨询作品；available=false 时界面必须隐藏标题和图片。 */
export interface MessageWork {
  id: string
  title: string
  imageUrl: string
  available: boolean
}

export interface Message {
  id: string
  conversationId: string
  seq: number
  senderId: string
  text: string
  createdAt: string
  clientMessageId: string | null
  work: MessageWork | null
}

export interface MessagePage {
  items: Message[]
  hasMore: boolean
}

export interface SendMessageInput {
  clientMessageId: string
  text: string
  workId?: string
}

export interface ListMessagesQuery {
  beforeSeq?: number
  afterSeq?: number
  signal?: AbortSignal
}
