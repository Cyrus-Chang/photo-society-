import { ApiError, request } from '../../services/api'
import type {
  Conversation,
  ConversationLastMessage,
  ConversationPage,
  ConversationPeer,
  ListMessagesQuery,
  Message,
  MessagePage,
  MessageWork,
  SendMessageInput
} from './types'

const enc = encodeURIComponent
const REQUEST_TIMEOUT = 10_000

const BAD_CONVERSATION = '会话数据返回异常，请重试。'
const BAD_MESSAGE = '消息数据返回异常，请重试。'
const BAD_LIST = '会话列表返回异常，请重试。'
const BAD_UNREAD = '未读计数返回异常，请重试。'

type Rec = Record<string, unknown>
const isRecord = (value: unknown): value is Rec => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const isSeq = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
const isNullableText = (value: unknown): value is string | null => value === null || isText(value)

function isPeer(value: unknown): value is ConversationPeer {
  return isRecord(value) && isText(value.id) && Boolean(value.id) && isText(value.name)
    && (value.avatar === null || value.avatar === undefined || isText(value.avatar))
    && (value.role === 'photographer' || value.role === 'client')
}

function isLastMessage(value: unknown): value is ConversationLastMessage {
  return isRecord(value) && isText(value.id) && isText(value.senderId) && isText(value.text) && isText(value.createdAt)
}

export function isConversation(value: unknown): value is Conversation {
  return isRecord(value) && isText(value.id) && Boolean(value.id) && isText(value.photographerId)
    && isPeer(value.peer) && typeof value.unreadCount === 'number' && Number.isInteger(value.unreadCount) && value.unreadCount >= 0
    && (value.lastMessage === null || value.lastMessage === undefined || isLastMessage(value.lastMessage))
}

function isMessageWork(value: unknown): value is MessageWork {
  return isRecord(value) && isText(value.id) && isText(value.title) && isText(value.imageUrl)
    && typeof value.available === 'boolean'
}

function isMessage(value: unknown, conversationId: string): value is Message {
  return isRecord(value) && isText(value.id) && Boolean(value.id)
    && value.conversationId === conversationId
    && isSeq(value.seq) && value.seq > 0
    && isText(value.senderId) && isText(value.text) && isText(value.createdAt)
    && isNullableText(value.clientMessageId ?? null)
    && (value.work === null || value.work === undefined || isMessageWork(value.work))
}

function normalizeConversation(value: Rec): Conversation {
  return {
    ...(value as unknown as Conversation),
    peer: { ...(value.peer as ConversationPeer), avatar: (value.peer as Rec).avatar as string | null ?? null },
    lastMessage: (value.lastMessage as ConversationLastMessage | null | undefined) ?? null
  }
}

function normalizeMessage(value: Rec): Message {
  return {
    ...(value as unknown as Message),
    clientMessageId: (value.clientMessageId as string | null | undefined) ?? null,
    work: (value.work as MessageWork | null | undefined) ?? null
  }
}

function messageRequest<T>(path: string, init?: RequestInit) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT)
  return request<T>(path, {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  })
}

/** 仅在调用方主动取消时返回 true；超时（TimeoutError）属于可重试失败，不算取消。 */
export function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === 'AbortError'
}

export function messageErrorText(error: unknown, fallback = '消息服务暂时不可用，请稍后重试。'): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return '登录已失效，请重新登录后再试。'
    if (error.status === 403) return '没有权限查看这条会话。'
    if (error.status === 404) return '会话不存在或已被删除。'
    if (error.status === 429) {
      return error.retryAfter > 0 ? `操作太频繁了，请 ${error.retryAfter} 秒后再试。` : '操作太频繁了，请稍后再试。'
    }
    if (error.status >= 500) return fallback
    if (error.message && !/^API \d+$/.test(error.message)) return error.message
    return fallback
  }
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return '请求超时了，请检查网络后重试。'
    if (/failed to fetch|networkerror|load failed/i.test(error.message)) return '网络连接失败，请检查网络后重试。'
    if (error.message) return error.message
  }
  return fallback
}

export async function createConversation(photographerId: string, signal?: AbortSignal): Promise<Conversation> {
  const result = await messageRequest<{ ok?: boolean; conversation?: unknown }>('/conversations', {
    method: 'POST', body: JSON.stringify({ photographerId }), signal
  })
  if (!result?.ok || !isConversation(result.conversation)) throw new Error(BAD_CONVERSATION)
  return normalizeConversation(result.conversation as unknown as Rec)
}

export async function listConversations(cursor?: string, signal?: AbortSignal): Promise<ConversationPage> {
  const suffix = cursor ? `?cursor=${enc(cursor)}` : ''
  const result = await messageRequest<{ ok?: boolean; items?: unknown; nextCursor?: unknown }>(`/conversations${suffix}`, { signal })
  if (!result?.ok || !Array.isArray(result.items) || !result.items.every(isConversation)
      || (result.nextCursor !== null && result.nextCursor !== undefined && !isText(result.nextCursor))) {
    throw new Error(BAD_LIST)
  }
  return {
    items: result.items.map((item) => normalizeConversation(item as unknown as Rec)),
    nextCursor: (result.nextCursor as string | null | undefined) ?? null
  }
}

export async function getConversation(id: string, signal?: AbortSignal): Promise<Conversation> {
  const result = await messageRequest<{ ok?: boolean; conversation?: unknown }>(`/conversations/${enc(id)}`, { signal })
  if (!result?.ok || !isConversation(result.conversation) || result.conversation.id !== id) throw new Error(BAD_CONVERSATION)
  return normalizeConversation(result.conversation as unknown as Rec)
}

export async function listMessages(conversationId: string, query: ListMessagesQuery = {}): Promise<MessagePage> {
  const params = new URLSearchParams()
  if (typeof query.beforeSeq === 'number') params.set('beforeSeq', String(query.beforeSeq))
  if (typeof query.afterSeq === 'number') params.set('afterSeq', String(query.afterSeq))
  const suffix = params.size ? `?${params}` : ''
  const result = await messageRequest<{ ok?: boolean; items?: unknown; hasMore?: unknown }>(
    `/conversations/${enc(conversationId)}/messages${suffix}`, { signal: query.signal }
  )
  if (!result?.ok || !Array.isArray(result.items) || typeof result.hasMore !== 'boolean'
      || !result.items.every((item) => isMessage(item, conversationId))) {
    throw new Error(BAD_MESSAGE)
  }
  const items = result.items.map((item) => normalizeMessage(item as unknown as Rec)).sort((a, b) => a.seq - b.seq)
  return { items, hasMore: result.hasMore }
}

export async function sendMessage(conversationId: string, input: SendMessageInput, signal?: AbortSignal): Promise<Message> {
  const body: Record<string, string> = { clientMessageId: input.clientMessageId, text: input.text }
  if (input.workId) body.workId = input.workId
  const result = await messageRequest<{ ok?: boolean; message?: unknown }>(`/conversations/${enc(conversationId)}/messages`, {
    method: 'POST', body: JSON.stringify(body), signal
  })
  if (!result?.ok || !isMessage(result.message, conversationId)) throw new Error(BAD_MESSAGE)
  return normalizeMessage(result.message as unknown as Rec)
}

export async function markRead(conversationId: string, throughSeq: number, signal?: AbortSignal): Promise<number> {
  const result = await messageRequest<{ ok?: boolean; unreadCount?: unknown }>(`/conversations/${enc(conversationId)}/read`, {
    method: 'PATCH', body: JSON.stringify({ throughSeq }), signal
  })
  if (!result?.ok || typeof result.unreadCount !== 'number' || !Number.isInteger(result.unreadCount) || result.unreadCount < 0) {
    throw new Error(BAD_UNREAD)
  }
  return result.unreadCount
}

export async function getUnreadCount(signal?: AbortSignal): Promise<number> {
  const result = await messageRequest<{ ok?: boolean; unreadCount?: unknown }>('/messages/unread-count', { signal })
  if (!result?.ok || typeof result.unreadCount !== 'number' || !Number.isInteger(result.unreadCount) || result.unreadCount < 0) {
    throw new Error(BAD_UNREAD)
  }
  return result.unreadCount
}

export async function linkOrder(conversationId: string, orderId: string, signal?: AbortSignal): Promise<string> {
  const result = await messageRequest<{ ok?: boolean; orderId?: unknown }>(`/conversations/${enc(conversationId)}/orders`, {
    method: 'POST', body: JSON.stringify({ orderId }), signal
  })
  if (!result?.ok || result.orderId !== orderId) throw new Error('订单关联失败，请重试。')
  return orderId
}

/** 合并服务端返回的消息：按 id 去重，按 seq 升序。 */
export function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  const byId = new Map<string, Message>()
  for (const message of current) byId.set(message.id, message)
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => a.seq - b.seq)
}

export function nextClientMessageId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch { /* 非安全上下文没有 randomUUID，走时间戳兜底 */ }
  return `cm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 生成乐观消息占位用的唯一 id（服务端确认后由真实 id 取代）。 */
export function localMessageId(clientMessageId: string): string {
  return `local:${clientMessageId}`
}
