import test from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../src/lib.ts'

test('network errors distinguish reads, uncertain writes, and cancellation', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
    await assert.rejects(api('/api/reading?scope=home'), /网络连接失败.*检查网络/)
    await assert.rejects(api('/api/admin/pool', { method: 'PUT' }), /可能已保存.*核实/)
    await assert.rejects(api('/api/analytics/selection', { method: 'POST' }), /检查网络/)
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(api('/api/reading', { signal: controller.signal }), /Failed to fetch/)
  } finally { globalThis.fetch = originalFetch }
})

test('unreadable successful write responses are not reported as success', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('not json', { status: 200 })
    await assert.rejects(api('/api/admin/pool', { method: 'PUT' }), /可能已保存.*核实/)
  } finally { globalThis.fetch = originalFetch }
})
