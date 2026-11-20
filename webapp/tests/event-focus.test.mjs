import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { eventViews, generateEventLibrary, readEventLibrary } from '../server/event-library.mjs'

const now = new Date('2026-11-14T00:00:00Z')
const signal = new AbortController().signal
const options = { now, signal, progress() {}, onDelta() {} }
const rules = [
  { key: 'global', label: '全球', policy: '按新闻价值排序' },
  { key: 'taiwan', label: '台湾政治', policy: '按台湾政治新闻价值排序' },
]
const article = id => ({ uid: id, title: id, body: '新'.repeat(600), media: '媒体', publish_time: '2026-11-14 07:00', categories: ['global'] })
function reply(value, finishReason = 'stop') {
  const chunk = JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) }, finish_reason: finishReason }] })
  return new Response('data: ' + chunk + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}

test('merge-only runs archive confirmed duplicates and retain the union of their news', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'news-merge-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'events.sqlite')
  const news = ['shared', 'main-only', 'duplicate-only', 'other'].map(article)
  news[2].publish_time = '2026-11-14 07:30'
  const originalKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-event-merge'
  t.after(() => {
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = originalKey
  })
  let decision = 'keep-apart'
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const input = JSON.parse(JSON.parse(request.body).messages[1].content)
    if (input.news) return reply({ events: [
      { name: '主事件', incident: '起因', description: '主事件摘要', newsID: ['shared', 'main-only'], incidentNewsIDs: ['main-only'], categories: ['global'] },
      { name: '重复事件', incident: '最新处置', description: '最新处置摘要', newsID: ['shared', 'duplicate-only'], incidentNewsIDs: ['duplicate-only'], categories: ['taiwan'] },
      { name: '同主体的独立事件', incident: '另一起决定', description: '独立事件摘要', newsID: ['other'], categories: ['global'] },
    ] })
    if (input.group) {
      if (decision === 'ranking-error') return new Response(null, { status: 402 })
      if (decision === 'merge') assert.ok(!input.events.some(event => event.name === '重复事件'))
      return reply({ order: input.events.map(event => event.id) })
    }
    const keep = input.events.find(event => event.name === '主事件').id
    const duplicate = input.events.find(event => event.name === '重复事件')?.id
    if (decision === 'verify') {
      assert.equal(duplicate, undefined)
      return reply({ merges: [] })
    }
    if (decision === 'keep-apart') return reply({ merges: [] })
    return reply({ merges: [{ keep, archive: [decision === 'invalid' ? keep : duplicate] }] })
  })
  await generateEventLibrary(file, news, rules, options)
  const db = new DatabaseSync(file)
  try {
    db.prepare("UPDATE events SET progress_at = ?, global_rank = NULL WHERE name = '主事件'").run('2026-11-11 16:00')
  } finally { db.close() }
  const before = readEventLibrary(file)
  const main = before.events.find(event => event.name === '主事件')
  const duplicate = before.events.find(event => event.name === '重复事件')
  decision = 'invalid'
  await assert.rejects(generateEventLibrary(file, news, rules, options), /归并结果包含重复或无效 ID/)
  assert.deepEqual(readEventLibrary(file), before)
  decision = 'ranking-error'
  await assert.rejects(generateEventLibrary(file, news, rules, options), /余额不足/)
  assert.deepEqual(readEventLibrary(file), before)
  decision = 'merge'
  const merged = await generateEventLibrary(file, news, rules, options)
  assert.equal(merged.archivedEventCount, 1)
  assert.equal(merged.articleCount, 0)
  const survivor = merged.events.find(event => event.eventId === main.eventId)
  assert.deepEqual([...survivor.newsID].sort(), ['duplicate-only', 'main-only', 'shared'])
  assert.deepEqual(Object.keys(survivor.ranks).sort(), ['global', 'taiwan'])
  assert.equal(survivor.incident, '最新处置')
  assert.equal(survivor.progressAt, '2026-11-14 07:30')
  assert.notEqual(survivor.globalRank, null)
  assert.deepEqual(survivor.incidentNewsIDs, ['duplicate-only'])
  assert.deepEqual(merged.events.find(event => event.eventId === duplicate.eventId), {
    ...duplicate, status: 'archived', mergedInto: main.eventId, globalRank: null,
  })
  assert.equal(eventViews(merged, { taiwan: {} }).taiwan.events[0].eventId, main.eventId)
  assert.equal(merged.events.find(event => event.name === '同主体的独立事件').status, 'active')
  decision = 'verify'
  assert.equal((await generateEventLibrary(file, news, rules, options)).archivedEventCount, 0)
})

test('event directory and ranking stay bounded while archive, links and review state persist', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'news-focus-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'events.sqlite')
  readEventLibrary(file)
  const db = new DatabaseSync(file)
  db.prepare('INSERT INTO event_run VALUES (1, ?)').run('{}')
  const insert = db.prepare(`INSERT INTO events
    (id, lucide, incident, description, first_seen, last_seen, global_rank, name, progress_at)
    VALUES (?, 'Newspaper', ?, ?, '2026-11-01 00:00', ?, ?, ?, ?)`)
  const category = db.prepare('INSERT INTO event_categories VALUES (?, ?, 1)')
  const link = db.prepare('INSERT INTO event_news VALUES (?, ?)')
  for (let i = 0; i < 211; i++) {
    const id = 'old-' + i
    const taiwan = i >= 190 && i < 196
    const date = taiwan ? '2026-11-13 08:01' : i < 205 ? '2026-11-13 08:00' : i === 210 ? '2026-11-06 00:00' : '2026-11-10 08:00'
    const lastSeen = i === 101 || i === 191 ? '2026-11-14 07:55' : '2026-11-14 01:59'
    insert.run(id, `${id} 既有进展`, '摘要'.repeat(100), lastSeen, i < 100 ? i + 1 : null, id, date)
    category.run(id, taiwan ? 'taiwan' : 'global')
    link.run(id, 'linked-' + i)
  }
  db.close()
  process.env.DEEPSEEK_API_KEY = 'test-event-focus'
  const missed = { ...article('missed'), publish_time: '2026-11-13 23:31' }
  const fresh = Array.from({ length: 62 }, (_, i) => article('new-' + i))
  fresh[0].publish_time = '2026-11-14 02:00'
  fresh[1].publish_time = '2026-11-14 01:59'
  fresh[60].publish_time = '2026-11-14 01:58'
  const news = [
    { ...article('linked-0'), publish_time: '2026-11-14 03:00' },
    { ...article('linked-100'), publish_time: '2026-11-14 02:00' },
    { ...article('linked-190'), publish_time: '2026-11-14 02:00' },
    ...fresh,
    missed,
  ]
  let calls = 0, reranking = false
  const groupCalls = new Map()
  const messages = []
  let mergeCalls = 0
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const body = JSON.parse(request.body)
    const input = JSON.parse(body.messages[1].content)
    if (input.events?.[0]?.existing !== undefined) {
      mergeCalls++
      assert.ok(input.events.length <= 400)
      assert.ok(!input.events.some(row => row.name === 'old-210'))
      return reply({ merges: [] })
    }
    calls++
    if (reranking) {
      assert.ok(input.events)
      return reply({ order: input.events.map(event => event.id) })
    }
    if (input.news) {
      assert.equal(input.previous.length, 200)
      assert.deepEqual(input.previous.slice(0, 100).map(row => row.eventId), Array.from({ length: 100 }, (_, i) => 'old-' + i))
      assert.ok(!input.previous.some(row => row.eventId === 'old-210'))
      assert.ok(input.previous.every(row => row.description.length <= 100))
      assert.equal(input.news.length, 63)
      assert.equal(input.news.at(-1).newsID, missed.uid)
      assert.equal(input.news[0].body.length, 400)
      const discovered = input.news.filter(row => row.newsID.startsWith('new-') && Number(row.newsID.slice(4)) < 60).map(row => ({
        name: row.newsID, incident: `${row.newsID} 最新进展`, description: '新进展', newsID: [row.newsID],
        categories: ['new-0', 'new-1', 'new-2'].includes(row.newsID) ? ['global', 'taiwan'] : ['global'],
      }))
      const followup = input.news.find(row => row.newsID === 'new-60')
      return reply({ events: [...discovered, { previousId: 'old-0', name: '重写', incident: '重写',
        description: '重写', newsID: [followup.newsID], incidentNewsIDs: [followup.newsID],
        hasProgress: false, categories: ['global'] }] })
    }
    const { group, events } = input
    const attempt = (groupCalls.get(group) ?? 0) + 1
    groupCalls.set(group, attempt)
    assert.equal(body.reasoning_effort, 'low')
    const recent = group.endsWith('近 6 小时')
    const boundary = '2026-11-14 02:00'
    assert.ok(events.every(event => recent ? event.latestReportAt >= boundary : event.latestReportAt < boundary))
    if (group.startsWith('全站')) {
      assert.equal(events.length, recent ? 62 : 188)
      if (recent) {
        assert.ok(events.some(event => event.name === 'old-100' && event.latest === '2026-11-13 08:00'))
        assert.ok(events.some(event => event.name === 'old-0' && event.latestReportAt === '2026-11-14 03:00'))
        return reply({ order: events.map(event => event.id).reverse() })
      }
      assert.ok(events.some(event => event.name === 'old-101'))
      assert.ok(events.some(event => event.name === 'new-1' && event.latestReportAt === '2026-11-14 01:59'))
      assert.equal(body.max_tokens, attempt === 1 ? 32768 : 65536)
      if (attempt === 1) return reply({}, 'length')
      events.sort((a, b) => Number(a.name.startsWith('old-19')) - Number(b.name.startsWith('old-19')))
    } else if (group.startsWith('台湾政治')) {
      assert.equal(events.length, recent ? 3 : 6)
      if (recent) {
        assert.deepEqual(new Set(events.map(event => event.name)), new Set(['new-0', 'new-2', 'old-190']))
        return reply({ order: events.map(event => event.id) })
      }
      assert.ok(events.every(event => event.name === 'new-1' || /^old-19[1-5]$/.test(event.name)))
      if (attempt === 1) return reply({ order: [...events.slice(1).map(event => event.id), 2] })
      events.reverse()
    } else {
      assert.ok(group.startsWith('全球'))
      assert.equal(events.length, recent ? 61 : 183)
    }
    return reply({ order: events.map(event => event.id) })
  })
  const result = await generateEventLibrary(file, news, rules, { ...options,
    reviewFrom: new Date('2026-11-13T23:27:00+08:00'), progress: (_phase, message) => messages.push(message),
  })
  assert.equal(result.windowStart, '2026-11-13 23:27')
  assert.equal(result.events.length, 271)
  const ranked = result.events.filter(event => event.globalRank !== null)
  assert.equal(ranked.length, 200)
  const recentRanked = new Set(ranked.slice(0, 62).map(event => event.name))
  for (const name of ['old-0', 'old-100', 'old-190', 'new-0']) assert.ok(recentRanked.has(name))
  for (const name of ['old-101', 'old-191', 'new-1']) assert.ok(!recentRanked.has(name))
  const old = result.events.find(event => event.eventId === 'old-0')
  assert.equal(old.progressAt, '2026-11-13 08:00')
  assert.equal(old.incident, 'old-0 既有进展')
  assert.equal(old.lastSeen, result.generatedAt)
  assert.equal(old.newsID.length, 2)
  assert.ok(result.events.find(event => event.eventId === 'old-210').newsID.includes('linked-210'))
  const again = await generateEventLibrary(file, news, rules, options)
  assert.equal(again.updatedEventCount, 0)
  assert.equal(calls, 9)
  assert.equal(mergeCalls, 2)
  assert.deepEqual(Object.fromEntries(groupCalls), {
    '全站 · 近 6 小时': 1, '全球 · 近 6 小时': 1, '台湾政治 · 近 6 小时': 1,
    '全站 · 较早（超过 6 小时）': 2, '全球 · 较早（超过 6 小时）': 1, '台湾政治 · 较早（超过 6 小时）': 2,
  })
  assert.equal(messages.filter(message => message.includes('正在重试')).length, 2)
  const taiwan = result.events.filter(event => event.globalRank !== null && event.ranks.taiwan)
    .sort((a, b) => a.ranks.taiwan - b.ranks.taiwan)
  assert.deepEqual(taiwan.map(event => event.ranks.taiwan), [1, 2, 3, 4, 5, 9])
  assert.deepEqual(taiwan.slice(0, 3).map(event => event.name), ['new-2', 'new-0', 'old-190'])
  reranking = true
  const reranked = await generateEventLibrary(file, news, rules, { ...options, rankOnly: true })
  assert.equal(reranked.updatedEventCount, 0)
  assert.equal(reranked.generatedAt, result.generatedAt)
  assert.equal(reranked.rankedEventCount, 250)
  assert.deepEqual(reranked.events.find(event => event.eventId === 'old-0').newsID, old.newsID)
})

test('title-only review retries invalid edits and saves both titles without touching event history or ranks', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'news-title-review-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'events.sqlite')
  readEventLibrary(file)
  const db = new DatabaseSync(file)
  const original = '谢龙介提出全民退税、投2号领两万政见'
  try {
    db.exec("INSERT INTO event_run VALUES (1, '{}')")
    db.prepare(`INSERT INTO events (id, lucide, name, incident, description, first_seen, last_seen, progress_at, global_rank)
      VALUES ('taiwan', 'Newspaper', ?, ?, '旧摘要', '2026-11-13 10:00', '2026-11-14 07:30', '2026-11-14 07:00', 7)`).run(original, original)
    db.exec("INSERT INTO event_news VALUES ('taiwan','report'); INSERT INTO event_incident_news VALUES ('taiwan','report',1); INSERT INTO event_categories VALUES ('taiwan','taiwan',3)")
  } finally { db.close() }
  const before = readEventLibrary(file)
  const originalKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-title-review'
  t.after(() => {
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = originalKey
  })
  let attempts = 0
  const revised = { name: '谢龙介台南退税政见', incident: '谢龙介提全民退税，称投2号领两万元' }
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const input = JSON.parse(JSON.parse(request.body).messages[1].content)
    assert.equal(input.titleReview[0].reports[0].supportsHeadline, true)
    assert.equal(input.titleReview[0].reports[0].title, '退税政见')
    attempts++
    return reply({ titles: [{ id: 1, ...(attempts < 3 ? { name: original, incident: original } : revised) }] })
  })
  const evidence = [{ ...article('report'), title: '退税政见' }]
  await assert.rejects(generateEventLibrary(file, evidence, rules, options), /标题校对结果包含重复标题/)
  assert.deepEqual(readEventLibrary(file), before)
  const result = await generateEventLibrary(file, evidence, rules, options)
  assert.equal(result.revisedTitleCount, 1)
  assert.equal(result.updatedEventCount, 0)
  assert.equal(result.articleCount, 0)
  assert.deepEqual(readEventLibrary(file), { ...before, events: [{ ...before.events[0], ...revised }] })
  await generateEventLibrary(file, evidence, rules, options)
  assert.equal(attempts, 3)
})

test('merge review caps its own 72-hour directory at 400 events before ranking', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'news-merge-window-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'events.sqlite')
  readEventLibrary(file)
  const db = new DatabaseSync(file)
  try {
    db.exec("INSERT INTO event_run VALUES (1, '{}')")
    const insert = db.prepare(`INSERT INTO events
      (id, name, lucide, incident, description, first_seen, last_seen, progress_at, status)
      VALUES (?, ?, 'Newspaper', '标题', '摘要', ?, ?, ?, ?)`)
    const seed = (id, time, status = 'active') => insert.run(id, id, time, time, time, status)
    seed('outside-window', '2026-11-11 07:59')
    seed('already-archived', '2026-11-14 07:55', 'archived')
    seed('dormant', '2026-11-11 08:02')
    seed('over-capacity', '2026-11-11 08:01')
    for (let i = 0; i < 398; i++) seed(`old-${i}`, '2026-11-12 07:00')
  } finally { db.close() }

  const originalKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-merge-window'
  t.after(() => {
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = originalKey
  })
  const newReport = article('new-report')
  let reviewed = false
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const input = JSON.parse(JSON.parse(request.body).messages[1].content)
    if (input.news) {
      assert.equal(input.previous.length, 200)
      return reply({ events: [{ name: '本轮事件', incident: '最新处置', description: '摘要', newsID: [newReport.uid], categories: ['global'] }] })
    }
    const names = input.events.map(event => event.name)
    assert.equal(names.length, 400)
    assert.equal(names[0], '本轮事件')
    assert.ok(names.includes('dormant'))
    assert.ok(!names.includes('over-capacity'))
    assert.ok(!names.includes('outside-window'))
    assert.ok(!names.includes('already-archived'))
    reviewed = true
    return reply({ merges: [] })
  })
  await generateEventLibrary(file, [newReport], rules, options)
  assert.ok(reviewed)
})
