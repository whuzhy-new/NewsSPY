import test from 'node:test'
import assert from 'node:assert/strict'
import { readSSE } from '../shared/sse.mjs'
import { generateStream } from '../src/ai-stream.ts'
import { generateEvents } from '../server/ai.mjs'

const encoder = new TextEncoder()
const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const deepDelta = text => `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`
const deepEnd = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
const response = body => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
const bytes = text => new ReadableStream({ start(controller) { for (const byte of encoder.encode(text)) controller.enqueue(Uint8Array.of(byte)); controller.close() } })

test('SSE preserves split Chinese UTF-8, CRLF, multiline data and comments', async () => {
  const source = ': heartbeat\r\nevent: delta\r\ndata: 你好，世界\r\ndata: 第二行\r\n\r\nevent: complete\ndata: 完成'
  const frames = []
  for await (const item of readSSE(bytes(source))) frames.push(item)
  assert.deepEqual(frames, [{ event: 'delta', data: '你好，世界\n第二行' }, { event: 'complete', data: '完成' }])
})

test('DeepSeek streams result components after reasoning and refuses streams missing DONE', async t => {
  const originalKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-stream-key'
  t.after(() => { originalKey === undefined ? delete process.env.DEEPSEEK_API_KEY : process.env.DEEPSEEK_API_KEY = originalKey })
  let controller, started = false
  const stream = new ReadableStream({ start(value) { controller = value } })
  t.mock.method(globalThis, 'fetch', async () => response(stream))
  const reasoning = []
  let firstDelta
  const received = new Promise(resolve => { firstDelta = resolve })
  const result = generateEvents([], '接口测试', {
    onStart: () => { started = true },
    onReasoning: text => reasoning.push(text),
    onDelta: firstDelta,
  })
  controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"internal reasoning"},"finish_reason":null}]}\n\n'))
  controller.enqueue(encoder.encode(deepDelta('{"events":[')))
  assert.equal(await received, '{"events":[')
  assert.equal(started, true)
  assert.deepEqual(reasoning, ['internal reasoning'])
  controller.enqueue(encoder.encode(deepDelta(']}') + deepEnd))
  controller.close()
  assert.deepEqual(await result, [])
  t.mock.restoreAll()
  t.mock.method(globalThis, 'fetch', async () => response(deepDelta('{"events":[]}') + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'))
  await assert.rejects(generateEvents([], '测试'), /未完成总结/)
})

test('browser consumer appends real deltas before the saved result arrives', async t => {
  let controller, request
  const stream = new ReadableStream({ start(value) { controller = value } })
  t.mock.method(globalThis, 'fetch', async (url, options) => { request = { url, ...options }; return response(stream) })
  const statuses = [], deltas = [], reasoning = []
  let reasoningReceived
  const thinking = new Promise(resolve => { reasoningReceived = resolve })
  let deltaReceived
  const received = new Promise(resolve => { deltaReceived = resolve })
  const pending = generateStream({
    signal: new AbortController().signal,
    onStatus: status => statuses.push(status),
    onReasoning: text => { reasoning.push(text); reasoningReceived() },
    onDelta: text => { deltas.push(text); deltaReceived() },
  })
  controller.enqueue(encoder.encode(frame('status', { phase: 'thinking', message: '正在思考…' }) + frame('reasoning', { text: '思考第一段' })))
  await thinking
  assert.deepEqual(reasoning, ['思考第一段'])
  assert.deepEqual(deltas, [])
  controller.enqueue(encoder.encode(frame('status', { phase: 'generating', message: '正在生成…' }) + frame('delta', { text: '中文第一段' })))
  await received
  assert.deepEqual(deltas, ['中文第一段'])
  assert.deepEqual(statuses.map(status => status.phase), ['thinking', 'generating'])
  assert.equal(request.headers.Accept, 'text/event-stream')
  assert.equal(request.url, '/api/events/generate')
  const saved = { events: [{ incident: '测试事件', description: '摘要', newsID: ['1'] }], generatedAt: '2026-11-08 00:05', articleCount: 1, updatedEventCount: 1 }
  controller.enqueue(encoder.encode(frame('delta', { text: '第二段' }) + frame('complete', saved)))
  controller.close()
  assert.deepEqual(await pending, saved)
  assert.deepEqual(deltas, ['中文第一段', '第二段'])
})

test('browser handles SSE failures, early EOF and HTTP errors without reporting success', async t => {
  let reply
  t.mock.method(globalThis, 'fetch', async () => reply)
  const options = { signal: new AbortController().signal, onStatus() {}, onDelta() {} }
  reply = response(frame('delta', { text: '未完成' }))
  await assert.rejects(generateStream(options), /连接已中断/)
  reply = response(frame('error', { message: 'DeepSeek 账户余额不足' }))
  await assert.rejects(generateStream(options), /余额不足/)
  reply = Response.json({ error: '此栏目正在生成总结' }, { status: 409 })
  await assert.rejects(generateStream(options), /正在生成总结/)
})

test('stopping an in-flight generation aborts the request without reporting completion', async t => {
  const controller = new AbortController()
  let receivedSignal
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => {
    receivedSignal = signal
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true })
    })
  })
  const statuses = []
  const pending = generateStream({ signal: controller.signal, onStatus: status => statuses.push(status), onDelta() {} })
  assert.equal(receivedSignal, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.deepEqual(statuses, [])
})
