import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { get as httpGet } from 'node:http'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { stringify } from 'csv-stringify/sync'
import { readSSE } from '../shared/sse.mjs'
import { analysisSampleRef, similarReportIds, unpackAnalysis } from '../shared/analysis-wire.mjs'
import { generateEventLibrary, readEventLibrary } from '../server/event-library.mjs'
import { createUsageStore } from '../server/token-usage.mjs'
import { foldEventReprints, foldReprints, indexReprints } from '../shared/reprints.mjs'

function deepSeekReply(content, finish_reason = 'stop', done = true) {
  const frames = [
    { choices: [{ delta: { role: 'assistant', content: '' }, finish_reason: null }] },
    { choices: [{ delta: { content }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason }] },
  ]
  return new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + (done ? 'data: [DONE]\n\n' : ''), { headers: { 'Content-Type': 'text/event-stream' } })
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'newsspy-test-'))
process.env.NEWSSPY_DATA_ROOT = root
process.env.NODE_ENV = 'test'
process.env.DEEPSEEK_API_KEY = ''
delete process.env.DEEPSEEK_MODEL
const columns = ['newsID', 'title', 'translated_title', 'media', 'publish_time', 'body', 'translated_body', 'news_img', 'url']
const uid = id => createHash('sha256').update(`https://example.com/${id}`).digest('hex').slice(0,24)
const row = (id, time, partial = {}) => ({ newsID: id, title: '经济 新闻', translated_title: '经济贸易政策', media: '测试媒体', publish_time: time, body: '', translated_body: '经济政策变化', news_img: '', url: `https://example.com/${id}`, ...partial })
for (const directory of ['newslist', 'resources', 'logging']) await fs.mkdir(path.join(root, directory))
async function csv(file, records, fields) { await fs.writeFile(path.join(root, file), stringify(records, { header: true, columns: fields, bom: true })) }
const pool = new DatabaseSync(path.join(root, 'newslist/news.sqlite'))
try {
  pool.exec(await fs.readFile(new URL('../shared/news-schema.sql', import.meta.url), 'utf8'))
  pool.exec("INSERT INTO pool_meta VALUES ('category_schema','2')")
  const insert = pool.prepare(`INSERT INTO news (uid, ${columns.join(', ')}, canonical_url, created_at, updated_at)
    VALUES (${Array(columns.length + 4).fill('?').join(', ')})`)
  const category = pool.prepare('INSERT INTO news_categories VALUES (?, ?)')
  const alias = pool.prepare('INSERT INTO news_aliases VALUES (?, ?)')
  for (const [section, news] of [
    ['global', row('old', '2025-01-01 12:00')],
    ['global', row('new', '2025-11-18 19:05')],
    ['taiwan', row('tw', '2025-11-17 18:00')],
    ['finance', row('finance', '2025-11-18 19:06')],
    ['ai', row('ai', '2025-11-16 12:00', { title: 'AI model update', media: 'TechCrunch' })],
  ]) {
    const id = uid(news.newsID)
    insert.run(id, ...columns.map(key => news[key]), news.url, news.publish_time, news.publish_time)
    category.run(id, section)
    alias.run(`legacy:${section}:${news.newsID}`, id)
  }
  pool.prepare('INSERT INTO invalid_news VALUES (?, ?, ?)').run('historical-fixture', 2, JSON.stringify(row('bad', '')))
} finally { pool.close() }
await csv('resources/replacement_for_translation.csv', [{ Traditional: '经济', Simplified: '金融' }], ['Traditional', 'Simplified'])
await csv('resources/replacement.csv', [{ Traditional: 'A+B', Simplified: '测试' }], ['Traditional', 'Simplified'])
await csv('resources/news_logos.csv', [{ Source: '测试媒体', LogoURL: 'https://example.com/logo.png' }], ['Source', 'LogoURL'])
await csv('resources/ai_task.csv', [
  { type: '全球资讯', prompt: '合并经济新闻，按重要程度排序。' },
  { type: '中国政治', prompt: '关注有实质进展的中央政策和反腐问责。' },
  { type: '中国财经', prompt: '聚合中国财经事件，核对数据单位与时间口径。' },
  { type: 'AI 动态', prompt: '聚合AI模型和工具发布，区分观点与已验证事实。' },
], ['type', 'prompt'])
await csv('resources/svg_codes.csv', [{ item: '主页', code: '<svg />' }], ['item', 'code'])
await csv('logging/crawler_log.csv', [{ time: '2025-11-18 19:10', file: './newslist/news.sqlite', amount: '2', status: '无失败爬虫' }], ['time', 'file', 'amount', 'status'])
await fs.writeFile(path.join(root, 'chat_result.txt'), '```json\n[{"incident":"🌐 经济政策","description":"摘要","newsID":["new"]}]\n```\n生成时间：2025-11-18 19:10')
const data = await import('../server/data.mjs')
const nlp = await import('../server/nlp.mjs')
const { app, documentNavigation } = await import('../server/index.mjs')
const { createNavigationHandler } = await import('../server/navigation.mjs')
const navigationFile = fileURLToPath(new URL('../index.html', import.meta.url))
const legacyNavigationFile = path.join(root, 'legacy-index.html')
const summaryNavigationFile = path.join(root, 'summary-index.html')
const navigationTemplate = await fs.readFile(navigationFile, 'utf8')
await fs.writeFile(legacyNavigationFile, navigationTemplate.replace('<!-- newsspy-navigation:fragmented -->', '<!-- newsspy-navigation -->'))
await fs.writeFile(summaryNavigationFile, navigationTemplate.replace('<!-- newsspy-navigation:fragmented -->', '<!-- newsspy-navigation:summary -->'))
app.get('/navigation-fixture', createNavigationHandler(navigationFile, async () => ({ label: '样本文字 </script> & 中文' })))
app.get('/legacy-navigation-fixture', createNavigationHandler(legacyNavigationFile, async (_req, query) => ({ encoding: query.analysis })))
app.get('/summary-navigation-fixture', createNavigationHandler(summaryNavigationFile, async (_req, query) => ({ encoding: query.analysis })))
app.get('/events/script-fixture', createNavigationHandler(navigationFile, async (_req, { view }) => ({
  user: { id: 1 },
  reading: { scope: view, data: { news: [], eventLibrary: { events: [{
    eventId: 'script-fixture', incident: '<script>alert(1)</script>', description: '<img src=no>',
  }] } } },
})))
app.get('/{*route}', documentNavigation(navigationFile))
const { openAccounts } = await import('../server/accounts.mjs')
const accounts = openAccounts(root)
const testPassword = 'news-test-password-2026'
await accounts.create('editor', testPassword, 'admin')
accounts.close()
const server = app.listen(0, '127.0.0.1')
await new Promise(resolve => server.once('listening', resolve))
const base = `http://127.0.0.1:${server.address().port}`
async function login(username, password = testPassword) {
  return fetch(`${base}/api/auth/login`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
}
const adminLogin = await login('editor')
assert.equal(adminLogin.status, 200)
const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0]
function request(route, options = {}, cookie = adminCookie) {
  return fetch(`${base}${route}`, { ...options, headers: { Origin: base, Cookie: cookie, ...options.headers } })
}
after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(root, { recursive: true, force: true }) })

function navigate(route, cookie = adminCookie) {
  return new Promise((resolve, reject) => {
    httpGet(base + route, { headers: { Cookie: cookie, Accept: 'text/html',
      'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } }, async response => {
      try {
        const chunks = []
        for await (const chunk of response) chunks.push(chunk)
        resolve(new Response(Buffer.concat(chunks), { status: response.statusCode, headers: response.headers }))
      } catch (error) { reject(error) }
    }).on('error', reject)
  })
}
async function embeddedSession(response) {
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.match(response.headers.get('vary'), /Cookie/)
  assert.match(response.headers.get('vary'), /Sec-Fetch-Mode/)
  const html = await response.text()
  return JSON.parse(html.match(/<script id="newsspy-navigation" type="application\/json">([^<]*)<\/script>/)[1])
}

test('document navigation shares canonical private session data and keeps static requests unpersonalized', async () => {
  const anonymous = await embeddedSession(await navigate('/', ''))
  assert.deepEqual(anonymous, { user: null, initialized: true })
  const invalid = await embeddedSession(await navigate('/', 'newsspy_session=' + '1'.repeat(64)))
  assert.deepEqual(invalid, anonymous)
  const signedIn = await embeddedSession(await navigate('/archive?dummy=1&q=%20经济%20'))
  assert.equal(signedIn.user.username, 'editor')
  assert.equal(signedIn.reading.scope, '/archive?q=%E7%BB%8F%E6%B5%8E')
  assert.ok(signedIn.reading.data.archive.page)
  const staticResponse = await request('/archive?dummy=1&q=%20经济%20')
  assert.equal(staticResponse.headers.get('cache-control'), 'no-cache')
  const staticHtml = await staticResponse.text()
  assert.doesNotMatch(staticHtml, /id="newsspy-navigation"/)
  assert.match(staticHtml, /\/\* navigation-session \*\/ false/)
  assert.equal((await embeddedSession(await navigate('/navigation-fixture'))).label, '样本文字 </script> & 中文')
  assert.equal((await embeddedSession(await navigate('/legacy-navigation-fixture'))).encoding, 'indexed')
  assert.equal((await embeddedSession(await navigate('/summary-navigation-fixture'))).encoding, 'summary')
  const preview = await (await navigate('/events/script-fixture')).text()
  assert.match(preview, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(preview, /&lt;img src=no&gt;/)
  assert.doesNotMatch(preview, /<img src=no>|<script>alert\(1\)/)
  assert.ok(preview.indexOf('id="newsspy-reading-preview"') < preview.indexOf('id="newsspy-navigation"'))
})

test('reader sessions can browse but cannot run admin actions and are revoked on disable', async () => {
  assert.equal((await request('/api/bootstrap', {}, '')).status, 401)
  assert.equal((await request('/resources/ai_task.csv', {}, '')).status, 404)
  const json = { 'Content-Type': 'application/json' }
  const create = await request('/api/admin/accounts', { method: 'POST', headers: json, body: JSON.stringify({ username: 'subscriber', password: testPassword, role: 'reader' }) })
  assert.equal(create.status, 201)
  const reader = await create.json()
  assert.deepEqual(Object.keys(reader).sort(), ['enabled', 'id', 'role', 'username'])
  assert.equal((await login('subscriber', 'incorrect')).status, 401)
  const signedIn = await login('subscriber')
  assert.equal(signedIn.status, 200)
  const cookie = signedIn.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Lax/)
  const readerCookie = cookie.split(';')[0]
  const read = await request('/api/bootstrap', {}, readerCookie)
  assert.equal(read.status, 200)
  assert.deepEqual((await read.json()).logs, [])
  assert.equal((await request('/api/admin/accounts', {}, readerCookie)).status, 403)
  assert.equal((await request('/api/crawler/run', { method: 'POST' }, readerCookie)).status, 403)
  assert.equal((await request('/api/crawler/schedule', {}, readerCookie)).status, 403)
  assert.equal((await request('/api/crawler/usage', {}, readerCookie)).status, 403)
  assert.equal((await request('/api/crawler/schedule', { method: 'PUT', headers: json, body: '{"enabled":true,"intervalMinutes":60}' }, readerCookie)).status, 403)
  assert.equal((await request('/api/events/generate', { method: 'POST' }, readerCookie)).status, 403)
  assert.equal((await request('/api/reading/event-draft-reports', {}, readerCookie)).status, 403)
  const readerSession = await embeddedSession(await navigate('/admin', readerCookie))
  assert.equal(readerSession.user.role, 'reader')
  assert.deepEqual(readerSession.reading.data.logs, [])
  const disabled = await request(`/api/admin/accounts/${reader.id}`, { method: 'PATCH', headers: json, body: '{"enabled":false}' })
  assert.equal(disabled.status, 200)
  assert.equal((await request('/api/bootstrap', {}, readerCookie)).status, 401)
  assert.equal((await embeddedSession(await navigate('/admin', readerCookie))).user, null)
})

test('password change and logout invalidate server sessions', async () => {
  const json = { 'Content-Type': 'application/json' }
  const newPassword = 'replacement-test-password-2026'
  const create = await request('/api/admin/accounts', { method: 'POST', headers: json, body: JSON.stringify({ username: 'new-reader', password: testPassword, role: 'reader' }) })
  assert.equal(create.status, 201)
  const oldCookie = (await login('new-reader')).headers.get('set-cookie').split(';')[0]
  assert.equal((await request('/api/auth/password', { method: 'PUT', headers: json, body: JSON.stringify({ currentPassword: testPassword, password: newPassword }) }, oldCookie)).status, 200)
  assert.equal((await request('/api/bootstrap', {}, oldCookie)).status, 401)
  assert.equal((await login('new-reader')).status, 401)
  const newCookie = (await login('new-reader', newPassword)).headers.get('set-cookie').split(';')[0]
  assert.equal((await request('/api/auth/logout', { method: 'POST' }, newCookie)).status, 200)
  assert.equal((await request('/api/bootstrap', {}, newCookie)).status, 401)
})
test('timestamp validation rejects missing dates and impossible calendar dates', () => { assert.equal(data.validTime('2025-02-30 10:00'), false); assert.equal(data.validTime('2024-02-29 10:00'), true); assert.equal(data.validTime(''), false) })
test('news is sorted before pagination and invalid timestamps are accounted for', async () => {
  const result = await data.loadNews(); assert.equal(result.news[0].newsID, 'finance'); assert.equal(result.news[1].newsID, 'new'); assert.equal(result.invalid, 1); assert.equal(result.rawTotal, 6)
})
test('CSV parsing strips BOM from column names', async () => assert.deepEqual((await data.readCSV('resources/svg_codes.csv')).rows[0], { item: '主页', code: '<svg />' }))
test('dictionary replacement escapes regexp punctuation and permits empty replacements', () => { assert.equal(data.replaceText('A+B AAB', [{ Traditional: 'A+B', Simplified: '测试' }]), '测试 AAB'); assert.equal(data.replaceText('删除词', [{ Traditional: '删除', Simplified: '' }]), '词') })
test('AI output parses markdown fences and replaces emoji icons in headlines', async () => { const result = await data.readEvents('global'); assert.equal(result.events[0].incident, '经济政策'); assert.equal(result.generatedAt, '2025-11-18 19:10') })
test('country flags and joined emoji sequences are removed from old event labels', () => { assert.equal(data.stripEmoji('🇨🇳 中国新闻'), '中国新闻'); assert.equal(data.stripEmoji('👩‍💻 科技新闻'), '科技新闻') })
test('Chinese NLP extracts words rather than entire unspaced titles', () => { const words = nlp.tokenize('中国经济政策影响国际贸易'); assert.ok(words.length > 2); assert.ok(words.every(w => w.length > 1)); assert.ok(!words.includes('中国经济政策影响国际贸易')) })
test('analytics constructs a real cooccurrence graph and full media distribution', () => { const result = nlp.analyze([row('1', ''), row('2', '')]); assert.ok(result.nodes.length > 0); assert.ok(result.links.length > 0); assert.equal(result.media[0].value, 2) })
test('admin save makes backup and refuses stale versions', async () => {
  const original = await data.getResource('replacements')
  const saved = await data.saveResource('replacements', [{ Traditional: 'A', Simplified: 'B' }], original.version)
  assert.notEqual(saved.version, original.version); assert.equal((await data.listBackups('replacements')).length, 1)
  await assert.rejects(data.saveResource('replacements', original.rows, original.version), { status: 409 })
  const restored = await data.restoreResource('replacements', saved.backup, saved.version)
  assert.deepEqual(restored.rows, original.rows); assert.equal((await data.listBackups('replacements')).length, 2)
})
test('admin resource allowlist blocks arbitrary filesystem access', async () => await assert.rejects(data.getResource('../.env'), { status: 404 }))
test('admin schedule endpoint accepts daily windows and rejects invalid changes atomically', async () => {
  const json = { 'Content-Type': 'application/json' }
  const config = { enabled: true, intervalMinutes: 60, dailyWindow: { start: '11:00', end: '23:00', intervalMinutes: 90, offHoursIntervalMinutes: 360 } }
  const response = await request('/api/crawler/schedule', { method: 'PUT', headers: json, body: JSON.stringify(config) })
  assert.equal(response.status, 200)
  const saved = await response.json()
  assert.deepEqual(saved.dailyWindow, config.dailyWindow)
  assert.ok(Date.parse(saved.nextRunAt) > Date.now())
  const invalid = await request('/api/crawler/schedule', { method: 'PUT', headers: json, body: JSON.stringify({ ...config, dailyWindow: { ...config.dailyWindow, intervalMinutes: 0 } }) })
  assert.equal(invalid.status, 400)
  assert.deepEqual(await (await request('/api/crawler/schedule')).json(), saved)
  const disabled = await request('/api/crawler/schedule', { method: 'PUT', headers: json, body: JSON.stringify({ ...config, enabled: false }) })
  assert.equal((await disabled.json()).nextRunAt, null)
})
test('empty resource tables retain column names so records can be added again', async () => {
  const original = await data.getResource('replacements')
  const empty = await data.saveResource('replacements', [], original.version)
  assert.deepEqual(empty.columns, ['Traditional', 'Simplified']); assert.equal(empty.rows.length, 0)
  await data.saveResource('replacements', original.rows, empty.version)
})
test('API bootstrap returns the real sorted data, counts and an empty finance summary before first generation', async () => { const response = await request('/api/bootstrap'); const body = await response.json(); assert.equal(response.status, 200); assert.equal(body.news.length, 5); assert.equal(body.categories.global.count, 2); assert.equal(body.capabilities.ai, false); assert.deepEqual(body.events.finance, { events: [], generatedAt: null }); assert.deepEqual(body.events.ai, { events: [], generatedAt: null }); assert.equal(body.categories.ai.count, 1) })
test('a fresh checkout without a crawler log still loads the workspace', async () => {
  const log = path.join(root, 'logging/crawler_log.csv')
  const backup = `${log}.test-backup`
  await fs.rename(log, backup)
  try {
    const response = await request('/api/bootstrap')
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json()).logs, [])
    assert.deepEqual(await (await request('/api/crawler/usage')).json(), { records: [], page: 1, pageSize: 20, total: 0 })
  } finally { await fs.rename(backup, log) }
})
test('run history merges legacy collection records before paginating and keeps standalone event runs', async () => {
  const file = 'logging/crawler_log.csv'
  const stored = path.join(root, 'webapp/.runtime/token-usage')
  const original = await fs.readFile(path.join(root, file))
  const logs = Array.from({ length: 22 }, (_, index) => ({
    time: `2025-10-01 09:${String(index).padStart(2, '0')}`, file: './newslist/news.sqlite', amount: index, status: '无失败爬虫',
  }))
  try {
    await csv(file, logs, ['time', 'file', 'amount', 'status'])
    const usage = createUsageStore(root)
    const collection = usage.start('collect')
    collection.metadata({ added: 1, logTime: logs[1].time })
    collection.finish('completed')
    const generation = usage.start('events')
    generation.metadata({ eventCount: 7 })
    generation.finish('completed')
    const response = await request('/api/crawler/usage')
    assert.equal(response.status, 200)
    const first = await response.json()
    const second = await (await request('/api/crawler/usage?page=2')).json()
    assert.equal(first.page, 1)
    assert.equal(first.records.length, 20)
    assert.equal(first.total, 23)
    assert.equal(second.page, 2)
    assert.equal(second.total, 23)
    assert.deepEqual(second.records.map(item => item.log.amount), ['3', '2', '0'])
    assert.equal(new Set([...first.records, ...second.records].map(item => item.id)).size, 23)
    assert.equal(first.records.find(item => item.run?.kind === 'collect').log.amount, '1')
    assert.equal(first.records.find(item => item.run?.kind === 'events').run.eventCount, 7)
    assert.deepEqual(await (await request('/api/crawler/usage?page=999')).json(), second)
    for (const query of ['0', '-1', '1.5', '9007199254740992', '1&page=2']) {
      assert.equal((await request(`/api/crawler/usage?page=${query}`)).status, 400)
    }
    assert.deepEqual((await (await request('/api/bootstrap')).json()).logs, [])
  } finally {
    await fs.writeFile(path.join(root, file), original)
    await fs.rm(stored, { recursive: true, force: true })
  }
})
test('route snapshots keep detail and admin requests from transferring the news archive', async () => {
  const scope = `/news/${uid('new')}`
  const sessionPath = `/api/auth/session?${new URLSearchParams({ view: scope })}`
  assert.equal((await (await request(sessionPath, {}, '')).json()).reading, undefined)
  const { reading } = await (await request(sessionPath)).json()
  assert.equal(reading.scope, scope)
  assert.deepEqual(reading.data.news.map(report => report.uid), [uid('new'), uid('old')])
  const archive = await (await request('/api/reading?scope=/archive')).json()
  assert.equal(archive.news.length, 5)
  const results = await (await request(`/api/reading?${new URLSearchParams({ scope: '/archive?q=金融&category=global' })}`)).json()
  assert.deepEqual(results.archive.cardIds, [uid('new'), uid('old')])
  assert.equal(results.archive.publishers.includes('TechCrunch'), true)
  const exported = await (await request(`/api/archive/export?${new URLSearchParams({ filters: 'q=金融&category=global' })}`)).json()
  assert.deepEqual(exported.map(row => row.uid), results.archive.cardIds)
  const admin = await (await request('/api/reading?scope=/admin')).json()
  assert.equal(admin.news.length, 0)
  assert.deepEqual(admin.logs, [])
  assert.equal((await request('/api/reading?scope=/unknown')).status, 404)
})
test('archive pages preserve filtering, report order and access control across offsets', async () => {
  const filters = 'q=金融&category=global'
  const url = '/api/auth/session?' + new URLSearchParams({ view: '/archive?' + filters, archive: 'paged' })
  const { reading: { data: first } } = await (await request(url)).json()
  const { version, total, originalTotal, nextOffset } = first.archive.page
  assert.equal(total, 2)
  assert.equal(originalTotal, 2)
  assert.equal(nextOffset, null)
  assert.deepEqual(first.archive.cardIds, [uid('new'), uid('old')])
  const pageURL = '/api/archive/page?' + new URLSearchParams({ filters, version, fold: '0', offset: '1' })
  assert.equal((await request(pageURL, {}, '')).status, 401)
  const next = await request(pageURL)
  assert.equal(next.headers.get('cache-control'), 'no-store')
  assert.deepEqual((await next.json()).cardIds, [uid('old')])
  assert.equal((await request(pageURL.replace(version, '00000000-0000-4000-8000-000000000000'))).status, 409)
})
test('home and paged analysis samples keep private reads bounded while following news revisions', async () => {
  const anonymous = await request('/api/auth/session?view=home', {}, '')
  assert.equal(anonymous.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await anonymous.json(), { user: null, initialized: true })
  assert.equal((await request('/api/home', {}, '')).status, 401)
  assert.equal((await (await request('/api/auth/session')).json()).home, undefined)

  const db = new DatabaseSync(path.join(root, 'newslist/news.sqlite'))
  const insert = db.prepare(`INSERT INTO news (uid, ${columns.join(', ')}, canonical_url, created_at, updated_at)
    VALUES (${Array(columns.length + 4).fill('?').join(', ')})`)
  const addCategory = db.prepare('INSERT INTO news_categories VALUES (?, ?)')
  const added = []
  try {
    db.exec('BEGIN')
    for (let i = 0; i < 80; i++) {
      const id = `preview-${String(i).padStart(2, '0')}`
      const report = row(id, '2026-01-10 09:00', { title: id, translated_title: id })
      insert.run(id, ...columns.map(key => report[key]), report.url, report.publish_time, report.publish_time)
      addCategory.run(id, 'global')
      added.push(id)
    }
    db.exec('COMMIT')

    const response = await request('/api/auth/session?view=home')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { home, user } = await response.json()
    assert.equal(user.username, 'editor')
    assert.equal(home.categories.global.count, 82)
    assert.equal(home.logs, undefined)
    assert.equal(home.news.find(report => report.uid === 'preview-00').translated_body, '金融政策变化')
    assert.equal(home.cardIds.includes('preview-79'), false)
    assert.ok(home.events.global.events[0].newsID.includes(uid('new')))
    assert.ok(home.news.some(report => report.uid === uid('new')))
    assert.deepEqual(await (await request('/api/home')).json(), home)
    const compact = await (await request('/api/auth/session?view=home&home=compact')).json()
    assert.equal(compact.home.partial, undefined)
    assert.deepEqual(compact.home.cardIds, home.cardIds)
    assert.equal(compact.home.news.find(report => report.uid === 'preview-00').translated_body, '金融政策变化')
    assert.equal(compact.home.news.find(report => report.uid === 'preview-00').body, undefined)
    assert.equal((await request('/api/home?home=sections', {}, '')).status, 401)

    const post = (route, body, cookie) => request(route, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, cookie)
    const sampleRoute = '/api/reading/articles/page', exportRoute = '/api/reading/articles'
    const sampleIds = [...added, uid('ai'), uid('new'), added[0], 'missing']
    assert.equal((await post(sampleRoute, { ids: sampleIds, chronological: true }, '')).status, 401)
    assert.equal((await post(sampleRoute, { ids: sampleIds, offset: 20, chronological: true })).status, 400)
    const responsePage = await post(sampleRoute, { ids: sampleIds, chronological: true })
    assert.equal(responsePage.headers.get('cache-control'), 'no-store')
    const first = await responsePage.json()
    assert.equal(first.total, 82)
    assert.equal(first.mediaCount, 2)
    assert.equal(first.news.length, 20)
    assert.equal(first.nextOffset, 20)
    assert.deepEqual(first.news.slice(0, 2).map(report => report.uid), [uid('ai'), uid('new')])
    assert.equal(first.news[0].body, undefined)
    const options = { version: first.version, offset: first.nextOffset }
    const second = await (await post(sampleRoute, options)).json()
    assert.equal(second.total, first.total)
    assert.equal(second.mediaCount, first.mediaCount)
    const exported = await (await post(exportRoute, { version: first.version })).json()
    assert.equal(exported.length, first.total)
    assert.deepEqual([...first.news, ...second.news].map(report => report.uid), exported.slice(0, 40).map(report => report.uid))
    const otherAccounts = openAccounts(root)
    try { await otherAccounts.create('sample-reader', testPassword, 'reader') } finally { otherAccounts.close() }
    const readerCookie = (await login('sample-reader')).headers.get('set-cookie').split(';')[0]
    assert.equal((await post(sampleRoute, options, readerCookie)).status, 409)
    assert.equal((await post(exportRoute, { version: first.version }, readerCookie)).status, 409)
    const statQuery = { filters: '', period: 'all' }
    const classic = await (await post('/api/analytics/selection', statQuery)).json()
    const packedResponse = await post('/api/analytics/selection', { ...statQuery, encoding: 'indexed' })
    assert.equal(packedResponse.headers.get('cache-control'), 'no-store')
    const packet = await packedResponse.json()
    const analysis = unpackAnalysis(packet)
    assert.deepEqual({ ...analysis, generatedAt: classic.generatedAt }, classic)
    const saved = JSON.parse(await fs.readFile(path.join(root, 'webapp/.runtime/analytics/all.json'), 'utf8'))
    assert.equal(JSON.parse(saved.json).sample, undefined)
    assert.equal(saved.expiresAt, Number.MAX_SAFE_INTEGER)
    const reused = unpackAnalysis(await (await post('/api/analytics/selection', { ...statQuery, encoding: 'indexed' })).json())
    assert.equal(reused.generatedAt, analysis.generatedAt)
    const all = analysisSampleRef(analysis.ids)
    assert.ok(all)
    assert.ok(analysisSampleRef(similarReportIds(analysis)))
    const sampleBody = { ...all, chronological: false }
    const page = await (await post(sampleRoute, sampleBody)).json()
    const fullSample = await (await post(exportRoute, all)).json()
    assert.equal(page.total, classic.analyzedCount)
    assert.deepEqual(page.news.map(report => report.uid), fullSample.slice(0,20).map(report => report.uid))
    assert.equal((await post(sampleRoute, sampleBody, readerCookie)).status, 409)
    assert.equal((await post(sampleRoute, { ...sampleBody, group: packet.groups.length })).status, 400)
    const summary = await (await post('/api/analytics/selection', { ...statQuery, encoding: 'summary' })).json()
    assert.equal(summary.encoding, 'summary')
    assert.equal(summary.reportIds, undefined)
    assert.equal(summary.groups, undefined)
    assert.deepEqual(summary.statistics, packet.statistics)
    assert.deepEqual(summary.groupSizes, packet.groups.map(group => group.length))
    const summarized = unpackAnalysis(summary)
    assert.equal(summarized.ids.count, classic.analyzedCount)
    const summarizedPage = await (await post(sampleRoute, { ...summarized.ids, chronological: false })).json()
    assert.deepEqual(summarizedPage.news, page.news)
    const fullStatistics = `/api/analytics/samples/${summary.sample}`
    assert.deepEqual(unpackAnalysis(await (await request(fullStatistics)).json()), analysis)
    assert.equal((await request(fullStatistics, {}, '')).status, 401)
    assert.equal((await request(fullStatistics, {}, readerCookie)).status, 409)
    assert.equal((await post(sampleRoute, { ...summarized.ids, chronological: false }, readerCookie)).status, 409)
    const reusedSummary = await (await post('/api/analytics/selection', { ...statQuery, encoding: 'summary' })).json()
    assert.equal(reusedSummary.sample, summary.sample)
    const preview = await (await post('/api/analytics/selection', { ...statQuery, encoding: 'preview' })).json()
    assert.equal(preview.sample, summary.sample)
    assert.equal(preview.deferred, true)
    assert.deepEqual(preview.statistics.groups, summary.statistics.groups.slice(0, 6))
    assert.equal(preview.statistics.summary.groupCount, summary.statistics.groups.length)
    assert.deepEqual(preview.statistics.words, [])
    const groups = (await (await request(fullStatistics + '?view=groups')).json()).statistics
    assert.deepEqual(groups.groups, summary.statistics.groups)
    const exploration = (await (await request(fullStatistics + '?view=exploration')).json()).statistics
    for (const key of ['words', 'nodes', 'links']) assert.deepEqual(exploration[key], summary.statistics[key])
    assert.equal((await request(fullStatistics + '?view=exploration', {}, readerCookie)).status, 409)
    assert.equal((await request(fullStatistics + '?view=groups', {}, '')).status, 401)
    assert.equal((await request(fullStatistics + '?view=other')).status, 400)
    const sessionWithAnalysis = '/api/auth/session?view=%2Fanalytics&archive=paged&analysis=indexed'
    const initial = (await (await request(sessionWithAnalysis)).json()).reading.data.initialAnalysis
    assert.equal(initial.encoding, 'indexed')
    assert.ok(analysisSampleRef(unpackAnalysis(initial).ids))

    db.prepare('UPDATE news SET translated_title = ? WHERE uid = ?').run('首页更新验证', 'preview-00')
    const refreshed = await (await request('/api/home')).json()
    assert.equal(refreshed.news.find(report => report.uid === 'preview-00').translated_title, '首页更新验证')
    assert.equal((await (await request('/api/bootstrap')).json()).news.length, 85)
    assert.equal((await post(sampleRoute, options)).status, 409)
    assert.equal((await post(exportRoute, { version: first.version })).status, 409)
    assert.equal((await post(sampleRoute, sampleBody)).status, 409)
    assert.deepEqual(unpackAnalysis(await (await request(fullStatistics)).json()), analysis)
    assert.equal((await (await post(sampleRoute, { ...summarized.ids, chronological: false })).json()).total, page.total)
    const recomputed = unpackAnalysis(await (await post('/api/analytics/selection', { ...statQuery, encoding: 'indexed' })).json())
    assert.notEqual(recomputed.generatedAt, analysis.generatedAt)
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
    db.exec('BEGIN')
    for (const id of added) {
      db.prepare('DELETE FROM news_categories WHERE uid = ?').run(id)
      db.prepare('DELETE FROM news WHERE uid = ?').run(id)
    }
    db.exec('COMMIT')
    db.close()
  }
})
test('analytics API returns one consistent sample, validates ranges, and rejects malformed selections', async () => {
  const invoke = body => request('/api/analytics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const response = await invoke({ ids: [uid('new'),uid('finance'),uid('old')], period: 'custom', start: '2025-11-18 00:00', end: '2025-11-19 00:00' })
  assert.equal(response.status,200)
  const result = await response.json()
  assert.equal(result.version,2)
  assert.equal(result.analyzedCount,2)
  assert.equal(result.timeline.reduce((sum,bucket)=>sum+bucket.count,0),2)
  assert.equal(result.media.reduce((sum,medium)=>sum+medium.value,0),2)
  assert.equal((await invoke({ids:['x'],period:'invalid'})).status,400)
  assert.equal((await invoke({ids:[{}]})).status,400)
  assert.equal((await invoke({ids:[],period:'custom',start:'2026-02-30',end:'2026-03-02'})).status,400)
  const search = 'q=金融&category=global'
  const route = await (await request('/api/reading?' + new URLSearchParams({
    scope: '/analytics?' + search, archive: 'paged',
  }))).json()
  assert.equal(route.archive.analytics, true)
  assert.deepEqual(route.news, [])
  const selected = await request('/api/analytics/selection', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filters: search, period: 'all' }) })
  assert.equal(selected.status, 200)
  assert.deepEqual(new Set((await selected.json()).ids), new Set([uid('new'), uid('old')]))
})
test('analysis deep links reuse the API result and preserve their filters, window, and authorization', async () => {
  const filters = new URLSearchParams({ q: '金融', category: 'global', from: '2025-11-18', to: '2025-11-18' })
  const route = '/archive?view=analysis&' + filters
  const session = await embeddedSession(await navigate(route))
  const { initialAnalysis, initialAnalysisExpiresAt } = session.reading.data
  assert.equal(initialAnalysis.encoding, 'summary')
  assert.equal(initialAnalysis.deferred, true)
  assert.ok(initialAnalysisExpiresAt > Date.now())
  const analysis = unpackAnalysis(initialAnalysis)
  assert.equal(analysis.window.period, 'custom')
  assert.equal(analysis.window.end, '2025-11-18T16:00:00.000Z')
  assert.equal(analysis.analyzedCount, 1)
  const selection = await request('/api/analytics/selection', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filters: String(filters), encoding: 'preview', period: 'custom',
      start: '2025-11-18 00:00:00', end: '2025-11-18T16:00:00.000Z' }) })
  assert.equal(selection.status, 200)
  assert.deepEqual(await selection.json(), initialAnalysis)
  const saved = await request('/api/analytics/samples/' + initialAnalysis.sample)
  assert.deepEqual(unpackAnalysis(await saved.json()).ids, [uid('new')])
  assert.deepEqual(await embeddedSession(await navigate(route, '')), { user: null, initialized: true })
  assert.equal((await request('/api/analytics/samples/' + initialAnalysis.sample, {}, '')).status, 401)
  const invalid = await embeddedSession(await navigate('/analytics?from=2025-11-19&to=2025-11-18'))
  assert.equal(invalid.reading.data.initialAnalysis, undefined)
  assert.equal(invalid.reading.data.archive.analytics, true)
})
test('foreign origins cannot mutate local data', async () => { const response = await request('/api/admin/global', { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' }, body: '{}' }); assert.equal(response.status, 403) })
test('only the event library can generate summaries', async () => {
  assert.equal((await request('/api/topics/unknown')).status, 404)
  assert.equal((await request('/api/ai/global/generate', { method: 'POST' })).status, 404)
  assert.equal((await request('/api/events/generate', { method: 'POST' })).status, 503)
  const health = await (await fetch(`${base}/api/health`)).json()
  assert.equal(health.aiWindowHours, 8)
})

test('the pool supports multi-label membership, stable aliases, atomic edits, restore and conflict protection', async () => {
  const initial = await data.getResource('pool')
  const saved = await data.saveResource('pool', initial.rows.map(row => row.newsID === 'ai' ? {...row,categories:'china|finance|ai'} : row), initial.version)
  try {
    const bootstrap = await data.bootstrap()
    assert.equal(bootstrap.news.length,5)
    assert.equal(bootstrap.categories.finance.count,2)
    assert.equal(bootstrap.categories.china.count,1)
    assert.equal(bootstrap.categories.ai.count,1)
    assert.equal(bootstrap.pool.multiCategory,1)
    assert.equal(bootstrap.news.find(row=>row.newsID==='ai').classification_status,'manual')
    assert.equal(bootstrap.news.find(row=>row.newsID==='ai').uid,uid('ai'))
    assert.ok(bootstrap.news.find(row=>row.newsID==='ai').aliases.includes('legacy:ai:ai'))
    await assert.rejects(data.saveResource('pool',initial.rows,initial.version),{status:409})
    await assert.rejects(data.saveResource('pool',saved.rows.map(row=>row.newsID==='ai'?{...row,categories:'unknown'}:row),saved.version),{status:400})
    assert.equal((await data.getResource('pool')).version,saved.version)
    // A category route rejects the obsolete file-oriented collection contract.
    assert.equal((await request('/api/crawler/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:'finance'})})).status,400)
    const removed = await data.saveResource('pool',saved.rows.filter(row=>row.newsID!=='ai'),saved.version)
    assert.equal((await data.loadNews()).news.length,4)
    const restored = await data.restoreResource('pool',removed.backup,removed.version)
    assert.equal(restored.rows.find(row=>row.newsID==='ai').uid,uid('ai'))
    assert.ok((await data.loadNews()).news.find(row=>row.newsID==='ai').aliases.includes('legacy:ai:ai'))
  } finally {
    await data.restoreResource('pool',saved.backup,(await data.getResource('pool')).version)
  }
})

test('legacy event references resolve to the stable shared news UID', async () => {
  const file=path.join(root,'chat_result.txt'), previous=await fs.readFile(file)
  try {
    await fs.writeFile(file,JSON.stringify([{incident:'历史事件',description:'历史摘要',newsID:['new']}]))
    assert.deepEqual((await data.readEvents('global')).events[0].newsID,[uid('new')])
  } finally { await fs.writeFile(file,previous) }
})

test('the event library only groups unbound news and preserves existing event links and categories', async t => {
  const originalKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-only-deepseek-key'
  const original = await data.getResource('pool')
  const stamp = time => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(new Date(time))
  const now = Date.now()
  const records = Array.from({ length: 613 }, (_, i) => ({ ...row(`recent-${i}`, stamp(now - (i + 1) * 45000)), uid: '', categories: i === 150 ? '' : 'finance' }))
  const outside = { ...row('outside', stamp(now - 9 * 3600000)), uid: '', categories: 'ai' }
  const saved = await data.saveResource('pool', [...original.rows, ...records, outside], original.version)
  t.after(async () => {
    process.env.DEEPSEEK_API_KEY = originalKey
    await data.restoreResource('pool', saved.backup, (await data.getResource('pool')).version)
  })
  const legacy = await fs.readFile(path.join(root, 'chat_result.txt'), 'utf8')
  const invoke = (accept = 'application/json') => request('/api/events/generate', { method: 'POST', headers: { Accept: accept } })
  const realFetch = globalThis.fetch
  let calls = 0, previousId = null, invalidOrder = false, rankFailure = false
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://api.deepseek.com/chat/completions') return realFetch(url, options)
    const request = JSON.parse(options.body)
    const input = JSON.parse(request.messages[1].content)
    assert.equal(request.reasoning_effort, 'low')
    assert.ok(request.stream)
    if (input.events?.[0]?.existing !== undefined) return deepSeekReply('{"merges":[]}')
    if (input.titleReview) return deepSeekReply(JSON.stringify({ titles: input.titleReview.map(({ id, incident }) =>
      ({ id, incident, name: '次要事件' })) }))
    calls++
    if (input.news) {
      assert.match(request.messages[0].content, /关注有实质进展的中央政策和反腐问责/)
      assert.equal(input.scope.articleCount, previousId ? 1 : 613)
      assert.equal(input.news.length, input.scope.articleCount)
      assert.ok(!input.news.some(item => item.newsID === uid('outside')))
      if (previousId) {
        const previous = input.previous.find(item => item.eventId === previousId)
        assert.equal(previous?.name, '长期事件名称')
        assert.equal(previous.incident, '统一事件')
        assert.ok(!Object.hasOwn(previous, 'newsID'))
        assert.deepEqual(input.news.map(item => item.newsID), [uid('recent-149')])
      } else {
        assert.deepEqual(new Set(input.news.map(item => item.newsID)), new Set(records.map(item => uid(item.newsID))))
        assert.deepEqual(input.news.map(item => item.publish_time), records.map(item => item.publish_time))
        assert.deepEqual(input.news.find(item => item.newsID === uid('recent-150')).categories, [])
      }
      return deepSeekReply(JSON.stringify({ events: [
        {
          name: previousId ? '模型改写的名称' : '长期事件名称及后续',
          incident: previousId ? '统一事件出现新进展' : '统一事件与后续进展',
          description: previousId ? '报道确认了新的进展' : '来自未归栏报道',
          newsID: previousId ? [uid('recent-149')] : [uid('recent-150'), uid('recent-148'), uid('recent-147')],
          incidentNewsIDs: previousId ? [uid('recent-149')] :
            [uid('recent-0'), uid('recent-148'), uid('recent-148'), uid('recent-150'), uid('recent-147')],
          categories: previousId ? ['finance'] : ['global', 'china', 'finance'], previousId, hasProgress: true,
        },
        ...(!previousId ? [{ incident: '另一事件', description: '第二条摘要', newsID: [uid('recent-1')], categories: ['global'] }] : []),
      ] }))
    }
    assert.deepEqual(input.events.map(event => event.id), [1, 2])
    assert.equal(input.events[0].name, previousId ? '模型改写的名称' : '长期事件名称')
    assert.equal(input.events[0].incident, previousId ? '统一事件出现新进展' : '统一事件')
    assert.equal(input.events[0].description, previousId ? '报道确认了新的进展' : '来自未归栏报道')
    if (rankFailure) return Response.json({ error: { message: 'private provider detail' } }, { status: 402 })
    const order = input.group.startsWith('全站') ? (invalidOrder ? [1, 1] : [2, 1]) : [1, 2]
    return deepSeekReply(JSON.stringify({ order }))
  })
  const response = await invoke('text/event-stream')
  assert.equal(response.status, 200)
  let result
  const phases = []
  for await (const frame of readSSE(response.body)) {
    const value = JSON.parse(frame.data)
    if (frame.event === 'status') {
      phases.push(value.phase)
      if (value.phase === 'thinking') assert.match(value.message, /613 篇待审新闻（0\/613 篇已审阅）/)
      if (value.phase === 'validating') assert.match(value.message, /已审阅 613\/613 篇新闻/)
    }
    if (frame.event === 'complete') result = value
    assert.notEqual(frame.event, 'error', value.message)
  }
  assert.deepEqual(phases, ['preparing', 'thinking', 'generating', 'validating', 'merging', 'merging', 'merging', 'ranking', 'saving'])
  assert.equal(result.revisedTitleCount, 1)
  assert.equal(calls, 3)
  assert.deepEqual(result.events.map(event => event.incident), ['另一事件', '统一事件'])
  previousId = result.events[1].eventId
  assert.deepEqual(result.events[1].incidentNewsIDs, [uid('recent-148'), uid('recent-150')])
  assert.deepEqual(result.events[0].incidentNewsIDs, [])
  const loaded = await data.bootstrap()
  assert.deepEqual(loaded.eventLibrary, result)
  assert.equal(loaded.events.global.events[0].eventId, previousId)
  assert.equal(loaded.events.china.events[0].eventId, previousId)
  assert.equal(loaded.events.finance.events[0].eventId, previousId)
  assert.equal(await fs.readFile(path.join(root, 'chat_result.txt'), 'utf8'), legacy)

  const readPaged = scope => request('/api/reading?' + new URLSearchParams({ scope, reading: 'paged' })).then(response => response.json())
  const section = await readPaged('/finance?tab=latest&q=金融')
  assert.equal(section.news.length, 0)
  assert.equal(section.section.page.cardIds.length, 24)
  assert.ok(section.section.page.total > 24)
  const sectionParams = new URLSearchParams({ filters: 'tab=latest&q=金融', offset: section.section.page.nextOffset, version: section.section.page.version })
  const sectionNext = await request('/api/reading/sections/finance?' + sectionParams)
  assert.equal(sectionNext.status, 200)
  assert.ok((await sectionNext.json()).cardIds.every(id => !section.section.page.cardIds.includes(id)))
  sectionParams.set('filters', 'tab=latest&q=其他证券')
  assert.equal((await request('/api/reading/sections/finance?' + sectionParams)).status, 409)
  const list = await readPaged('/events?category=finance')
  assert.equal(list.eventPage.total, 1)
  assert.deepEqual(list.eventLibrary.events.map(event => event.eventId), [previousId])
  assert.ok(list.news.every(report => ![uid('recent-0'), uid('outside')].includes(report.uid)))
  assert.equal((await readPaged('/events/history?category=finance')).eventPage.total, 0)
  const wrongVersion = new URLSearchParams({ history: '1', category: 'finance', offset: '0', version: list.eventPage.version })
  assert.equal((await request('/api/reading/events?' + wrongVersion)).status, 409)
  const filteredHistory = await readPaged('/events/history?q=金融&from=2026-11-01')
  const historyParams = new URLSearchParams({ history: '1', offset: '0', version: filteredHistory.eventPage.version,
    filters: new URLSearchParams({ q: '金融', from: '2026-11-01' }).toString() })
  assert.equal((await request('/api/reading/events?' + historyParams, {}, '')).status, 401)
  assert.equal((await request('/api/reading/events?' + historyParams)).status, 200)
  historyParams.set('filters', 'q=其他')
  assert.equal((await request('/api/reading/events?' + historyParams)).status, 409)
  historyParams.set('filters', 'from=2026-02-30')
  assert.equal((await request('/api/reading/events?' + historyParams)).status, 400)
  const preview = await (await request('/api/reading?scope=%2Fevents%3Fcategory%3Dfinance&reading=paged&cards=preview')).json()
  assert.equal(preview.eventPage.projected, true)
  assert.deepEqual(preview.news, [])
  const card = preview.eventLibrary.events[0].reportPreview
  assert.equal(card.total, 3)
  assert.deepEqual(card.groups.map(({ report }) => report.uid), [uid('recent-148'), uid('recent-150'), uid('recent-147')])
  const detailPath = `/events/${previousId}`
  const oldDetail = await readPaged(detailPath)
  const detailResponse = await navigate(detailPath)
  const html = await detailResponse.clone().text()
  assert.match(html, /id="newsspy-reading-preview"/)
  assert.match(html, /<h1>统一事件<\/h1>/)
  assert.doesNotMatch(await (await navigate(detailPath, '')).text(), /id="newsspy-reading-preview"|统一事件/)
  const newDetail = (await embeddedSession(detailResponse)).reading.data
  const owned = new Set(oldDetail.eventLibrary.events[0].newsID)
  const related = oldDetail.news.filter(report => owned.has(report.uid))
  const expected = foldEventReprints(related, indexReprints(foldReprints(oldDetail.news).sources))
  assert.deepEqual(newDetail.eventDetail.cardIds, expected.cards.map(report => report.uid))
  assert.deepEqual(newDetail.eventDetail.photoIds, related.map(report => report.uid))
  assert.deepEqual(newDetail.eventDetail.incidentIds, [uid('recent-148'), uid('recent-150')])
  assert.deepEqual(newDetail.eventDetail.sourceIds, Object.fromEntries(
    [...expected.sources].map(([id, reports]) => [id, reports.map(report => report.uid)])))
  assert.ok(newDetail.news.every(report => !report.body && !report.translated_body))
  assert.equal(newDetail.recommendations, undefined)
  const navRecommendations = await (await request('/api/event-recommendations')).json()
  assert.deepEqual(navRecommendations.map(({ name, incident }) => name.trim() || incident),
    oldDetail.recommendations.map(({ name, incident }) => name.trim() || incident))
  const reportsUrl = `/api/reading/events/${previousId}/reports?version=${card.version}`
  assert.equal((await request(reportsUrl, {}, '')).status, 401)
  assert.deepEqual(await (await request(reportsUrl)).json(), [])
  const spotlight = await (await request('/api/reading?scope=%2Ffinance&reading=paged&cards=preview')).json()
  assert.deepEqual(spotlight.eventLibrary.events[0].relatedReportIds, [[uid('recent-148')], [uid('recent-150')]])
  assert.ok(spotlight.news.every(report => report.body === undefined && !report.translated_body))
  const desk = await (await request('/api/home?home=desk')).json()
  assert.ok(desk.sectionVersion)
  assert.equal(desk.recommendations, undefined)
  const fragmentUrl = `/api/home/sections/finance?version=${desk.sectionVersion}`
  assert.equal((await request(fragmentUrl, {}, '')).status, 401)
  assert.equal((await request(fragmentUrl.replace(desk.sectionVersion, '00000000-0000-4000-8000-000000000000'))).status, 409)
  const fragment = await request(fragmentUrl)
  assert.equal(fragment.status, 200)
  assert.equal((await fragment.json()).category, 'finance')
  const earlyVersion = 'e652e5ed-2d3d-4f15-88b2-9615afcfab41'
  const earlyFragment = await request(`/api/home/sections/finance?version=${earlyVersion}&start=1`)
  assert.equal(earlyFragment.status, 200)
  const earlyDesk = await (await request(`/api/home?home=desk&version=${earlyVersion}`)).json()
  assert.equal(earlyDesk.sectionVersion, earlyVersion)

  const pool = await data.getResource('pool')
  await data.saveResource('pool', pool.rows.map(item => item.newsID === 'recent-149'
    ? { ...item, publish_time: stamp(now), translated_body: '报道补充了新的事实' } : item), pool.version)
  assert.equal((await request(reportsUrl)).status, 409)
  invalidOrder = true
  assert.equal((await invoke()).status, 502)
  assert.deepEqual((await data.bootstrap()).eventLibrary, result)
  invalidOrder = false
  rankFailure = true
  const failed = await invoke()
  assert.equal(failed.status, 502)
  assert.match((await failed.json()).error, /余额不足/)
  assert.deepEqual((await data.bootstrap()).eventLibrary, result)
  rankFailure = false
  assert.equal((await invoke()).status, 200)
  const current = await data.bootstrap()
  const updated = current.events.finance.events[0]
  assert.equal(updated.eventId, previousId)
  assert.equal(updated.name, '模型改写的名称')
  assert.equal(updated.firstSeen, result.events[1].firstSeen)
  assert.equal(updated.incident, '统一事件出现新进展')
  assert.equal(updated.description, '报道确认了新的进展')
  assert.deepEqual(updated.incidentNewsIDs, [uid('recent-149')])
  assert.deepEqual(new Set(updated.newsID), new Set([uid('recent-149'), uid('recent-150'), uid('recent-148'), uid('recent-147')]))
  assert.deepEqual(Object.keys(updated.ranks).sort(), ['china', 'finance', 'global'])
  assert.deepEqual(current.eventLibrary.events[0], result.events[0])
  assert.equal(current.eventLibrary.updatedEventCount, 1)
})

test('oversized discovery requests are split within one run and share staged events', async t => {
  const originalKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-only-deepseek-key'
  t.after(() => { process.env.DEEPSEEK_API_KEY = originalKey })
  const file = path.join(root, 'multi-request-events.sqlite')
  const news = Array.from({ length: 500 }, (_, i) => ({
    uid: String(i), title: '新闻'.repeat(90), body: '报道'.repeat(200), categories: ['global'],
    publish_time: i === 0 ? '2026-11-14 04:59' : '2026-11-14 04:58',
  }))
  const seen = []
  let stagedId, finalNewsId, calls = 0
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const input = JSON.parse(JSON.parse(options.body).messages[1].content)
    calls++
    assert.ok(input.news)
    assert.equal(input.scope.articleCount, input.news.length)
    seen.push(...input.news.map(item => item.newsID))
    if (calls === 2) {
      stagedId = input.previous[0].eventId
      finalNewsId = input.news.at(-1).newsID
    } else {
      assert.deepEqual(input.previous, [])
      assert.equal(input.news[0].newsID, '0')
    }
    const report = calls === 1 ? '0' : finalNewsId
    return deepSeekReply(JSON.stringify({ events: [{
      name: '同一事件', incident: calls === 1 ? '最新进展' : '较早的报道', description: '事件进展',
      newsID: [report], incidentNewsIDs: [report], categories: ['global'], previousId: calls === 1 ? null : stagedId,
      hasProgress: true,
    }] }))
  })
  const options = {
    now: new Date('2026-11-13T21:00:00Z'), signal: new AbortController().signal,
    progress: () => {}, onDelta: () => {},
  }
  const rules = [{ key: 'global', label: '全球资讯', policy: '按新闻价值排序' }]
  const result = await generateEventLibrary(file, news, rules, options)
  assert.equal(calls, 2)
  assert.equal(seen.length, news.length)
  assert.deepEqual(new Set(seen), new Set(news.map(item => item.uid)))
  assert.equal(result.articleCount, news.length)
  assert.equal(result.updatedEventCount, 1)
  assert.equal(result.events[0].eventId, stagedId)
  assert.equal(result.events[0].incident, '最新进展')
  assert.deepEqual(result.events[0].incidentNewsIDs, ['0'])
  assert.deepEqual(new Set(result.events[0].newsID), new Set(['0', finalNewsId]))
  assert.equal((await generateEventLibrary(file, news, rules, options)).articleCount, 0)
})

test('the crawler updates the event library after classification, including partial collection and classification retries', async t => {
  const original = await data.getResource('pool')
  const time = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(new Date(Date.now() - 60000))
  const saved = await data.saveResource('pool', [...original.rows, { ...row('crawler-recent', time), uid: '', categories: 'global' }], original.version)
  const executable = path.join(root, 'fake-crawler')
  const settings = path.join(root, 'crawler-fixture.json')
  await fs.writeFile(executable, [
    '#!/usr/bin/env node',
    'const fs = require("node:fs")',
    'const report = JSON.parse(fs.readFileSync("crawler-fixture.json", "utf8"))',
    'if (!process.argv.includes("--web-status")) process.exit(2)',
    'console.log("NEWSSPY_CRAWLER_PROGRESS " + JSON.stringify({phase:"classifying", done:1, total:1, failed:report.classificationFailed}))',
    'console.log("DeepSeek 分类：开始处理 1 条新闻")',
    'const usageEvent = {stage:"classifying", model:"deepseek-flash", requestId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}',
    'console.log("NEWSSPY_CRAWLER_USAGE " + JSON.stringify({...usageEvent, phase:"start"}))',
    'console.log("NEWSSPY_CRAWLER_USAGE " + JSON.stringify({...usageEvent, phase:"end", usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}}))',
    'console.log("NEWSSPY_CRAWLER_RESULT " + JSON.stringify(report))',
    'process.exit(report.code)',
  ].join('\n'), { mode: 0o700 })
  const originalKey = process.env.DEEPSEEK_API_KEY
  const originalPython = process.env.CRAWLER_PYTHON
  process.env.DEEPSEEK_API_KEY = 'test-only-crawler-key'
  process.env.CRAWLER_PYTHON = executable
  t.after(async () => {
    process.env.DEEPSEEK_API_KEY = originalKey
    if (originalPython === undefined) delete process.env.CRAWLER_PYTHON
    else process.env.CRAWLER_PYTHON = originalPython
    await data.restoreResource('pool', saved.backup, (await data.getResource('pool')).version)
  })

  const realFetch = globalThis.fetch
  const status = async () => (await request('/api/crawler/status')).json()
  let calls = 0
  let mergeCalls = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://api.deepseek.com/chat/completions') return realFetch(url, options)
    const input = JSON.parse(JSON.parse(options.body).messages[1].content)
    const state = await status()
    const reviewingMerges = input.events?.[0]?.existing !== undefined
    assert.equal(state.phase, input.news ? 'events' : reviewingMerges ? 'merging' : 'ranking')
    assert.equal(state.running, true)
    assert.deepEqual(state.stages.classifying, {done: 1, total: 1, failed: 0, skipped: 0})
    assert.ok(state.lines.some(line => line.startsWith('DeepSeek 分类：开始处理')))
    if (reviewingMerges) {
      mergeCalls++
      return deepSeekReply('{"merges":[]}')
    }
    calls++
    if (input.events) return deepSeekReply(JSON.stringify({ order: input.events.map(event => event.id) }))
    assert.equal(input.news[0].newsID, uid('crawler-recent'))
    return deepSeekReply(JSON.stringify({ events: [{
      name: '采集事件', incident: '采集后自动生成事件', description: '关联最新报道', categories: ['global'], newsID: [uid('crawler-recent')],
    }] }))
  })

  async function run(action, report) {
    await fs.writeFile(settings, JSON.stringify(report))
    const response = await request('/api/crawler/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
    })
    assert.equal(response.status, 202)
    const deadline = Date.now() + 4000
    let state
    do {
      state = await status()
      if (!state.running) return state
      await new Promise(resolve => setTimeout(resolve, 20))
    } while (Date.now() < deadline)
    assert.fail('采集流程未结束')
  }

  let state = await run('collect', { sourcesSucceeded: 2, classificationFailed: 0, code: 1 })
  assert.equal(state.exitCode, 1)
  assert.equal(state.eventCount, 1, JSON.stringify(state))
  assert.equal(calls, 3)
  assert.equal(mergeCalls, 1)
  assert.equal((await data.bootstrap()).eventLibrary.events[0].incident, '采集后自动生成事件')
  const { records } = await (await request('/api/crawler/usage')).json()
  const recorded = records.find(({ run }) => run?.kind === 'collect' && run.eventCount === 1).run
  assert.equal(recorded.calls.find(call => call.stage === 'classifying').usage.total, 120)
  assert.ok(recorded.lines.some(line => line.includes('新闻焦点已更新')))
  assert.ok(recorded.calls.some(call => call.stage === 'events'))

  state = await run('collect', { sourcesSucceeded: 2, classificationFailed: 1, code: 1 })
  assert.equal(state.eventCount, null)
  assert.equal(state.phase, 'classifying')
  assert.match(state.issue, /重试分类/)
  assert.equal(calls, 3)

  state = await run('classify', { sourcesSucceeded: 0, classificationFailed: 0, code: 0 })
  assert.equal(state.exitCode, 0)
  assert.equal(state.eventCount, 0)
  assert.equal(calls, 3)
  assert.ok(state.lines.some(line => line.includes('没有待审新闻')))
  assert.equal(mergeCalls, 2)
})

test('crawler stop is admin-only, idempotent, and reports retained partial results', async () => {
  const fakePython = path.join(root, 'fake-crawler')
  await fs.writeFile(fakePython, '#!/bin/sh\nexec /bin/sleep 60\n', { mode: 0o700 })
  const priorPython = process.env.CRAWLER_PYTHON
  process.env.CRAWLER_PYTHON = fakePython
  const users = openAccounts(root)
  try { await users.create('stop-reader', testPassword, 'reader') } finally { users.close() }
  const readerLogin = await login('stop-reader')
  const readerCookie = readerLogin.headers.get('set-cookie').split(';')[0]
  const postStop = cookie => request('/api/crawler/stop', { method: 'POST' }, cookie)
  try {
    assert.equal((await postStop('')).status, 401)
    assert.equal((await postStop(readerCookie)).status, 403)
    const start = await request('/api/crawler/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    assert.equal(start.status, 202)
    const stop = await postStop(adminCookie)
    assert.equal(stop.status, 202)
    assert.equal((await stop.json()).stopping, true)
    const repeated = await postStop(adminCookie)
    assert.ok([200, 202].includes(repeated.status))
    let status
    for (let attempt = 0; attempt < 100; attempt++) {
      status = await (await request('/api/crawler/status')).json()
      if (!status.running) break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.equal(status.running, false)
    assert.equal(status.stopping, false)
    assert.equal(status.stopped, true)
    assert.ok(status.finishedAt)
    assert.match(status.issue, /已写入的数据保留/)
    const idle = await postStop(adminCookie)
    assert.deepEqual(await idle.json(), { stopping: false, running: false })
  } finally {
    if (priorPython === undefined) delete process.env.CRAWLER_PYTHON
    else process.env.CRAWLER_PYTHON = priorPython
  }
})
