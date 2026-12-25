import assert from 'node:assert/strict'
import {
  createConversation,
  getConversation,
  getUnreadCount,
  linkOrder,
  listConversations,
  listMessages,
  markRead,
  mergeMessages,
  messageErrorText,
  nextClientMessageId,
  sendMessage
} from './api'
import { createPoller, setUnreadCount, useInbox } from './useInbox'
import { session } from '../../utils/session'
import type { Conversation, Message } from './types'

/* ===== 测试专用响应构造 ===== */
const PEER = { id: 'p-1', name: '林溪', avatar: null, role: 'photographer' }
const CONVERSATION: Conversation = {
  id: 'c-1', photographerId: 'p-1', peer: PEER as Conversation['peer'], unreadCount: 2,
  lastMessage: { id: 'm-1', senderId: 'p-1', text: '在的', createdAt: '2026-12-24T10:00:00+08:00' }
}
const MESSAGE: Message = {
  id: 'm-1', conversationId: 'c-1', seq: 1, senderId: 'p-1', text: '在的',
  createdAt: '2026-12-24T10:00:00+08:00', clientMessageId: null, work: null
}

interface Call { url: string; method: string; body: unknown; signal?: AbortSignal }

let calls: Call[] = []
let responder: (call: Call) => Promise<Response> | Response

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

function installFetch() {
  calls = []
  ;(globalThis as { fetch: unknown }).fetch = async (input: string, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
      signal: init.signal ?? undefined
    }
    calls.push(call)
    return responder(call)
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const tests: Array<{ name: string; fn: () => Promise<void> | void }> = []
function test(name: string, fn: () => Promise<void> | void) {
  tests.push({ name, fn })
}

/* ===== api.ts ===== */

test('createConversation POST /conversations 并返回会话', async () => {
  responder = () => json({ ok: true, conversation: CONVERSATION })
  const conversation = await createConversation('p-1')
  assert.equal(calls[0].url, '/api/v1/conversations')
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(calls[0].body, { photographerId: 'p-1' })
  assert.equal(conversation.id, 'c-1')
  assert.equal(conversation.peer.name, '林溪')
})

test('getConversation 对路径参数编码', async () => {
  responder = () => json({ ok: true, conversation: { ...CONVERSATION, id: 'c/1 2' } })
  const conversation = await getConversation('c/1 2')
  assert.equal(calls[0].url, '/api/v1/conversations/c%2F1%202')
  assert.equal(conversation.id, 'c/1 2')
})

test('getConversation 返回别的会话 id 视为异常', async () => {
  responder = () => json({ ok: true, conversation: CONVERSATION })
  await assert.rejects(() => getConversation('c-other'), /会话数据返回异常/)
})

test('listConversations 带 cursor 编码并校验 nextCursor', async () => {
  responder = () => json({ ok: true, items: [CONVERSATION], nextCursor: 'cur/2' })
  const page = await listConversations('cur/1')
  assert.equal(calls[0].url, '/api/v1/conversations?cursor=cur%2F1')
  assert.equal(page.items.length, 1)
  assert.equal(page.nextCursor, 'cur/2')

  responder = () => json({ ok: true, items: [CONVERSATION], nextCursor: 5 })
  await assert.rejects(() => listConversations(), /会话列表返回异常/)
})

test('listMessages 按 beforeSeq / afterSeq 拼接查询并升序返回', async () => {
  const second = { ...MESSAGE, id: 'm-2', seq: 2 }
  responder = () => json({ ok: true, items: [second, MESSAGE], hasMore: true })
  const page = await listMessages('c-1', { beforeSeq: 5 })
  assert.equal(calls[0].url, '/api/v1/conversations/c-1/messages?beforeSeq=5')
  assert.deepEqual(page.items.map((m) => m.seq), [1, 2])
  assert.equal(page.hasMore, true)

  await listMessages('c-1', { afterSeq: 9 })
  assert.equal(calls[1].url, '/api/v1/conversations/c-1/messages?afterSeq=9')

  await listMessages('c-1')
  assert.equal(calls[2].url, '/api/v1/conversations/c-1/messages')
})

test('listMessages 拒绝别的会话的消息', async () => {
  responder = () => json({ ok: true, items: [{ ...MESSAGE, conversationId: 'c-2' }], hasMore: false })
  await assert.rejects(() => listMessages('c-1'), /消息数据返回异常/)
})

test('sendMessage 缺省不传 workId，传了才带', async () => {
  responder = () => json({ ok: true, message: MESSAGE })
  await sendMessage('c-1', { clientMessageId: 'cm-1', text: '你好' })
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(calls[0].body, { clientMessageId: 'cm-1', text: '你好' })

  await sendMessage('c-1', { clientMessageId: 'cm-2', text: '看看这张', workId: 'w-1' })
  assert.deepEqual(calls[1].body, { clientMessageId: 'cm-2', text: '看看这张', workId: 'w-1' })
})

test('sendMessage 返回体缺 ok 时报错（慢响应乱序返回也不会被当成功）', async () => {
  responder = () => json({ message: MESSAGE })
  await assert.rejects(() => sendMessage('c-1', { clientMessageId: 'cm-1', text: '你好' }), /消息数据返回异常/)
})

test('markRead PATCH throughSeq 并返回未读数', async () => {
  responder = () => json({ ok: true, unreadCount: 0 })
  const unread = await markRead('c-1', 7)
  assert.equal(calls[0].url, '/api/v1/conversations/c-1/read')
  assert.equal(calls[0].method, 'PATCH')
  assert.deepEqual(calls[0].body, { throughSeq: 7 })
  assert.equal(unread, 0)
})

test('getUnreadCount 与 linkOrder', async () => {
  responder = () => json({ ok: true, unreadCount: 3 })
  assert.equal(await getUnreadCount(), 3)
  assert.equal(calls[0].url, '/api/v1/messages/unread-count')

  responder = () => json({ ok: true, orderId: 'o-1' })
  assert.equal(await linkOrder('c/1', 'o-1'), 'o-1')
  assert.equal(calls[1].url, '/api/v1/conversations/c%2F1/orders')
  assert.deepEqual(calls[1].body, { orderId: 'o-1' })

  responder = () => json({ ok: true, orderId: 'o-2' })
  await assert.rejects(() => linkOrder('c-1', 'o-1'), /订单关联失败/)
})

test('无权限 403 映射为可读提示，业务拒绝透传 detail.message', async () => {
  responder = () => json({ detail: { code: 'FORBIDDEN', message: '不能查看他人的私信' } }, 403)
  const error = await listMessages('c-1').catch((err) => err)
  assert.equal(messageErrorText(error), '没有权限查看这条会话。')

  responder = () => json({ detail: { code: 'REFERENCE_WORK_UNAVAILABLE', message: '这张参考作品已不可用，请重新选择' } }, 409)
  const conflict = await sendMessage('c-1', { clientMessageId: 'cm', text: 'x', workId: 'w-1' }).catch((err) => err)
  assert.equal(messageErrorText(conflict), '这张参考作品已不可用，请重新选择')

  responder = () => json({ detail: 'boom' }, 503)
  const server = await getUnreadCount().catch((err) => err)
  assert.equal(messageErrorText(server), '消息服务暂时不可用，请稍后重试。')
})

test('调用方 abort 会取消请求', async () => {
  responder = (call) => new Promise<Response>((_resolve, reject) => {
    call.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
  })
  const controller = new AbortController()
  const pending = listMessages('c-1', { signal: controller.signal })
  controller.abort()
  await assert.rejects(() => pending, (err: { name?: string }) => err.name === 'AbortError')
})

test('mergeMessages 去重并按 seq 排序', () => {
  const m1 = { ...MESSAGE, id: 'm-1', seq: 1 }
  const m2 = { ...MESSAGE, id: 'm-2', seq: 2 }
  const m3 = { ...MESSAGE, id: 'm-3', seq: 3 }
  const merged = mergeMessages([m2, m1], [m3, { ...m2, text: '改过的' }])
  assert.deepEqual(merged.map((m) => m.id), ['m-1', 'm-2', 'm-3'])
  assert.equal(merged[1].text, '改过的')
  assert.deepEqual(mergeMessages([], []), [])
})

test('nextClientMessageId 每次不同', () => {
  const ids = new Set([nextClientMessageId(), nextClientMessageId(), nextClientMessageId()])
  assert.equal(ids.size, 3)
})

/* ===== useInbox：共享未读计数 ===== */

test('两个 useInbox 消费者共享同一计数，并发 refresh 只发一次请求', async () => {
  session.authed = true
  session.orderAccountId = 'acc-1'
  session.loginName = 'cyrus'
  await sleep(5) // 等切账号 watch 刷完，避免它 reset 掉这次 refresh
  const a = useInbox()
  const b = useInbox()
  responder = async () => { await sleep(20); return json({ ok: true, unreadCount: 4 }) }
  const [ra, rb] = await Promise.all([a.refresh(), b.refresh()])
  assert.equal(ra, true)
  assert.equal(rb, true)
  assert.equal(calls.length, 1)
  assert.equal(a.unreadCount.value, 4)
  assert.equal(b.unreadCount.value, 4)

  setUnreadCount(1)
  assert.equal(b.unreadCount.value, 1)
  a.reset()
  assert.equal(a.unreadCount.value, 0)
})

test('切账号 reset 会中止旧请求并清空未读', async () => {
  session.authed = true
  const handle = useInbox()
  let aborted = false
  responder = (call) => new Promise<Response>((_resolve, reject) => {
    call.signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')) })
  })
  void handle.refresh()
  await sleep(5)
  handle.reset()
  await sleep(5)
  assert.equal(aborted, true)
  assert.equal(handle.unreadCount.value, 0)
})

test('未登录时不请求未读数', async () => {
  session.authed = false
  const handle = useInbox()
  const ok = await handle.refresh()
  assert.equal(ok, false)
  assert.equal(calls.length, 0)
})

/* ===== createPoller：后台暂停、失败退避、refresh 中止旧请求 ===== */

/* 假定时器：SSR 加载器会长时间占住事件循环，真实计时下轮询间隔不可靠，
   这里接管 setTimeout 手动推进时间，把退避与恢复断言成确定值。 */
function withFakeTimers() {
  const realSet = globalThis.setTimeout
  const realClear = globalThis.clearTimeout
  let now = 0
  let seq = 0
  const queue = new Map<number, { at: number; fn: () => void }>()
  ;(globalThis as { setTimeout: unknown }).setTimeout = (fn: () => void, ms = 0) => {
    const id = ++seq
    queue.set(id, { at: now + Math.max(0, ms), fn })
    return id
  }
  ;(globalThis as { clearTimeout: unknown }).clearTimeout = (id: number) => { queue.delete(id) }
  const settle = () => new Promise<void>((resolve) => realSet(resolve, 0))
  async function advance(ms: number) {
    const end = now + ms
    await settle() // 先让刚触发的异步任务跑完、挂上下一次定时器
    for (;;) {
      let nextId = 0
      let next: { at: number; fn: () => void } | null = null
      for (const [id, timer] of queue) {
        if (timer.at <= end && (!next || timer.at < next.at)) { next = timer; nextId = id }
      }
      if (!next) break
      now = next.at
      queue.delete(nextId)
      next.fn()
      await settle()
    }
    now = end
  }
  return {
    advance,
    now: () => now,
    restore() {
      ;(globalThis as { setTimeout: unknown }).setTimeout = realSet
      ;(globalThis as { clearTimeout: unknown }).clearTimeout = realClear
      queue.clear()
    }
  }
}

test('poller 失败按退避拉长间隔', async () => {
  const clock = withFakeTimers()
  try {
    const times: number[] = []
    const poller = createPoller(async () => { times.push(clock.now()); throw new Error('网络错误') }, { interval: 10, maxBackoff: 80 })
    poller.start()
    await clock.advance(100)
    poller.stop()
    // 10 → 20 → 40 退避：0、20、60ms 各一次
    assert.equal(times.length, 3)
    assert.deepEqual(times, [0, 20, 60])
  } finally {
    clock.restore()
  }
})

test('poller 成功后恢复基础间隔', async () => {
  const clock = withFakeTimers()
  try {
    const times: number[] = []
    let fail = true
    const poller = createPoller(async () => { times.push(clock.now()); if (fail) throw new Error('x') }, { interval: 20, maxBackoff: 400 })
    poller.start()
    await clock.advance(40)
    assert.deepEqual(times, [0, 40], '失败后间隔从 20 拉长到 40')
    fail = false
    await clock.advance(200)
    poller.stop()
    // 120ms 成功 → 回到 20ms 间隔，一直推进到 240ms
    assert.deepEqual(times.slice(2), [120, 140, 160, 180, 200, 220, 240])
  } finally {
    clock.restore()
  }
})

test('poller refresh 中止在途请求并立刻重跑', async () => {
  let count = 0
  let aborted = false
  const poller = createPoller((signal) => new Promise<void>((_resolve, reject) => {
    count += 1
    signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')) })
  }), { interval: 1000 })
  poller.start()
  await sleep(5)
  assert.equal(count, 1)
  poller.refresh()
  await sleep(5)
  assert.equal(aborted, true)
  assert.equal(count, 2)
  poller.stop()
})

test('poller 在页面隐藏时暂停，恢复可见后立刻轮询', async () => {
  const listeners: Array<() => void> = []
  const fakeDocument = {
    hidden: false,
    addEventListener: (_event: string, fn: () => void) => { listeners.push(fn) },
    removeEventListener: () => { listeners.length = 0 }
  }
  const previous = (globalThis as { document?: unknown }).document
  ;(globalThis as { document?: unknown }).document = fakeDocument
  try {
    let count = 0
    let aborted = false
    const poller = createPoller((signal) => new Promise<void>((_resolve, reject) => {
      count += 1
      signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')) })
    }), { interval: 10 })
    poller.start()
    await sleep(5)
    assert.equal(count, 1)

    fakeDocument.hidden = true
    listeners.forEach((fn) => fn())
    await sleep(30)
    assert.equal(count, 1, '隐藏期间不应继续轮询')
    assert.equal(aborted, true, '隐藏时应中止在途请求')

    fakeDocument.hidden = false
    listeners.forEach((fn) => fn())
    await sleep(5)
    assert.equal(count, 2, '恢复可见后应立刻轮询一次')
    poller.stop()
  } finally {
    ;(globalThis as { document?: unknown }).document = previous
  }
})

/* ===== 运行入口 ===== */

export async function runTests(): Promise<Array<{ name: string; error?: unknown }>> {
  const results: Array<{ name: string; error?: unknown }> = []
  for (const { name, fn } of tests) {
    installFetch()
    try {
      await fn()
      results.push({ name })
    } catch (error) {
      results.push({ name, error })
    }
  }
  return results
}
