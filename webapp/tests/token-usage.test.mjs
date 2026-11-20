import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createUsageStore, normalizeUsage } from '../server/token-usage.mjs'
import { requestDeepSeekJSON } from '../server/ai.mjs'

const usage = { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, prompt_cache_hit_tokens: 80, completion_tokens_details: { reasoning_tokens: 20 } }
test('usage history keeps each request, incomplete calls, and only provider-reported numbers', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'newsspy-usage-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createUsageStore(root), run = store.start('collect')
  const first = '11111111-1111-4111-8111-111111111111', second = '22222222-2222-4222-8222-222222222222'
  run.record('translating', 'test', null, 'start', first)
  run.record('translating', 'test', usage, 'end', first)
  run.record('ranking', 'test', null, 'start', second)
  assert.equal(store.list()[0].status, 'running')
  run.metadata({ added: 7, logTime: '2026-11-21 01:30' })
  run.finish('failed')
  const [saved] = createUsageStore(root).list()
  assert.equal(saved.status, 'failed')
  assert.equal(saved.added, 7)
  assert.equal(saved.logTime, '2026-11-21 01:30')
  assert.deepEqual(saved.calls[0].usage, { input: 120, output: 30, total: 150, cached: 80, reasoning: 20 })
  assert.equal(saved.calls[1].usage, null)
  assert.equal(saved.calls[1].pending, true)
  assert.equal(normalizeUsage({ prompt_tokens: 1, completion_tokens: 2, total_tokens: 999 }), null)
})

test('stream usage is recorded even if final output is truncated; missing usage stays unknown', async t => {
  const old = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'fixture'
  t.after(() => { if (old === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = old })
  const encoder = new TextEncoder()
  let body = `data: ${JSON.stringify({choices:[{delta:{content:'{}'},finish_reason:'length'}],usage})}\n\ndata: [DONE]\n\n`
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({start(c) { c.enqueue(encoder.encode(body)); c.close() }}), { headers: { 'Content-Type': 'text/event-stream' } }))
  const records = []
  await assert.rejects(requestDeepSeekJSON([], { onUsage: (...args) => records.push(args) }), /截断/)
  assert.equal(records.length, 2)
  assert.equal(records[0][2], 'start')
  assert.equal(records[1][2], 'end')
  assert.equal(records[0][3], records[1][3])
  assert.deepEqual(records[1][0], usage)
  body = 'data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
  const missing = []
  await requestDeepSeekJSON([], { onUsage: (...args) => missing.push(args) })
  assert.equal(missing[1][0], null)
})

test('estimates cache, output and peak uncertainty without guessing unknown prices', async () => {
  const { estimateCall, estimateCalls } = await import('../src/token-pricing.ts')
  const call = { model: 'deepseek-flash', startedAt: '2026-11-21T10:00:00+08:00', usage: { input: 200000, cached: 50000, output: 20000 } }
  assert.deepEqual(estimateCall(call), { min: 0.231, max: 0.231, unknown: 0 })
  const weekday = estimateCall({ ...call, startedAt: '2026-11-23T10:00:00+08:00' })
  assert.equal(weekday.min, 0.231)
  assert.equal(weekday.max, 0.462)
  const missingCache = estimateCall({ ...call, usage: { ...call.usage, cached: null } })
  assert.equal(missingCache.min, 0.084)
  assert.equal(missingCache.max, 0.28)
  assert.equal(estimateCalls([call, { ...call, model: 'unknown-model' }]).unknown, 1)
})
