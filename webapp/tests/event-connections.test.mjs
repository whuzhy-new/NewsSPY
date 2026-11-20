import test from 'node:test'
import assert from 'node:assert/strict'
import { connectEvents, reportGroupIds } from '../src/event-connections.ts'

const event = (incident, ...newsID) => ({ incident, newsID })
const summary = (...events) => ({ events, generatedAt: null })

test('connections link different angles in both directions without overwriting each summary', () => {
  const global = event('黄仁勋辞任英伟达CEO，临时CEO接任并启动遴选', 'udn', 'bbc')
  const ai = event('黄仁勋辞去英伟达CEO等职务，克雷斯任临时CEO', 'mirror', 'ap')
  const connection = connectEvents({ global: summary(global), ai: summary(ai) },
    reportGroupIds(new Map([['udn', [{ uid: 'udn' }, { uid: 'mirror' }]]])))
  assert.deepEqual(connection.get(global), [{ category: 'ai', index: 0, event: ai }])
  assert.deepEqual(connection.get(ai), [{ category: 'global', index: 0, event: global }])
  assert.deepEqual(global.newsID, ['udn', 'bbc'])
})

test('a common report or title alone does not connect unrelated events', () => {
  const politics = event('民主党议员挑战参院领导权', 'roundup')
  const unrelated = event('中芯国际预计AI算力短缺持续至2028年', 'roundup')
  const unsupported = event('民主党议员挑战参院领导权', 'different')
  const connection = connectEvents({ global: summary(politics), ai: summary(unrelated, unsupported) }, new Map())
  assert.equal(connection.size, 0)
})
