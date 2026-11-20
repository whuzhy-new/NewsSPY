import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeNews, resolveWindow, newsTime } from '../server/analytics.mjs'
import { computePreparedAnalytics } from '../server/analytics-executor.mjs'
import { unpackAnalysis } from '../shared/analysis-wire.mjs'

const NOW = Date.parse('2026-11-09T04:00:00+08:00')
const HOUR = 3600000, DAY = HOUR * 24
const row = (id, offset = 1, overrides = {}) => ({ uid: String(id), newsID: String(id), title: '英伟达发布新一代人工智能计算芯片', translated_title: '英伟达发布新一代人工智能计算芯片', body: '人工智能计算芯片带动数据中心建设。', translated_body: '', media: '媒体甲', publish_time: new Date(NOW - offset * HOUR).toISOString(), categories: ['ai','finance'], ...overrides })
const analyze = (news, options = {}) => analyzeNews(news, { now: NOW, period: '24h', ...options })

test('full sample is used beyond 500; every chart and drill-down shares the same deduplicated IDs', () => {
  const records = Array.from({ length: 650 }, (_, index) => row(index))
  const result = analyze([...records, records[0]])
  assert.equal(result.analyzedCount, 650)
  assert.equal(result.media[0].value, 650)
  assert.equal(result.timeline.reduce((sum, bucket) => sum + bucket.count, 0), 650)
  assert.equal(result.words.find(word => word.name === '英伟达').value, 650)
  assert.equal(result.categories.find(item => item.name === 'ai').value, 650)
  assert.ok(result.links.every(link => new Set(link.ids).size === link.value && link.value <= 650))
  assert.ok(result.topics.every(topic => topic.ids.every(id => result.ids.includes(id))))
})
test('words and word pairs are document frequencies even when a term repeats in title and abstract', () => {
  const result = analyze([row('a',1,{title:'芯片 芯片 数据中心',translated_title:'芯片 芯片 数据中心', body:'芯片 芯片 数据中心 数据中心'}), row('b')])
  assert.equal(result.words.find(word => word.name === '芯片').value, 2)
  assert.equal(result.links.find(link => [link.source,link.target].sort().join('|') === ['芯片','数据中心'].sort().join('|')).value, 2)
})
test('current and previous periods are disjoint half-open windows with identical durations', () => {
  const result = analyze([row('current', 1), row('previous', 25), row('boundary',24), row('older',49)])
  const start = Date.parse(result.window.start), end = Date.parse(result.window.end)
  assert.equal(end - start, DAY)
  assert.equal(start - Date.parse(result.window.previousStart), DAY)
  assert.deepEqual(result.ids, ['current'])
  assert.equal(result.summary.reports.previous, 2)
  assert.deepEqual(result.timeline.flatMap(bucket=>bucket.previousIds).sort(),['boundary','previous'])
  assert.equal(result.summary.reports.percent, null)
})
test('small or absent baselines never produce fabricated infinite growth', () => {
  const result = analyze([row('a'),row('b'),row('c')])
  assert.equal(result.summary.reports.percent, null)
  assert.equal(result.summary.reports.state, 'new')
  assert.equal(result.summary.reports.previous, 0)
  assert.ok(!JSON.stringify(result).includes('Infinity'))
})
test('continuous timeline retains empty bins as unobserved instead of claiming zero coverage', () => {
  const result = analyze([row('a',1),row('b',20)])
  assert.equal(result.timeline.length, 24)
  assert.equal(result.timeline.filter(bucket => bucket.status === 'unobserved').length, 22)
  for (let i = 1; i < result.timeline.length; i++) assert.equal(result.timeline[i - 1].end, result.timeline[i].start)
  assert.equal(result.quality.coverage, 'unverified')
})
test('custom dates compare against the immediately previous equal-duration interval', () => {
  const result = analyze([row('a',8),row('b',32),row('c',56)], { period:'custom',start:'2026-11-08 00:00:00',end:'2026-11-09 00:00:00' })
  assert.deepEqual(result.ids,['a'])
  assert.equal(result.summary.reports.previous, 1)
  assert.equal(result.window.previousStart,'2026-11-06T16:00:00.000Z')
})
test('invalid ranges and completely future custom ranges are rejected', () => {
  for (const options of [{period:'bogus'}, {period:'custom',start:'broken',end:'2026-11-09'}, {period:'custom',start:'2026-11-10 00:00',end:'2026-11-11 00:00'}, {period:'custom',start:'2026-11-09',end:'2026-11-08'}]) assert.throws(() => analyze([], options), {status:400})
})
test('timestamps without an offset use Beijing time and future/invalid news is excluded', () => {
  assert.equal(newsTime('2026-11-09 04:00'), NOW)
  assert.ok(Number.isNaN(newsTime('2026-02-30 12:00')))
  assert.equal(newsTime('2026-11-09'),Date.parse('2026-11-09T00:00:00+08:00'))
  const result=analyze([row('valid'), row('future',-1), row('invalid',1,{publish_time:''})])
  assert.equal(result.analyzedCount,1)
  assert.equal(result.quality.future,1)
  assert.equal(result.quality.invalidTime,1)
})
test('entity aliases consolidate without English substring false positives', () => {
  const result=analyze([row('a',1,{translated_title:'NVIDIA 推出新芯片',body:''}),row('b',1,{translated_title:'辉达推出新芯片',body:''}),row('c',1,{translated_title:'Metabolism research results',body:''})])
  const nvidia=result.entities.find(entity=>entity.name==='英伟达')
  assert.equal(nvidia.value,2)
  assert.ok(!result.entities.some(entity=>entity.name==='Meta'))
})
test('similar reports retain every publisher and cannot bridge unrelated events over time', () => {
  const result=analyze([row('a',1,{media:'甲'}),row('b',2,{media:'乙'}),row('c',1,{translated_title:'山西太原高层建筑发生火灾',title:'火灾',body:''}),row('old',90,{media:'丙'})],{period:'7d'})
  const group=result.groups.find(group=>group.ids.includes('a'))
  assert.deepEqual([...group.ids].sort(),['a','b'])
  assert.equal(group.mediaCount,2)
  assert.ok(!group.ids.includes('old'))
  assert.ok(Date.parse(group.firstAt)<=Date.parse(group.lastAt))
})
test('matrix percentages use all selected reports of each medium, and each cell opens exact intersections', () => {
  const records=[row('a'),row('b'),row('c',1,{media:'媒体乙',translated_title:'高层建筑发生火灾',title:'火灾',body:''}),row('d',2,{media:'媒体乙'})]
  const result=analyze(records)
  for (const cell of result.matrix.cells) {
    const medium=result.matrix.media[cell.y], topic=result.topics.find(topic=>topic.id===result.matrix.topics[cell.x].id)
    const expected=records.filter(record=>record.media===medium.name && topic.ids.includes(record.uid)).map(record=>record.uid)
    assert.deepEqual([...cell.ids].sort(),expected.sort())
    assert.equal(cell.share,cell.count/medium.value)
  }
})
test('empty selections return useful typed empty results without NaN or broken time bins', () => {
  const result=analyze([])
  assert.equal(result.analyzedCount,0)
  assert.equal(result.timeline.length,24)
  assert.deepEqual(result.topics,[])
  assert.deepEqual(result.groups,[])
  assert.ok(!JSON.stringify(result).includes('NaN'))
})
test('the full 500-word exploration remains available without changing the sample size', () => {
  const title=Array.from({length:500},(_,i)=>`term${i}`).join(' ')
  const result=analyze([row('a',1,{translated_title:title,body:''}),row('b',1,{translated_title:title,body:''})],{maxWords:500})
  assert.equal(result.words.length,500)
  assert.equal(result.analyzedCount,2)
  assert.ok(result.words.every(word=>word.value===2))
})
test('full history preserves dates across years and bounds the visible bucket count', () => {
  const records=[row('a',1,{publish_time:'2025-01-01 12:00'}),row('b')]
  const window=resolveWindow(records,{now:NOW,period:'all'})
  assert.equal(window.unit,DAY*7)
  const result=analyze(records,{period:'all'})
  assert.ok(result.timeline.length<120)
  assert.equal(result.analyzedCount,2)
  assert.ok(result.timeline[0].start.startsWith('2025'))
})

test('prepared timing preserves sliding windows and expires on future publication', async () => {
  const at = NOW + 20000
  const future = row('future', 0, { publish_time: new Date(at).toISOString() })
  const entries = [row('recent'), future]
  const first = await computePreparedAnalytics(entries, 'all', NOW)
  assert.equal(first.expiresAt, at)
  assert.deepEqual(unpackAnalysis(JSON.parse(first.json)).ids, ['recent'])
  const next = await computePreparedAnalytics(entries, 'all', at)
  assert.equal(next.expiresAt, Number.MAX_SAFE_INTEGER)
  assert.deepEqual(unpackAnalysis(JSON.parse(next.json)).ids, ['future', 'recent'])
  const rolling = await computePreparedAnalytics(entries, '24h', at)
  assert.equal(rolling.expiresAt, at + 55000)
  assert.deepEqual(unpackAnalysis(JSON.parse(rolling.json)), analyze(entries, { now: at }))
})
