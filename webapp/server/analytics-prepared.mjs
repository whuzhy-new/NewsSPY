import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { computePreparedAnalytics } from './analytics-executor.mjs'
import { loadNews, newsRevision, ROOT, RUNTIME } from './data.mjs'

const prepared = new WeakMap()
const directory = path.join(RUNTIME, 'analytics')
const periods = ['24h', 'all']
const intervalMs = 15000
const refreshLeadMs = 20000
const compatibleFiles = [
  './analytics.mjs', './analytics-worker.mjs', './analytics-prepared.mjs', './analysis-dictionary.mjs',
  './data.mjs', './pool.mjs', './nlp.mjs', '../shared/categories.json', '../shared/analysis-wire.mjs',
].map(file => new URL(file, import.meta.url))
const hash = value => createHash('sha256').update(value).digest('hex')
let algorithmVersion

async function cacheKey(news) {
  const revision = newsRevision(news)
  if (!revision) return null
  algorithmVersion ??= Promise.all([
    ...compatibleFiles.map(file => fs.readFile(file, 'utf8')),
    ...['resources/scu_stopwords.txt', 'stopwords-en.txt'].map(file =>
      fs.readFile(path.join(ROOT, file), 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error
        return ''
      })),
  ]).then(sources => hash(JSON.stringify([process.versions.node, process.versions.icu, sources])))
  try { return hash(`${await algorithmVersion}\n${revision}`) }
  catch { return null }
}

function currentAt(entry, now) {
  return entry && entry.calculatedAt <= now && entry.expiresAt > now
}

async function restore(file, key, now) {
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'))
    if (saved.key === key && Number.isSafeInteger(saved.calculatedAt) && Number.isSafeInteger(saved.expiresAt) &&
        currentAt(saved, now) && typeof saved.json === 'string' && saved.json.startsWith('{"encoding":"indexed",')) {
      return saved
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('无法读取分析缓存：', error.code ?? error.name)
  }
  return null
}

async function persist(file, entry) {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    await fs.writeFile(temporary, JSON.stringify(entry), { mode: 0o600, flag: 'wx' })
    await fs.rename(temporary, file)
  } catch (error) {
    console.warn('无法保存分析缓存：', error.code ?? error.name)
  } finally {
    await fs.unlink(temporary).catch(() => {})
  }
}

function stateFor(news, period) {
  let windows = prepared.get(news)
  if (!windows) { windows = new Map(); prepared.set(news, windows) }
  let state = windows.get(period)
  if (!state) { state = {}; windows.set(period, state) }
  return state
}

function refresh(state, news, period, now) {
  if (state.inFlight) return state.inFlight
  state.inFlight = (async () => {
    const file = path.join(directory, `${period}.json`)
    const key = await cacheKey(news)
    if (key && !state.restored) {
      state.restored = true
      const restored = await restore(file, key, now)
      if (restored) { state.current = restored; return restored }
    }
    const result = await computePreparedAnalytics(news, period, now)
    const entry = { ...result, calculatedAt: now, key }
    state.current = entry
    if (key) await persist(file, entry)
    return entry
  })().finally(() => { state.inFlight = undefined })
  return state.inFlight
}

export async function readPreparedAnalysis(news, period, now) {
  const state = stateFor(news, period)
  if (currentAt(state.current, now)) return state.current
  const result = await refresh(state, news, period, now)
  return currentAt(result, now) ? result : refresh(state, news, period, now)
}

export function startPreparedAnalytics(canRefresh) {
  let running = false
  let stopped = false
  async function tick() {
    if (running || stopped || !canRefresh()) return
    running = true
    try {
      const { news } = await loadNews()
      for (const period of periods) {
        if (stopped || !canRefresh()) break
        const state = stateFor(news, period)
        const now = Date.now()
        const horizon = period === '24h' ? now + refreshLeadMs : now
        if (!currentAt(state.current, horizon)) await refresh(state, news, period, now)
      }
    } catch (error) {
      console.warn('分析预计算暂未完成：', error.code ?? error.message)
    } finally {
      running = false
    }
  }
  const timer = setInterval(tick, intervalMs)
  timer.unref()
  void tick()
  return () => { stopped = true; clearInterval(timer) }
}
