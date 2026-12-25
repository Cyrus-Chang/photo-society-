import assert from 'node:assert/strict'
import {
  beijingDateKey, beijingToMs, findConflict, formatBeijing, formatBeijingTime, groupByBeijingDay,
  mergeById, nextShoot, orderRange, projectOrders, validateSlotInput, type OrderWithSlot
} from './schedule'

const tests: Array<{ name: string; fn: () => void }> = []
const test = (name: string, fn: () => void) => tests.push({ name, fn })

function order(over: Partial<OrderWithSlot> = {}): OrderWithSlot {
  return {
    id: 'o-1', title: '冬日长安 · 城墙光影写真', location: '西安永宁门南广场', date: '2026-12-28',
    time: '15:30–17:30', status: 'confirmed', participantRole: 'recipient',
    counterparty: { displayName: '林溪', avatarUrl: null }, slot: null, ...over
  } as unknown as OrderWithSlot
}

test('北京时间换算不依赖本机时区', () => {
  assert.equal(beijingToMs('2026-12-28', '15:30'), Date.UTC(2026, 11, 28, 7, 30))
  assert.equal(formatBeijing(Date.UTC(2026, 11, 28, 7, 30)), '12月28日 15:30')
  assert.equal(formatBeijingTime(Date.UTC(2026, 11, 28, 7, 30)), '15:30')
  // 跨日：UTC 16:30 已是北京时间次日 00:30
  assert.equal(beijingDateKey(Date.UTC(2026, 11, 27, 16, 30)), '2026-12-28')
})

test('非法日期与时间返回 null', () => {
  assert.equal(beijingToMs('2026-02-31', '10:00'), null)
  assert.equal(beijingToMs('2026-12-28', '24:00'), null)
  assert.equal(beijingToMs('2026-12-28', '9:00'), null)
  assert.equal(beijingToMs('bad', '10:00'), null)
})

test('档期校验：缺失、倒序、不足 30 分钟、合法', () => {
  assert.equal(validateSlotInput({ date: '', start: '10:00', end: '11:00' }).ok, false)
  assert.match(validateSlotInput({ date: '2026-12-28', start: '17:30', end: '15:30' }).error!, /结束时间/)
  assert.match(validateSlotInput({ date: '2026-12-28', start: '15:30', end: '15:50' }).error!, /30 分钟/)
  const ok = validateSlotInput({ date: '2026-12-28', start: '15:30', end: '17:30' })
  assert.equal(ok.ok, true)
  assert.equal(ok.range!.endMs - ok.range!.startMs, 2 * 3600 * 1000)
})

test('档期冲突：与已发布档期重叠、跳过已取消档期', () => {
  const range = { startMs: beijingToMs('2026-12-28', '15:00')!, endMs: beijingToMs('2026-12-28', '16:00')! }
  const active = { id: 's-1', startsAt: '2026-12-28T07:30:00Z', endsAt: '2026-12-28T09:30:00Z', status: 'active' } as never
  const cancelled = { ...active, id: 's-2', status: 'cancelled' } as never
  assert.equal(findConflict(range, [active])?.kind, 'slot')
  assert.equal(findConflict(range, [cancelled]), null)
})

test('档期冲突：已确认订单计入，待确认订单不计入，首尾相接不算重叠', () => {
  const confirmed = order()
  const range = { startMs: beijingToMs('2026-12-28', '16:00')!, endMs: beijingToMs('2026-12-28', '17:00')! }
  assert.equal(findConflict(range, [], [confirmed])?.kind, 'order')
  assert.equal(findConflict(range, [], [order({ status: 'pending' })]), null)
  const touching = { startMs: beijingToMs('2026-12-28', '17:30')!, endMs: beijingToMs('2026-12-28', '18:00')! }
  assert.equal(findConflict(touching, [], [confirmed]), null)
})

test('订单时段：优先后端 slot，其次解析 date + HH:mm–HH:mm', () => {
  const withSlot = order({ slot: { kind: 'confirmed', startsAt: '2026-12-28T07:30:00Z', endsAt: '2026-12-28T09:30:00Z' } })
  assert.equal(formatBeijingTime(orderRange(withSlot)!.startMs), '15:30')
  const fromText = order({ time: '9:00–10:30' })
  assert.equal(formatBeijingTime(orderRange(fromText)!.startMs), '09:00')
  assert.equal(orderRange(order({ date: '', time: '' })), null)
  assert.equal(orderRange(order({ time: '待定' })), null)
})

test('下一场拍摄：取 now 之后最近的已确认接收方订单', () => {
  const now = beijingToMs('2026-12-28', '10:00')!
  const later = order({ id: 'o-2', date: '2026-12-30', time: '10:00–12:00' })
  const past = order({ id: 'o-3', date: '2026-12-27', time: '10:00–12:00' })
  const pending = order({ id: 'o-4', status: 'pending' })
  const initiator = order({ id: 'o-5', participantRole: 'initiator' })
  assert.equal(nextShoot([later, order(), past, pending, initiator], now)?.id, 'o-1')
  assert.equal(nextShoot([past, pending, initiator], now), undefined)
})

test('项目订单只含已确认/已拍摄/已结算的接收方订单', () => {
  const ids = projectOrders([order({ id: 'a' }), order({ id: 'b', status: 'shooting-done' }),
    order({ id: 'c', status: 'pending' }), order({ id: 'd', participantRole: 'initiator' })]).map((o) => o.id)
  assert.deepEqual(ids, ['a', 'b'])
})

test('分页合并按 id 去重并保留顺序', () => {
  assert.deepEqual(mergeById([{ id: '1' }, { id: '2' }], [{ id: '2' }, { id: '3' }]).map((x) => x.id), ['1', '2', '3'])
})

test('按北京时间日期分组', () => {
  const groups = groupByBeijingDay([order({ id: 'a' }), order({ id: 'b', date: '2026-12-29', time: '10:00–12:00' }),
    order({ id: 'c', date: '', time: '' })], (o) => orderRange(o))
  assert.deepEqual(groups.map((g) => g.day), ['2026-12-28', '2026-12-29', '未定日期'])
})

export async function runTests() {
  const results: Array<{ name: string; error?: unknown }> = []
  for (const { name, fn } of tests) {
    try { fn(); results.push({ name }) } catch (error) { results.push({ name, error }) }
  }
  return results
}
