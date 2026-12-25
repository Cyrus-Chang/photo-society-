/**
 * 作品下架（DELETE /me/works/{id} → 204）的接口层回归。
 * 跑法：node --test src/features/profile/__tests__/studioWorks.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule, installBrowserStubs, installFetchStub, respond } from './bundle.mjs'

installBrowserStubs()

async function load() {
  return loadModule(`
    export { hideStudioWork } from './src/features/profile/studioWorks.ts'
    export { session } from './src/utils/session.ts'
    export { ApiError } from './src/services/api.ts'
  `)
}

test('DELETE /me/works/{id}：编码 id、带期望账号头，204 视为成功', async () => {
  const { hideStudioWork, session } = await load()
  session.orderAccountId = 'acc-1'
  const calls = installFetchStub({
    'DELETE /me/works/wk%2F1': () => respond(204, null)
  })
  await hideStudioWork('wk/1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'DELETE')
  assert.equal(calls[0].path, '/me/works/wk%2F1')
  assert.equal(calls[0].headers['X-Paishe-Expected-Account'], 'acc-1')
})

test('下架失败：404 业务错误取出 code 与 message', async () => {
  const { hideStudioWork, session, ApiError } = await load()
  session.orderAccountId = 'acc-1'
  installFetchStub({
    'DELETE /me/works/wk-404': () => respond(404, { detail: { code: 'RESOURCE_NOT_FOUND', message: '未找到该内容。' } })
  })
  await assert.rejects(hideStudioWork('wk-404'), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 404)
    assert.equal(error.code, 'RESOURCE_NOT_FOUND')
    assert.equal(error.message, '未找到该内容。')
    return true
  })
})

test('下架失败：401 / SESSION_CHANGED 原样抛出，交给调用方登出', async () => {
  const { hideStudioWork, session, ApiError } = await load()
  session.orderAccountId = 'acc-1'
  installFetchStub({
    'DELETE /me/works/wk-401': () => respond(401, { detail: { code: 'SESSION_CHANGED', message: '登录状态已变化，请重新登录。' } })
  })
  await assert.rejects(hideStudioWork('wk-401'), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 401)
    assert.equal(error.code, 'SESSION_CHANGED')
    return true
  })
})

test('下架失败：非 JSON 错误体按状态码兜底；网络中断原样抛出', async () => {
  const { hideStudioWork, session, ApiError } = await load()
  session.orderAccountId = 'acc-1'
  installFetchStub({
    'DELETE /me/works/wk-500': () => ({ __response: new Response('<html>bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }) })
  })
  await assert.rejects(hideStudioWork('wk-500'), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 502)
    assert.equal(error.code, '')
    assert.match(error.message, /502|服务暂不可用/)
    return true
  })
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  await assert.rejects(hideStudioWork('wk-net'), TypeError)
})
