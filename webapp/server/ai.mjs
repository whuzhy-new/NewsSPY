import { randomUUID } from 'node:crypto'
import { createEventMessages } from './event-prompts.mjs'
import { readSSE } from '../shared/sse.mjs'

const ENDPOINT = 'https://api.deepseek.com/chat/completions'

export function aiStatus() {
  return {
    ai: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
    aiProvider: 'DeepSeek',
    aiModel: process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash',
    aiReasoningEffort: 'low',
  }
}

const serviceErrors = {
  400: 'DeepSeek 请求参数无效，请检查 DEEPSEEK_MODEL 配置。',
  401: 'DeepSeek API Key 无效，请更新服务端 DEEPSEEK_API_KEY。',
  402: 'DeepSeek 账户余额不足，请充值后重试。',
  403: 'DeepSeek 拒绝访问，请检查 API Key 权限。',
  404: 'DeepSeek 模型不可用，请检查 DEEPSEEK_MODEL 配置。',
  429: 'DeepSeek 请求过于频繁，请稍后重试。',
}

export async function generateEvents(news, rules, { categoryLabel, articleLimit = 150, ...options } = {}) {
  const parsed = await requestDeepSeekJSON(createEventMessages(news, rules, { categoryLabel, articleLimit }), options)
  const events = Array.isArray(parsed) ? parsed : parsed?.events
  if (!Array.isArray(events)) throw new Error('DeepSeek 未返回事件数组，结果未保存，请重试。')
  return events
}

export async function requestDeepSeekJSON(messages, options = {}) {
  if (!aiStatus().ai) throw new Error('请配置 DEEPSEEK_API_KEY。')
  let usage = null
  const requestId = randomUUID()
  options.onUsage?.(null, aiStatus().aiModel, 'start', requestId)
  try {
    return await requestDeepSeekJSONInner(messages, { ...options, captureUsage: value => { usage = value } })
  } finally {
    options.onUsage?.(usage, aiStatus().aiModel, 'end', requestId)
  }
}

async function requestDeepSeekJSONInner(messages, { signal, onDelta = () => {}, onReasoning = () => {}, onStart = () => {}, captureUsage, timeout = 120000, maxTokens = 16384 } = {}) {
  if (!aiStatus().ai) throw new Error('请配置 DEEPSEEK_API_KEY。')
  let response
  const deadline = AbortSignal.timeout(timeout)
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST', signal: requestSignal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY.trim()}` },
      body: JSON.stringify({
        model: aiStatus().aiModel,
        messages,
        response_format: { type: 'json_object' },
        thinking: { type: 'enabled' },
        reasoning_effort: aiStatus().aiReasoningEffort,
        max_tokens: maxTokens, stream: true,
      }),
    })
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    throw new Error(['TimeoutError', 'AbortError'].includes(error.name) ? 'DeepSeek 请求超时，请稍后重试。' : '暂时无法连接 DeepSeek，请检查网络后重试。')
  }
  if (!response.ok) {
    // Never return upstream bodies: they may contain request details or credentials.
    await response.body?.cancel()
    throw Object.assign(new Error(serviceErrors[response.status] || `DeepSeek 服务暂时不可用（${response.status}），请稍后重试。`), {
      upstreamStatus: response.status,
    })
  }
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('DeepSeek 未返回流式响应，请重试。')
  onStart()
  let text = '', finishReason = null, ended = false
  try {
    for await (const frame of readSSE(response.body)) {
      requestSignal.throwIfAborted()
      if (frame.data === '[DONE]') { ended = true; break }
      let chunk
      try { chunk = JSON.parse(frame.data) } catch { throw new Error('DeepSeek 流式数据无法解析，结果未保存，请重试。') }
      if (chunk.usage) captureUsage(chunk.usage)
      if (chunk.error) throw new Error('DeepSeek 生成中断，结果未保存，请稍后重试。')
      const choice = chunk.choices?.[0]
      if (choice?.finish_reason) finishReason = choice.finish_reason
      if (typeof choice?.delta?.reasoning_content === 'string' && choice.delta.reasoning_content) {
        onReasoning(choice.delta.reasoning_content)
      }
      if (typeof choice?.delta?.content === 'string' && choice.delta.content) {
        text += choice.delta.content
        onDelta(choice.delta.content)
      }
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    if (requestSignal.aborted) throw new Error('DeepSeek 请求超时，结果未保存，请稍后重试。')
    if (error.message.startsWith('DeepSeek')) throw error
    throw new Error('DeepSeek 连接中断，结果未保存，请重试。')
  }
  if (finishReason === 'length') throw Object.assign(new Error('DeepSeek 输出被截断，结果未保存，请重试。'), { code: 'DEEPSEEK_OUTPUT_LENGTH' })
  if (!ended || finishReason !== 'stop') throw new Error('DeepSeek 未完成总结，结果未保存，请稍后重试。')
  if (!text.trim()) throw new Error('DeepSeek 返回空内容，结果未保存，请重试。')
  let parsed
  try { parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { throw new Error('DeepSeek 返回的 JSON 无效，结果未保存，请重试。') }
  return parsed
}

