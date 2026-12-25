import assert from 'node:assert/strict'
import { linkOrder } from '../messages/api'
import { chatReferenceOf, contactBlockReason, inboxBookingRoute, unreadAriaLabel, unreadBadge } from './visitorRules'
import type { WorkReference } from '../../types'

const WORK = { id: 'w-1', title: '回忆里的影剧院' } as unknown as Extract<WorkReference, { status: 'ok' }>['work']

const tests: Array<{ name: string; fn: () => Promise<void> | void }> = []
function test(name: string, fn: () => Promise<void> | void) {
  tests.push({ name, fn })
}

/* ===== 私信权限与原因 ===== */

test('canContact=true 不显示任何阻塞原因', () => {
  assert.equal(contactBlockReason({ viewer: 'member', canContact: true, portfolioPreview: false, ownLocalPortfolio: false }), '')
})

test('未登录 / demo 浏览：提示登录后可私信', () => {
  assert.equal(contactBlockReason({ viewer: 'demo', canContact: false, portfolioPreview: false, ownLocalPortfolio: false }),
    '演示浏览：登录后可向摄影师发起私信')
})

test('作品集预览优先于本人主页与演示提示（未绑定账号不能虚构收件人）', () => {
  assert.equal(contactBlockReason({ viewer: 'member', canContact: false, portfolioPreview: true, ownLocalPortfolio: true }),
    '作品集预览：这位作者暂未开通私信')
})

test('本人主页：说明不能给自己发私信', () => {
  assert.equal(contactBlockReason({ viewer: 'member', canContact: false, portfolioPreview: false, ownLocalPortfolio: true }),
    '这是你自己的主页，不能给自己发私信')
})

test('已登录但作者未开通私信：给出通用原因', () => {
  assert.equal(contactBlockReason({ viewer: 'member', canContact: false, portfolioPreview: false, ownLocalPortfolio: false }),
    '这位摄影师暂未开通私信')
})

test('没有作者数据时不渲染原因（避免加载前闪一条提示）', () => {
  assert.equal(contactBlockReason({ viewer: undefined, canContact: false, portfolioPreview: false, ownLocalPortfolio: false }), '')
})

/* ===== 引用作品 ===== */

test('只有校验通过（valid）且拿到作品时才把引用带进私信抽屉', () => {
  assert.deepEqual(chatReferenceOf('valid', WORK), { status: 'ok', work: WORK })
})

test('校验中 / 失效 / 未选作品都不带引用', () => {
  assert.equal(chatReferenceOf('validating', WORK), undefined)
  assert.equal(chatReferenceOf('invalid', WORK), undefined)
  assert.equal(chatReferenceOf('idle', WORK), undefined)
  assert.equal(chatReferenceOf('valid', null), undefined)
})

/* ===== 私信面板里的「发起约拍邀约」 ===== */

test('对方是摄影师时跳主页并带上引用作品', () => {
  assert.deepEqual(inboxBookingRoute({ id: 'p-1', role: 'photographer' }, 'w-1'),
    { name: 'photographer', params: { id: 'p-1' }, query: { work: 'w-1' } })
})

test('对方是摄影师但没引用作品时不带 work 参数', () => {
  assert.deepEqual(inboxBookingRoute({ id: 'p-1', role: 'photographer' }),
    { name: 'photographer', params: { id: 'p-1' }, query: {} })
})

test('对方是客户或未选中会话时不跳转，不能把客户当摄影师邀约', () => {
  assert.equal(inboxBookingRoute({ id: 'u-9', role: 'client' }, 'w-1'), null)
  assert.equal(inboxBookingRoute(null, 'w-1'), null)
})

/* ===== 铃铛未读 ===== */

test('未读角标：0 不显示，1..99 原样，超过 99 显示 99+', () => {
  assert.equal(unreadBadge(0), '')
  assert.equal(unreadBadge(3), '3')
  assert.equal(unreadBadge(99), '99')
  assert.equal(unreadBadge(100), '99+')
  assert.equal(unreadBadge(12345), '99+')
})

test('未读角标对负数与非数字兜底为不显示', () => {
  assert.equal(unreadBadge(-5), '')
  assert.equal(unreadBadge(Number.NaN), '')
})

test('铃铛读屏文案带未读数', () => {
  assert.equal(unreadAriaLabel(0), '打开私信')
  assert.equal(unreadAriaLabel(3), '打开私信，3 条未读')
  assert.equal(unreadAriaLabel(120), '打开私信，120 条未读')
})

/* ===== 订单关联：只调关联接口，不重新下单 ===== */

interface Call { url: string; method: string; body: unknown }
let calls: Call[] = []
let responder: (call: Call) => Response

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

function installFetch() {
  calls = []
  ;(globalThis as { fetch: unknown }).fetch = async (input: string, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input), method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    }
    calls.push(call)
    return responder(call)
  }
}

test('linkOrder 只 POST /conversations/{id}/orders，且回传同一个 orderId', async () => {
  installFetch()
  responder = () => json({ ok: true, orderId: 'o-1' })
  const result = await linkOrder('c-1', 'o-1')
  assert.equal(result, 'o-1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/v1/conversations/c-1/orders')
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(calls[0].body, { orderId: 'o-1' })
})

test('linkOrder 返回的 orderId 不一致视为失败（避免关联到别的订单）', async () => {
  installFetch()
  responder = () => json({ ok: true, orderId: 'o-other' })
  await assert.rejects(() => linkOrder('c-1', 'o-1'), /订单关联失败/)
})

test('linkOrder 失败后重试仍只调用关联接口，不产生创建订单的请求', async () => {
  installFetch()
  responder = () => json({ detail: '暂时不可用' }, 503)
  await assert.rejects(() => linkOrder('c-1', 'o-1'))
  responder = () => json({ ok: true, orderId: 'o-1' })
  await linkOrder('c-1', 'o-1')
  assert.equal(calls.length, 2)
  assert.ok(calls.every((call) => call.url === '/api/v1/conversations/c-1/orders' && call.method === 'POST'))
})

export async function runTests() {
  const results: Array<{ name: string; error?: unknown }> = []
  for (const { name, fn } of tests) {
    try {
      await fn()
      results.push({ name })
    } catch (error) {
      results.push({ name, error })
    }
  }
  return results
}
