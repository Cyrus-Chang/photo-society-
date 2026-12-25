/**
 * 摄影师资料 / 作品集状态机（usePhotographerStudio）回归。
 * 跑法：node --test src/features/profile/__tests__/photographerStudio.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule, installBrowserStubs, installFetchStub, respond, tick } from './bundle.mjs'

installBrowserStubs()

async function load() {
  return loadModule(`
    export { usePhotographerStudio } from './src/features/profile/usePhotographerStudio.ts'
    export { session } from './src/utils/session.ts'
  `)
}

async function settle() {
  for (let i = 0; i < 6; i += 1) await tick()
}

function certify(session, account = 'acc-1', photographer = 'ph-1') {
  session.authed = true
  session.orderAccountId = account
  session.photographerId = photographer
}

function work(id, title) {
  return { id, title, imageUrl: `/works/${id}.jpg`, photographerId: 'ph-1', photographerName: '林一' }
}

function studioData(overrides = {}) {
  return {
    photographer: { id: 'ph-1', name: '林一', city: '西安', acceptingBookings: false, timeZone: 'Asia/Shanghai', devices: ['索尼 A7M5'] },
    canActivate: false,
    slots: [],
    portfolio: [work('wk-1', '城墙日落'), work('wk-2', '街角')],
    stats: null,
    ...overrides
  }
}

test('未认证：不请求工作台接口，状态保持 idle', async () => {
  const { usePhotographerStudio, session } = await load()
  const calls = installFetchStub({ 'GET /me/studio': () => studioData() })
  const store = usePhotographerStudio()
  await store.load()
  await settle()
  assert.equal(calls.length, 0)
  assert.equal(store.state.value, 'idle')
  assert.equal(store.studio.value, undefined)
  store.stop()
  session.authed = false
})

test('已认证：自动读取工作台，带期望账号头；读取失败可重试', async () => {
  const { usePhotographerStudio, session } = await load()
  certify(session)
  let fail = true
  const calls = installFetchStub({
    'GET /me/studio': () => fail
      ? respond(503, { detail: { code: 'SERVICE_UNAVAILABLE', message: '服务暂不可用，请稍后重试。' } })
      : studioData()
  })
  const store = usePhotographerStudio()
  await settle()
  assert.equal(calls[0].method, 'GET')
  assert.equal(calls[0].path, '/me/studio')
  assert.equal(calls[0].headers['X-Paishe-Expected-Account'], 'acc-1')
  assert.equal(store.state.value, 'failed')
  assert.equal(store.error.value, '服务暂不可用，请稍后重试。')
  assert.equal(store.studio.value, undefined)

  fail = false
  await store.load()
  assert.equal(store.state.value, 'ready')
  assert.equal(store.error.value, '')
  assert.equal(store.studio.value.photographer.city, '西安')
  assert.deepEqual(store.studio.value.portfolio.map((item) => item.id), ['wk-1', 'wk-2'])
  store.stop()
})

test('常驻城市：保存成功就地更新；空值不发请求', async () => {
  const { usePhotographerStudio, session } = await load()
  certify(session)
  const calls = installFetchStub({
    'GET /me/studio': () => studioData(),
    'PATCH /me/photographer': (call) => ({ ...studioData().photographer, ...call.body })
  })
  const store = usePhotographerStudio()
  await settle()
  const before = calls.length

  assert.equal(await store.saveCity('   '), false)
  assert.equal(calls.length, before, '空城市不发 PATCH')

  assert.equal(await store.saveCity('  成都  '), true)
  const patch = calls.at(-1)
  assert.equal(patch.method, 'PATCH')
  assert.equal(patch.path, '/me/photographer')
  assert.deepEqual(patch.body, { city: '成都' })
  assert.equal(patch.headers['X-Paishe-Expected-Account'], 'acc-1')
  assert.equal(store.studio.value.photographer.city, '成都')
  assert.equal(store.actionError.value, '')
  store.stop()
})

test('常驻城市：4xx 保存失败保留原值并给出原因；5xx 回读对账，对账也失败时如实提示', async () => {
  const { usePhotographerStudio, session } = await load()
  certify(session)
  let patchResult = respond(422, { detail: { code: 'INVALID_CITY', message: '常驻城市格式不正确。' } })
  let studioResult = studioData()
  const calls = installFetchStub({
    'GET /me/studio': () => studioResult,
    'PATCH /me/photographer': () => patchResult
  })
  const store = usePhotographerStudio()
  await settle()

  assert.equal(await store.saveCity('成都'), false)
  assert.equal(store.actionError.value, '常驻城市格式不正确。')
  assert.equal(store.studio.value.photographer.city, '西安')
  assert.equal(calls.filter((call) => call.method === 'GET').length, 1, '4xx 不回读')

  patchResult = respond(503, { detail: { code: 'SERVICE_UNAVAILABLE', message: '服务暂不可用' } })
  studioResult = studioData({ photographer: { ...studioData().photographer, city: '成都' } })
  assert.equal(await store.saveCity('成都'), false)
  assert.equal(calls.filter((call) => call.method === 'GET').length, 2, '5xx 后回读一次')
  assert.equal(store.studio.value.photographer.city, '成都', '回读结果为准')
  assert.equal(store.actionError.value, '服务暂不可用')

  patchResult = respond(503, { detail: { code: 'SERVICE_UNAVAILABLE', message: '服务暂不可用' } })
  studioResult = respond(503, { detail: { code: 'SERVICE_UNAVAILABLE', message: '服务暂不可用' } })
  assert.equal(await store.saveCity('成都'), false)
  assert.equal(store.actionError.value, '暂时无法确认保存结果，请刷新重试。')
  store.stop()
})

test('常用设备：去重、空值、上限 12 台；增删都走 PATCH', async () => {
  const { usePhotographerStudio, session } = await load()
  certify(session)
  const devices = Array.from({ length: 12 }, (_, index) => `相机 ${index + 1}`)
  const calls = installFetchStub({
    'GET /me/studio': () => studioData({ photographer: { ...studioData().photographer, devices: devices.slice(0, 2) } }),
    'PATCH /me/photographer': (call) => ({ ...studioData().photographer, ...call.body })
  })
  const store = usePhotographerStudio()
  await settle()
  const before = calls.length

  assert.equal(await store.addDevice('   '), false)
  assert.equal(await store.addDevice('相机 1'), false, '重复设备不发请求')
  assert.equal(calls.length, before)

  assert.equal(await store.addDevice('  尼康 Z6  '), true)
  assert.deepEqual(calls.at(-1).body, { devices: ['相机 1', '相机 2', '尼康 Z6'] })
  assert.deepEqual(store.studio.value.photographer.devices, ['相机 1', '相机 2', '尼康 Z6'])

  assert.equal(await store.removeDevice('相机 1'), true)
  assert.deepEqual(calls.at(-1).body, { devices: ['相机 2', '尼康 Z6'] })

  store.studio.value.photographer.devices = [...devices]
  const afterFull = calls.length
  assert.equal(await store.addDevice('第 13 台'), false)
  assert.equal(calls.length, afterFull, '满 12 台不发请求')
  assert.match(store.actionError.value, /12/)
  store.stop()
})

test('作品下架：成功从列表移除并提示；失败保留列表；401 交给 onUnauthorized', async () => {
  const { usePhotographerStudio, session } = await load()
  certify(session)
  let hideResult = () => respond(204, null)
  installFetchStub({
    'GET /me/studio': () => studioData(),
    'DELETE /me/works/wk-1': () => hideResult(),
    'DELETE /me/works/wk-2': () => respond(404, { detail: { code: 'RESOURCE_NOT_FOUND', message: '未找到该内容。' } }),
    'DELETE /me/works/wk-3': () => hideResult()
  })
  let unauthorized = 0
  const store = usePhotographerStudio({ onUnauthorized: () => { unauthorized += 1 } })
  await settle()

  assert.equal(await store.hideWork(store.studio.value.portfolio[0]), true)
  assert.deepEqual(store.studio.value.portfolio.map((item) => item.id), ['wk-2'])
  assert.equal(store.notice.value, '已下架《城墙日落》。')
  assert.equal(store.actionError.value, '')

  assert.equal(await store.hideWork(store.studio.value.portfolio[0]), false)
  assert.deepEqual(store.studio.value.portfolio.map((item) => item.id), ['wk-2'])
  assert.equal(store.actionError.value, '未找到该内容。')

  hideResult = () => respond(401, { detail: { code: 'SESSION_CHANGED', message: '登录状态已变化，请重新登录。' } })
  assert.equal(await store.hideWork({ id: 'wk-3', title: '别的作品' }), false)
  assert.equal(unauthorized, 1)
  store.stop()
})

test('发布成功的新作品插到列表最前；换账号后清空旧数据并按新账号重读', async () => {
  const { usePhotographerStudio, session } = await load()
  certify(session)
  const calls = installFetchStub({
    'GET /me/studio': (call) => call.headers['X-Paishe-Expected-Account'] === 'acc-2'
      ? studioData({ photographer: { ...studioData().photographer, id: 'ph-2', name: '周周' }, portfolio: [work('wk-9', '新账号作品')] })
      : studioData()
  })
  const store = usePhotographerStudio()
  await settle()

  store.addWork(work('wk-new', '刚发布的作品'))
  assert.deepEqual(store.studio.value.portfolio.map((item) => item.id), ['wk-new', 'wk-1', 'wk-2'])
  store.addWork(work('wk-new', '刚发布的作品'))
  assert.equal(store.studio.value.portfolio.filter((item) => item.id === 'wk-new').length, 1, '重复 id 不重复插入')

  certify(session, 'acc-2', 'ph-2')
  await settle()
  assert.equal(calls.filter((call) => call.method === 'GET').length, 2)
  assert.equal(calls.at(-1).headers['X-Paishe-Expected-Account'], 'acc-2')
  assert.equal(store.studio.value.photographer.name, '周周')
  assert.deepEqual(store.studio.value.portfolio.map((item) => item.id), ['wk-9'])
  assert.equal(store.notice.value, '')
  store.stop()
})

test('reset：清空工作台与提示，停止后不再跟随会话变化', async () => {
  const { usePhotographerStudio, session } = await load()
  certify(session)
  const calls = installFetchStub({ 'GET /me/studio': () => studioData() })
  const store = usePhotographerStudio()
  await settle()
  assert.equal(store.state.value, 'ready')

  store.reset()
  assert.equal(store.state.value, 'idle')
  assert.equal(store.studio.value, undefined)
  assert.equal(store.error.value, '')
  assert.equal(store.actionError.value, '')
  assert.equal(store.notice.value, '')

  store.stop()
  const seen = calls.length
  certify(session, 'acc-3', 'ph-3')
  await settle()
  assert.equal(calls.length, seen, 'stop 后不再自动重读')
  assert.equal(store.studio.value, undefined)
})
