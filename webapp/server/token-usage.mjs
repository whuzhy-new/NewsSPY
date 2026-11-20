import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const stages = new Set(['translating', 'classifying', 'events', 'merging', 'titles', 'ranking', 'topic_catalogue', 'topic_assignment'])
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null
export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const input = count(raw.prompt_tokens), output = count(raw.completion_tokens), total = count(raw.total_tokens)
  if (input === null || output === null || total === null || input + output !== total) return null
  return { input, output, total, cached: count(raw.prompt_cache_hit_tokens ?? raw.prompt_tokens_details?.cached_tokens) <= input ? count(raw.prompt_cache_hit_tokens ?? raw.prompt_tokens_details?.cached_tokens) : null,
    reasoning: count(raw.completion_tokens_details?.reasoning_tokens) }
}

// Each line is durable as soon as a response arrives, including unsuccessful or interrupted calls.
export function createUsageStore(root) {
  const folder = path.join(root, 'webapp', '.runtime', 'token-usage')
  function append(id, event) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    appendFileSync(path.join(folder, `${id}.jsonl`), JSON.stringify(event) + '\n', { mode: 0o600 })
  }
  const active = new Set()
  function start(kind) {
    const id = randomUUID(), startedAt = new Date().toISOString()
    append(id, { type: 'start', id, kind, startedAt })
    active.add(id)
    return {
      record(stage, model, raw, phase, requestId) {
        if (!stages.has(stage)) throw new Error('未知的 Token 统计环节。')
        if (!['start', 'end'].includes(phase) || !/^[\da-f-]{36}$/.test(requestId ?? '')) throw new Error('无效的 Token 统计请求。')
        append(id, { type: 'usage', phase, requestId, at: new Date().toISOString(), stage, model: typeof model === 'string' ? model.slice(0, 100) : '', usage: normalizeUsage(raw) })
      },
      metadata(values) {
        const data = {}
        for (const key of ['added', 'eventCount', 'archivedCount', 'titleCount', 'sourcesSucceeded', 'sourcesFailed', 'translationFailed', 'classificationFailed', 'topicsUpdated']) {
          if (Number.isSafeInteger(values[key]) && values[key] >= 0) data[key] = values[key]
        }
        if (typeof values.logTime === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(values.logTime)) data.logTime = values.logTime
        if (typeof values.issue === 'string' && values.issue) data.issue = values.issue.slice(0, 500).replace(/(?:sk-[\w-]+|AIza[\w-]+|gh[pousr]_[\w]+|AKID\w+)/g, '[redacted]')
        if (Array.isArray(values.lines)) data.lines = values.lines.slice(-200).filter(line => typeof line === 'string').map(line => line.slice(0, 2000).replace(/(?:sk-[\w-]+|AIza[\w-]+|gh[pousr]_[\w]+|AKID\w+)/g, '[redacted]'))
        append(id, { type: 'metadata', ...data })
      },
      finish(status) { append(id, { type: 'finish', status, finishedAt: new Date().toISOString() }); active.delete(id) },
    }
  }
  function list() {
    let files
    try { files = readdirSync(folder).filter(name => /^[\da-f-]{36}\.jsonl$/.test(name)) }
    catch (error) { if (error.code === 'ENOENT') return []; throw error }
    return files.flatMap(name => {
      try {
        const events = readFileSync(path.join(folder, name), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
        const start = events.find(event => event.type === 'start')
        if (!start) return []
        const finish = events.findLast(event => event.type === 'finish')
        const calls = new Map()
        for (const event of events.filter(event => event.type === 'usage')) {
          if (event.phase === 'start') calls.set(event.requestId, { stage: event.stage, model: event.model, startedAt: event.at, usage: null, pending: true })
          else if (event.phase === 'end') calls.set(event.requestId, { ...calls.get(event.requestId), stage: event.stage, model: event.model, startedAt: calls.get(event.requestId)?.startedAt ?? event.at, usage: event.usage, pending: false })
        }
        const metadata = Object.assign({}, ...events.filter(event => event.type === 'metadata').map(({ type, ...data }) => data))
        return [{ ...start, ...metadata, added: metadata.added ?? null, logTime: metadata.logTime ?? null, status: finish?.status ?? (active.has(start.id) ? 'running' : 'interrupted'), finishedAt: finish?.finishedAt ?? null, calls: [...calls.values()] }]
      } catch { return [] }
    }).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }
  return { start, list }
}
