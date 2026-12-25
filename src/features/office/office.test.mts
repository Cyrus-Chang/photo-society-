import assert from 'node:assert/strict'
import { OFFICE_TABS, officeLocation, officeQuery, parseOfficeView } from './officeView'
const tests: Array<{ name: string; fn: () => void }> = []
const test = (name: string, fn: () => void) => tests.push({ name, fn })

test('深链解析：order/project 进修图台，view 与 conversation 依次兜底', () => {
  assert.equal(parseOfficeView({ order: 'o-1' }), 'retouch')
  assert.equal(parseOfficeView({ project: 'p-1', view: 'schedule' }), 'retouch')
  assert.equal(parseOfficeView({ view: 'schedule' }), 'schedule')
  assert.equal(parseOfficeView({ conversation: 'c-1' }), 'messages')
  assert.equal(parseOfficeView({ view: 'retouch' }), 'overview')
  assert.equal(parseOfficeView({ view: 'unknown' }), 'overview')
  assert.equal(parseOfficeView({}), 'overview')
  assert.equal(parseOfficeView({ view: ['messages', 'schedule'] }), 'messages')
  assert.equal(parseOfficeView({ order: '  ' }), 'overview')
})

test('query 构造：总览不写 view，带 order 时不写 view，空字段不写入', () => {
  assert.deepEqual(officeQuery({ view: 'overview' }), {})
  assert.deepEqual(officeQuery({ view: 'retouch', order: 'o-1' }), { order: 'o-1' })
  assert.deepEqual(officeQuery({ view: 'messages', conversation: 'c-1' }), { conversation: 'c-1', view: 'messages' })
  assert.deepEqual(officeLocation({ view: 'schedule' }), { name: 'studio-office', query: { view: 'schedule' } })
  assert.equal(OFFICE_TABS.length, 4)
})

test('旧聊天地址返回工作台，摄影师资料有唯一入口', () => {
  assert.equal(parseOfficeView({ view: 'assistant' }), 'overview')
  assert.equal(parseOfficeView({ view: 'profile' }), 'profile')
  assert.deepEqual(OFFICE_TABS.map(t => t.key), ['overview', 'messages', 'schedule', 'profile'])
})

export async function runTests() {
  const results: Array<{ name: string; error?: unknown }> = []
  for (const { name, fn } of tests) {
    try { fn(); results.push({ name }) } catch (error) { results.push({ name, error }) }
  }
  return results
}
