/**
 * 个人页旧书签的路由解析回归。
 * 跑法：node --test src/features/profile/__tests__/tabs.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseProfileTab } from '../tabs.ts'

test('?tab= 解析：已知标签原样返回，未知/缺省/重复值回落到 basic', () => {
  assert.equal(parseProfileTab(undefined), 'basic')
  assert.equal(parseProfileTab(null), 'basic')
  assert.equal(parseProfileTab(''), 'basic')
  assert.equal(parseProfileTab('photographer'), 'photographer')
  assert.equal(parseProfileTab('portfolio'), 'portfolio')
  assert.equal(parseProfileTab('personalize'), 'personalize')
  assert.equal(parseProfileTab('basic'), 'basic')
  assert.equal(parseProfileTab('PHOTOGRAPHER'), 'photographer')
  assert.equal(parseProfileTab(' photographer '), 'photographer')
  assert.equal(parseProfileTab('unknown'), 'basic')
  assert.equal(parseProfileTab(['photographer', 'portfolio']), 'photographer', '重复 query 取第一个有效值')
  assert.equal(parseProfileTab(['unknown', 'portfolio']), 'portfolio', '第一个无效时继续找有效值')
  assert.equal(parseProfileTab(['unknown', 'nope']), 'basic')
})
