import { readSSE } from '../shared/sse.mjs'
import type { EventLibrary } from './types.ts'

export type ActivePhase = 'preparing' | 'connecting' | 'thinking' | 'generating' | 'validating' | 'merging' | 'ranking' | 'saving'
export type GenerationPhase = 'idle' | ActivePhase | 'complete' | 'stopped' | 'failed'
const activePhases: string[] = ['preparing', 'connecting', 'thinking', 'generating', 'validating', 'merging', 'ranking', 'saving']

export async function generateStream(options: {
  signal: AbortSignal
  onStatus: (status: { phase: ActivePhase; message: string }) => void
  onReasoning?: (text: string) => void
  onDelta: (text: string) => void
}): Promise<Omit<EventLibrary, 'generatedAt'> & { generatedAt: string | null; updatedEventCount: number; archivedEventCount?: number; revisedTitleCount?: number; message?: string }> {
  const response = await fetch('/api/events/generate', {
    method: 'POST', signal: options.signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: '{}',
  })
  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('newsspy:session-expired'))
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || '无法开始生成，请重试。')
  }
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('未收到实时输出，请刷新页面后重试。')
  for await (const frame of readSSE(response.body)) {
    let data
    try { data = JSON.parse(frame.data) } catch { throw new Error('实时输出无法解析，请重试。') }
    if (frame.event === 'status' && activePhases.includes(data.phase) && typeof data.message === 'string') options.onStatus(data)
    if (frame.event === 'reasoning' && typeof data.text === 'string') options.onReasoning?.(data.text)
    if (frame.event === 'delta' && typeof data.text === 'string') options.onDelta(data.text)
    if (frame.event === 'error') throw new Error(data.message || '生成失败，请重试。')
    if (frame.event === 'complete') {
      if (!Array.isArray(data.events) || (data.generatedAt !== null && typeof data.generatedAt !== 'string') || typeof data.articleCount !== 'number') throw new Error('新闻焦点结果无效，请刷新页面后重试。')
      // An open tab may receive a response from the previous server version during a rollout.
      data.updatedEventCount ??= data.events.filter((item: { globalRank: number | null }) => item.globalRank !== null).length
      return data
    }
  }
  throw new Error('实时连接已中断，请刷新确认总结状态后重试。')
}
