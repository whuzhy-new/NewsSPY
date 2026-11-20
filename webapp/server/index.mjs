import express from 'express'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import dotenv from 'dotenv'
import { ROOT, EVENT_LIBRARY_PATH, CATEGORIES, RESOURCES, bootstrap, loadNews, readCSV, readCrawlerLogs, getResource, saveResource, listBackups, restoreResource } from './data.mjs'
import { topics } from './nlp.mjs'
import { computeAnalytics } from './analytics-executor.mjs'
import { startPreparedAnalytics } from './analytics-prepared.mjs'
import { aiStatus } from './ai.mjs'
import { createUsageStore, runHistoryPage } from './token-usage.mjs'
import { EVENT_WINDOW_HOURS, generateEventLibrary, readEventLibrary } from './event-library.mjs'
import { withFileLock } from './file-lock.mjs'
import { installAuth } from './auth.mjs'
import { serveBrotliAssets } from './asset-encoding.mjs'
import { createNavigationHandler } from './navigation.mjs'
import { createCrawlerSchedule } from './crawler-schedule.mjs'
import { createCrawlerProxy } from './crawler-proxy.mjs'
import { installSectionTopics } from './section-topics.mjs'
import { getHomeSection, getHomeSnapshot, selectFocus, validHomeVersion } from './home.mjs'
import { exportReportSelection, getAnalysisSample, getAnalyticsSelection, getArchiveExport, getArchivePage, getDraftReports, getEventCardRemainder, getEventPage, getRouteSnapshot, getSectionPage, readReportPage, readSelectedReports } from './reading.mjs'

const APP_DIR = fileURLToPath(new URL('../', import.meta.url))
if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: path.join(ROOT, '.env'), quiet: true })
  dotenv.config({ path: path.join(APP_DIR, '.env'), override: true, quiet: true })
}
const schedule = createCrawlerSchedule(path.join(ROOT, 'webapp', '.runtime'))
const crawlerProxy = createCrawlerProxy()
export const app = express()
app.disable('x-powered-by')
app.use((_req, res, next) => {
  res.set('Content-Security-Policy', "frame-ancestors 'none'")
  res.set('X-Content-Type-Options', 'nosniff')
  next()
})
app.get('/api/health', (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true, service: 'NewsSPY', ...aiStatus(), aiWindowHours: EVENT_WINDOW_HOURS }))
const readNavigationSession = installAuth(app, ROOT, process.env.NEWSSPY_PUBLIC_ORIGIN, { getHomeSnapshot, getRouteSnapshot })
export const documentNavigation = file => createNavigationHandler(file, readNavigationSession)
const usageStore = createUsageStore(ROOT)
const refreshSectionTopics = installSectionTopics(app, { root: ROOT, loadNews, eventFile: EVENT_LIBRARY_PATH, usageStore })
for (const weight of ['Regular', 'Medium', 'Bold']) {
  const name = `OPPOSans-${weight}.ttf`
  app.get(`/resources/${name}`, (_req, res) => res.sendFile(name, { root: path.join(ROOT, 'resources') }))
}
app.use('/resources/media_logos', express.static(path.join(ROOT, 'resources', 'media_logos'), { dotfiles: 'deny', index: false }))
app.use('/resources', (_req, res) => res.sendStatus(404))
app.get('/api/bootstrap', async (_req, res) => {
  const data = await bootstrap()
  res.json(res.locals.user.role === 'admin' ? data : { ...data, logs: [] })
})
app.get('/api/home', async (req, res) => res.json(await getHomeSnapshot(req.query.home, req.query.version)))
app.get('/api/home/sections/:category', async (req, res) => {
  const { category } = req.params
  const { version, start } = req.query
  if (!Object.hasOwn(CATEGORIES, category) || !validHomeVersion(version) || (start !== undefined && start !== '1')) {
    return res.status(400).json({ error: '无效的首页栏目参数。' })
  }
  res.json(await getHomeSection(version, category, start === '1'))
})
app.get('/api/reading', async (req, res) => {
  const snapshot = await getRouteSnapshot(req.query.scope, res.locals.user.role, {
    pagedArchive: req.query.archive === 'paged', pagedReading: req.query.reading === 'paged',
    projected: ['preview', 'compact'].includes(req.query.cards), compact: req.query.cards === 'compact',
    analysisUserId: ['indexed', 'summary', 'preview'].includes(req.query.analysis) ? res.locals.user.id : undefined,
    analysisFormat: req.query.analysis, separateNavigation: req.query.nav === 'separate',
  })
  if (!snapshot) return res.status(404).json({ error: '没有找到页面数据' })
  res.json(snapshot)
})
app.get('/api/archive/page', async (req, res) => {
  const { filters, fold, offset, version } = req.query
  if (typeof filters !== 'string' || filters.length > 4096 || !['0', '1'].includes(fold) ||
      typeof offset !== 'string' || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)) ||
      typeof version !== 'string' || !/^[a-f0-9-]{36}$/.test(version)) {
    return res.status(400).json({ error: '无效的新闻分页参数。' })
  }
  res.json(await getArchivePage(filters, fold === '1', Number(offset), version))
})
app.get('/api/archive/export', async (req, res) => {
  if (typeof req.query.filters !== 'string' || req.query.filters.length > 4096) return res.status(400).json({ error: '搜索条件无效' })
  res.json(await getArchiveExport(req.query.filters))
})
app.get('/api/reading/sections/:category', async (req, res) => {
  const { category } = req.params
  const { filters, offset, version } = req.query
  if (!Object.hasOwn(CATEGORIES, category) || typeof filters !== 'string' || filters.length > 4096 ||
      typeof offset !== 'string' || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)) ||
      typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) {
    return res.status(400).json({ error: '无效的栏目分页参数。' })
  }
  res.json(await getSectionPage(category, filters, Number(offset), version))
})
app.get('/api/reading/events', async (req, res) => {
  const { history, category, offset, version, filters = '' } = req.query
  if (!['0', '1'].includes(history) || (category !== undefined && (typeof category !== 'string' || !Object.hasOwn(CATEGORIES, category))) ||
      typeof offset !== 'string' || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)) ||
      typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version) || typeof filters !== 'string' || filters.length > 1024) {
    return res.status(400).json({ error: '无效的事件分页参数。' })
  }
  res.json(await getEventPage(history === '1', category ?? null, Number(offset), version, req.query.cards === 'preview', filters))
})
app.get('/api/reading/events/:id/reports', async (req, res) => {
  const { id } = req.params
  const { version } = req.query
  if (!/^[a-f0-9-]{36}$/.test(id) || typeof version !== 'string' || !/^[a-f0-9-]{36}$/.test(version)) {
    return res.status(400).json({ error: '无效的关联报道参数。' })
  }
  res.json(await getEventCardRemainder(id, version))
})
app.get('/api/reading/event-draft-reports', async (_req, res) => {
  if (res.locals.user.role !== 'admin') return res.status(403).json({ error: '需要管理员权限。' })
  res.json(await getDraftReports())
})
const validReportIds = ids => Array.isArray(ids) && ids.length <= 200000 && ids.every(id => typeof id === 'string')
const validReportVersion = version => typeof version === 'string' && /^[a-f0-9-]{36}$/.test(version)
const validAnalysisGroup = (sample, group) => validReportVersion(sample) && Number.isSafeInteger(group) && group >= 0
app.post('/api/reading/articles', async (req, res) => {
  const { ids, version, sample, group } = req.body ?? {}
  if (version !== undefined) {
    if (!validReportVersion(version)) return res.status(400).json({ error: '无效的新闻选择' })
    return res.json(await exportReportSelection(version, res.locals.user.id))
  }
  if (sample === undefined ? !validReportIds(ids) : !validAnalysisGroup(sample, group)) {
    return res.status(400).json({ error: '无效的新闻选择' })
  }
  res.json(await readSelectedReports(ids, sample, group, res.locals.user.id))
})
app.post('/api/reading/articles/page', async (req, res) => {
  const { ids, sample, group, version, offset, chronological } = req.body ?? {}
  const valid = version === undefined
    ? (sample === undefined ? validReportIds(ids) : validAnalysisGroup(sample, group)) && offset === undefined && typeof chronological === 'boolean'
    : validReportVersion(version) && Number.isSafeInteger(offset) && offset >= 0
  if (!valid) return res.status(400).json({ error: '无效的报道样本分页参数。' })
  res.json(await readReportPage({ ids, sample, group, version, offset, chronological }, res.locals.user.id))
})
app.get('/api/event-recommendations', (_req, res) => {
  const library = existsSync(EVENT_LIBRARY_PATH) ? readEventLibrary(EVENT_LIBRARY_PATH) : null
  const events = selectFocus(library, Date.now())?.events ?? []
  res.json(events.map(({ eventId, name, incident }) => ({ eventId, name, incident })))
})
app.get('/api/topics/:category', async (req, res) => {
  if (!Object.hasOwn(CATEGORIES, req.params.category)) return res.status(404).json({ error: '未知新闻分类' })
  const { news } = await loadNews()
  res.json(topics(news.filter(n => n.categories.includes(req.params.category)).slice(0, 200), req.params.category, Number(req.query.count) || 5))
})
app.post('/api/analytics', async (req, res) => {
  const { ids, minCount = 2, maxWords = 80, period = 'all', start, end } = req.body
  if (!Array.isArray(ids) || ids.length > 200000 || ids.some(id => typeof id !== 'string')) return res.status(400).json({ error: '无效的新闻选择' })
  if ((start !== undefined && typeof start !== 'string') || (end !== undefined && typeof end !== 'string')) return res.status(400).json({ error: '无效的分析时间' })
  const selected = new Set(ids)
  const { news } = await loadNews()
  res.type('json').send(await computeAnalytics(news.filter(n => selected.has(n.uid)), { minCount, maxWords, period, start, end }))
})
app.post('/api/analytics/selection', async (req, res) => {
  const { filters, minCount = 2, maxWords = 80, period = 'all', start, end, encoding } = req.body ?? {}
  if (typeof filters !== 'string' || filters.length > 4096) return res.status(400).json({ error: '搜索条件无效' })
  if ((start !== undefined && typeof start !== 'string') || (end !== undefined && typeof end !== 'string')) {
    return res.status(400).json({ error: '无效的分析时间' })
  }
  res.type('json').send(await getAnalyticsSelection(filters, { minCount, maxWords, period, start, end },
    ['indexed', 'summary', 'preview'].includes(encoding) ? res.locals.user.id : undefined, encoding))
})
app.get('/api/analytics/samples/:sample', (req, res) => {
  if (!validReportVersion(req.params.sample)) return res.status(400).json({ error: '无效的分析样本。' })
  const { view } = req.query
  if (view !== undefined && view !== 'groups' && view !== 'exploration') return res.status(400).json({ error: '无效的分析视图。' })
  res.type('json').send(getAnalysisSample(req.params.sample, res.locals.user.id, view))
})
app.get('/api/admin/resources', (_req, res) => res.json(Object.entries(RESOURCES).map(([key, value]) => ({ key, label: value.label }))))
app.get('/api/admin/:key', async (req, res) => res.json(await getResource(req.params.key)))
const queues = new Map()
async function exclusive(key, callback) {
  const previous = queues.get(key) || Promise.resolve()
  const task = previous.catch(() => {}).then(callback)
  queues.set(key, task)
  try { return await task } finally { if (queues.get(key) === task) queues.delete(key) }
}
app.put('/api/admin/:key', async (req, res) => {
  res.json(await exclusive(req.params.key, () => saveResource(req.params.key, req.body.rows, req.body.version)))
})
app.get('/api/admin/:key/backups', async (req, res) => res.json(await listBackups(req.params.key)))
app.post('/api/admin/:key/restore', async (req, res) => {
  res.json(await exclusive(req.params.key, () => restoreResource(req.params.key, req.body.filename, req.body.version)))
})
app.get('/api/encyclopedia', async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 100)
  if (!term) return res.status(400).json({ error: '请输入检索词' })
  const source = req.query.source === 'baidu' ? 'baidu' : 'wikipedia'
  try {
    if (source === 'wikipedia') {
      const url = new URL('https://zh.wikipedia.org/w/api.php')
      Object.entries({ action: 'query', format: 'json', generator: 'search', gsrsearch: term, gsrlimit: '5', prop: 'extracts|pageimages|info', exintro: '1', explaintext: '1', piprop: 'thumbnail', pithumbsize: '320', inprop: 'url', redirects: '1' }).forEach(([k, v]) => url.searchParams.set(k, v))
      const response = await fetch(url, { signal: AbortSignal.timeout(1800), headers: { 'User-Agent': 'NewsSPY/4.0 (https://newsspy.octoai.cc)' } })
      if (!response.ok) throw new Error('维基百科暂时无法连接')
      const data = await response.json()
      res.json(Object.values(data.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0)).map(page => ({ title: page.title, summary: page.extract?.slice(0, 800), image: page.thumbnail?.source, url: page.fullurl, source: '维基百科' })))
    } else {
      const response = await fetch(`https://baike.deno.dev/item/${encodeURIComponent(term)}`, { signal: AbortSignal.timeout(1800) })
      if (!response.ok) throw new Error('百度百科检索服务暂时无法连接')
      const data = await response.json()
      res.json(data.status === 404 || !data.data ? [] : [{ title: data.data.itemName || term, summary: data.data.description || '', url: `https://baike.baidu.com/item/${encodeURIComponent(term)}`, source: '百度百科' }])
    }
  } catch { res.status(502).json({ error: '百科服务暂时无法连接，请稍后重试，也可直接前往百科检索。' }) }
})
let manualGeneration = false
async function updateEventLibrary({ signal, progress, onReasoning = () => {}, onDelta = () => {}, onUsage }) {
  await fs.mkdir(path.dirname(EVENT_LIBRARY_PATH), { recursive: true })
  return withFileLock(EVENT_LIBRARY_PATH, async () => {
    const now = new Date()
    progress('preparing', '正在读取新闻库…')
    const [{ news }, { rows }] = await Promise.all([loadNews(), readCSV(RESOURCES.prompts.file)])
    const rules = Object.entries(CATEGORIES).map(([key, { label }]) => ({
      key, label, policy: rows.find(row => row.type === label)?.prompt.split('【任务与范围】')[0].trim() || label,
    }))
    signal.throwIfAborted()
    return generateEventLibrary(EVENT_LIBRARY_PATH, news, rules, { now, signal, progress, onReasoning, onDelta, onUsage })
  })
}

app.post('/api/events/generate', async (req, res) => {
  if (!aiStatus().ai) return res.status(503).json({ error: '请在 webapp/.env 配置 DEEPSEEK_API_KEY 后重新启动服务。' })
  if (crawler.running || manualGeneration) return res.status(409).json({ error: '已有采集或生成任务在运行，请稍后重试。' })
  const usageRun = usageStore.start('events')
  manualGeneration = true
  let usageStatus = 'failed', usageIssue = ''
  const usageLines = []
  const streaming = req.get('Accept')?.includes('text/event-stream')
  const controller = new AbortController()
  const disconnect = () => { if (!res.writableEnded) controller.abort() }
  res.on('close', disconnect)
  const emit = (event, data) => {
    if (streaming && !res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  const progress = (phase, message) => {
    usageLines.push(message)
    emit('status', { phase, message })
    if (process.env.NODE_ENV !== 'test') console.log(`[事件库] ${message}`)
  }
  let heartbeat
  try {
    if (streaming) {
      res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
      res.flushHeaders()
      heartbeat = setInterval(() => { if (!res.destroyed) res.write(': keepalive\n\n') }, 15000)
      heartbeat.unref()
    }
    const result = await updateEventLibrary({
      signal: controller.signal, progress,
      onReasoning: text => emit('reasoning', { text }),
      onDelta: text => emit('delta', { text }),
      onUsage: (stage, model, usage, phase, requestId) => usageRun.record(stage, model, usage, phase, requestId),
    })
    usageRun.metadata({ eventCount: result.updatedEventCount, archivedCount: result.archivedEventCount, titleCount: result.revisedTitleCount })
    usageStatus = 'completed'
    if (streaming) { emit('complete', result); res.end() }
    else res.json(result)
  } catch (error) {
    const message = error.status === 409 ? '新闻焦点正在生成，请稍后重试。' : error.message || '事件生成未完成，请稍后重试。'
    usageIssue = message
    if (res.destroyed || res.writableEnded) return
    if (res.headersSent) { emit('error', { message }); res.end() }
    else res.status(error.status || 502).json({ error: message })
  } finally {
    clearInterval(heartbeat)
    usageRun.metadata({ issue: usageIssue, lines: usageLines })
    usageRun.finish(controller.signal.aborted ? 'interrupted' : usageStatus)
    manualGeneration = false
    res.off('close', disconnect)
    controller.abort()
  }
})

const crawler = {
  running: false, stopping: false, stopped: false, action: null, phase: 'idle', startedAt: null, finishedAt: null,
  exitCode: null, eventCount: null, issue: null, stages: {}, lines: [],
}
let crawlerTask
let crawlerController
function python() {
  if (process.env.CRAWLER_PYTHON) return process.env.CRAWLER_PYTHON.includes('/') ? path.resolve(APP_DIR, process.env.CRAWLER_PYTHON) : process.env.CRAWLER_PYTHON
  const local = path.join(APP_DIR, '.venv', 'bin', 'python')
  return existsSync(local) ? local : 'python3'
}
app.get('/api/crawler/status', (_req, res) => res.json(crawler))
app.get('/api/crawler/usage', async (req, res) => {
  const { page = '1' } = req.query
  if (typeof page !== 'string' || !/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page))) {
    return res.status(400).json({ error: '无效的运行记录页码。' })
  }
  const logs = await readCrawlerLogs()
  const result = runHistoryPage(usageStore.list({ summaryOnly: true }), logs, Number(page))
  const records = result.records.map(entry => entry.run ? { ...entry, run: usageStore.readRun(entry.id) ?? { ...entry.run, calls: [] } } : entry)
  res.json({ ...result, records })
})
app.get('/api/crawler/schedule', (_req, res) => res.json({ ...schedule.status(), proxyConfigured: Boolean(crawlerProxy) }))
app.put('/api/crawler/schedule', (req, res) => {
  res.json({ ...schedule.configure(req.body ?? {}), proxyConfigured: Boolean(crawlerProxy) })
})
app.get('/api/crawler/check', async (_req, res) => {
  const child = spawn(python(), [path.join(APP_DIR, 'server', 'crawler.py'), '--check'], { cwd: ROOT, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
  let output = '', settled = false
  const timer = setTimeout(() => child.kill(), 10000)
  child.stdout.on('data', chunk => { output += chunk.toString() })
  child.on('error', () => { if (!settled) { settled = true; clearTimeout(timer); res.json({ ready: false, missing: ['Python 解释器不可用'] }) } })
  child.on('close', () => {
    clearTimeout(timer)
    if (settled) return
    settled = true
    try { res.json(JSON.parse(output)) } catch { res.json({ ready: false, missing: ['采集环境检查失败'] }) }
  })
})
function appendCrawlerLine(line) {
  if (!line.trim()) return
  crawler.lines.push(line.replace(/(?:sk-[\w-]+|AIza[\w-]+|gh[pousr]_[\w]+|AKID\w+)/g, '[redacted]'))
  if (crawler.lines.length > 200) crawler.lines.shift()
}

function reportCrawlerProgress(update) {
  const { phase, done, total, failed, skipped = 0, source } = update ?? {}
  if (!['collecting', 'translating', 'classifying'].includes(phase) ||
      ![done, total, failed, skipped].every(value => Number.isInteger(value) && value >= 0) ||
      failed + skipped > done || done > total) return
  crawler.phase = phase
  crawler.stages[phase] = { done, total, failed, skipped, source: typeof source === 'string' ? source : undefined }
}

async function collectAndUpdateEvents(action, signal, usageRun) {
  const proxy = action === 'collect' ? crawlerProxy : null
  if (proxy) {
    appendCrawlerLine('正在切换采集代理出口…')
    try { await proxy.rotate(signal) }
    catch (error) { signal.throwIfAborted(); throw new Error(error.message.startsWith('采集代理') || error.message.startsWith('暂未找到') ? error.message : '采集代理暂时不可用，本轮采集已跳过。') }
    appendCrawlerLine('采集代理出口已切换。')
  }
  let report
  const child = spawn(python(), ['-u', path.join(APP_DIR, 'server', 'crawler.py'), '--web-status', ...(action === 'classify' ? ['--classify'] : [])], {
    cwd: ROOT, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', NEWSSPY_NEWS_PROXY: proxy?.url ?? '', NEWSSPY_USAGE_EVENTS: '1' }, signal,
  })
  const exitCode = await new Promise((resolve, reject) => {
    const resultPrefix = 'NEWSSPY_CRAWLER_RESULT '
    const progressPrefix = 'NEWSSPY_CRAWLER_PROGRESS '
    const usagePrefix = 'NEWSSPY_CRAWLER_USAGE '
    createInterface({ input: child.stdout }).on('line', line => {
      if (line.startsWith(resultPrefix)) {
        try { report = JSON.parse(line.slice(resultPrefix.length)); usageRun.metadata(report) } catch { report = null }
        return
      }
      if (line.startsWith(usagePrefix)) {
        try { const { stage, model, usage, phase, requestId } = JSON.parse(line.slice(usagePrefix.length)); usageRun.record(stage, model, usage, phase, requestId) } catch { appendCrawlerLine('Token 用量记录失败。') }
        return
      }
      if (line.startsWith(progressPrefix)) {
        try { reportCrawlerProgress(JSON.parse(line.slice(progressPrefix.length))) } catch { /* Ignore malformed progress frames. */ }
        return
      }
      appendCrawlerLine(line)
    })
    createInterface({ input: child.stderr }).on('line', appendCrawlerLine)
    let failure
    child.once('error', error => { failure = error })
    child.once('close', code => { if (failure) reject(failure); else resolve(code ?? 1) })
  })
  signal.throwIfAborted()
  if (!Number.isInteger(report?.sourcesSucceeded) || !Number.isInteger(report?.classificationFailed)) {
    throw new Error('采集未返回有效结果，新闻焦点未更新。')
  }
  if (report.classificationFailed || (action === 'classify' && exitCode !== 0)) {
    throw new Error('有新闻待分类，请重试分类后更新新闻焦点。')
  }
  if (action === 'collect' && !report.sourcesSucceeded) throw new Error('没有来源采集成功，新闻焦点未更新。')
  if (!aiStatus().ai) {
    crawler.phase = 'events'
    throw new Error('请先配置 DeepSeek，再生成事件。')
  }
  crawler.phase = 'events'
  try {
    const result = await updateEventLibrary({ signal, onUsage: (stage, model, usage, phase, requestId) => usageRun.record(stage, model, usage, phase, requestId), progress: (phase, message) => {
      if (phase === 'merging' || phase === 'ranking' || phase === 'saving') crawler.phase = phase
      appendCrawlerLine(message)
    } })
    crawler.eventCount = result.updatedEventCount
    usageRun.metadata({ eventCount: result.updatedEventCount, archivedCount: result.archivedEventCount, titleCount: result.revisedTitleCount })
    appendCrawlerLine(result.message ?? `新闻焦点已更新 ${crawler.eventCount} 条事件。`)
    if (result.archivedEventCount) appendCrawlerLine(`已归档 ${result.archivedEventCount} 条重复事件。`)
    if (result.revisedTitleCount) appendCrawlerLine(`已修订 ${result.revisedTitleCount} 条事件标题。`)
  } catch (error) {
    if (error.status !== 400) throw error
    crawler.issue = error.message
    appendCrawlerLine(error.message)
  }
  // Topic generation does not change the result of a completed collection.
  if (process.env.NODE_ENV !== 'test') {
    try {
      const results = await refreshSectionTopics({ signal, onUsage: (stage, model, usage, phase, requestId) => usageRun.record(stage, model, usage, phase, requestId) })
      usageRun.metadata({ topicsUpdated: results.filter(result => result.updated).length })
      if (results.some(result => result.updated)) appendCrawlerLine('已更新栏目话题。')
    } catch (error) {
      if (signal.aborted) throw error
      appendCrawlerLine('栏目话题更新失败，将在下次采集后重试。')
      usageRun.metadata({ issue: '栏目话题更新失败，将在下次采集后重试。' })
    }
  }
  return exitCode
}

function startCrawler(action, trigger) {
  const usageRun = usageStore.start(action)
  Object.assign(crawler, {
    running: true, stopping: false, stopped: false, action, trigger, phase: action === 'classify' ? 'classifying' : 'collecting',
    startedAt: new Date().toISOString(), finishedAt: null, exitCode: null, eventCount: null, issue: null, stages: {}, lines: [],
  })
  const controller = new AbortController()
  crawlerController = controller
  crawlerTask = collectAndUpdateEvents(action, controller.signal, usageRun)
    .then(code => {
      crawler.exitCode = code
      if (controller.signal.aborted) { crawler.stopped = true; crawler.issue = '停止请求已处理，已写入的数据保留。' }
    })
    .catch(error => {
      crawler.exitCode = 1
      crawler.stopped = controller.signal.aborted
      crawler.issue = crawler.stopped ? '任务已停止，已写入的数据保留。' : error.message
      appendCrawlerLine(crawler.issue)
    })
    .finally(() => {
      usageRun.metadata({ issue: crawler.issue, lines: crawler.lines })
      usageRun.finish(crawler.stopped ? 'interrupted' : crawler.exitCode === 0 ? 'completed' : 'failed')
      Object.assign(crawler, { running: false, stopping: false, finishedAt: new Date().toISOString() })
      crawlerController = undefined
    })
}

app.post('/api/crawler/run', (req, res) => {
  if (crawler.running || manualGeneration) return res.status(409).json({ error: '已有采集或生成任务在运行，请稍后重试。' })
  const action = req.body?.action || 'collect'
  if (!['collect', 'classify'].includes(action)) return res.status(400).json({ error: '未知采集操作' })
  if (req.body?.category && req.body.category !== 'all') return res.status(400).json({ error: '采集已统一到新闻池，请移除栏目参数' })
  startCrawler(action, 'manual')
  res.status(202).json({ started: true })
})
app.post('/api/crawler/stop', (_req, res) => {
  if (!crawler.running || !crawlerController) return res.json({ stopping: false, running: false })
  if (crawler.stopping) return res.status(202).json({ stopping: true, running: true })
  if (crawler.phase === 'saving') return res.status(409).json({ error: '正在保存事件，请等待本次保存完成。' })
  crawler.stopping = true
  appendCrawlerLine('正在停止任务；已写入的数据保留。')
  crawlerController.abort()
  res.status(202).json({ stopping: true, running: true })
})
app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }))
if (process.env.NODE_ENV === 'production') {
  app.use('/assets', serveBrotliAssets(path.join(APP_DIR, 'dist', 'assets')))
  for (const directory of ['fonts', 'assets']) {
    app.use(`/${directory}`, express.static(path.join(APP_DIR, 'dist', directory), {
      immutable: true, maxAge: '1y', index: false, fallthrough: false,
    }))
  }
  app.use(express.static(path.join(APP_DIR, 'dist'), {
    index: false,
    setHeaders: (res, file) => { if (file.endsWith('/index.html')) res.set('Cache-Control', 'no-cache') },
  }))
  app.get('/{*route}', documentNavigation(path.join(APP_DIR, 'dist', 'index.html')))
}
app.use((error, _req, res, _next) => {
  console.error(error.message)
  res.status(error.status || 500).json({ error: error.status ? error.message : '操作未完成，请检查数据文件或稍后重试。' })
})
if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.NODE_ENV === 'production' ? process.env.PORT || 3000 : process.env.API_PORT || 8000)
  const server = app.listen(port, '127.0.0.1', () => console.log(`NewsSPY API: http://127.0.0.1:${port}`))
  const stopPreparedAnalytics = process.env.NODE_ENV === 'production' ? startPreparedAnalytics(() => !crawler.running) : () => {}
  const timer = setInterval(() => {
    if (crawler.running || manualGeneration || !schedule.due()) return
    try { schedule.started(); startCrawler('collect', 'scheduled') }
    catch (error) { console.error('无法记录定时采集状态：', error.code ?? 'unknown') }
  }, 5000)
  timer.unref()
  process.on('SIGTERM', () => {
    clearInterval(timer)
    stopPreparedAnalytics()
    crawlerController?.abort()
    server.close(async () => { await crawlerTask; process.exit(0) })
  })
}
