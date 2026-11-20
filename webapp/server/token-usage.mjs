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
  const completedSummaries = new Map()
  function append(id, event) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    appendFileSync(path.join(folder, `${id}.jsonl`), JSON.stringify(event) + '\n', { mode: 0o600 })
    completedSummaries.delete(id)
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
  function readRun(id, summaryOnly = false) {
    if (summaryOnly && completedSummaries.has(id)) return completedSummaries.get(id)
    try {
      const events = readFileSync(path.join(folder, `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
      const start = events.find(event => event.type === 'start')
      if (!start) return null
      const finish = events.findLast(event => event.type === 'finish')
      const { lines, ...metadata } = Object.assign({}, ...events.filter(event => event.type === 'metadata').map(({ type, ...data }) => data))
      const run = { ...start, ...metadata, added: metadata.added ?? null, logTime: metadata.logTime ?? null, status: finish?.status ?? (active.has(start.id) ? 'running' : 'interrupted'), finishedAt: finish?.finishedAt ?? null }
      if (finish) completedSummaries.set(id, run)
      if (summaryOnly) return run
      const calls = new Map()
      for (const event of events.filter(event => event.type === 'usage')) {
        if (event.phase === 'start') calls.set(event.requestId, { stage: event.stage, model: event.model, startedAt: event.at, usage: null, pending: true })
        else if (event.phase === 'end') calls.set(event.requestId, { ...calls.get(event.requestId), stage: event.stage, model: event.model, startedAt: calls.get(event.requestId)?.startedAt ?? event.at, usage: event.usage, pending: false })
      }
      return { ...run, lines, calls: [...calls.values()] }
    } catch { return null }
  }
  function list({ summaryOnly = false } = {}) {
    let files
    try { files = readdirSync(folder).filter(name => /^[\da-f-]{36}\.jsonl$/.test(name)) }
    catch (error) { if (error.code === 'ENOENT') return []; throw error }
    return files.map(name => readRun(name.slice(0, -6), summaryOnly)).filter(Boolean)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id))
  }
  return { start, list, readRun }
}

export function runHistoryPage(runs, logs, requestedPage) {
  const pageSize = 20
  const logsByRun = new Map()
  const used = new Set()
  const key = (time, added) => `${time}/${added}`
  logs.forEach((log, index) => {
    if (!log.time || !log.file?.endsWith('news.sqlite') || !log.amount?.trim()) return
    const match = key(log.time, Number(log.amount))
    // Legacy rows are linked only when the timestamp and count identify one row.
    logsByRun.set(match, logsByRun.has(match) ? null : index)
  })
  const entries = runs.map(run => {
    const index = run.kind === 'collect' && logsByRun.get(key(run.logTime, run.added))
    const match = Number.isInteger(index) && !used.has(index)
    if (match) used.add(index)
    return { id: run.id, time: Date.parse(run.startedAt) || 0, run, log: match ? logs[index] : undefined }
  })
  logs.forEach((log, index) => {
    if (used.has(index)) return
    const time = Date.parse((log.time ?? '').replace(' ', 'T') + ':00+08:00') || 0
    entries.push({ id: `legacy-${index}`, time, log })
  })
  entries.sort((a, b) => b.time - a.time)
  const total = entries.length
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)))
  const offset = (page - 1) * pageSize
  const records = entries.slice(offset, offset + pageSize).map(({ id, run, log }) => ({ id, run, log }))
  return { records, total, page, pageSize }
}
