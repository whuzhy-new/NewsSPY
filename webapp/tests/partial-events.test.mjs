import test from 'node:test'
import assert from 'node:assert/strict'
import { parseEventDrafts } from '../src/partial-events.ts'

test('a title and summary appear while the JSON object is still incomplete', () => {
  const title = '{"events":[{"incident":"全球经'
  assert.throws(() => JSON.parse(title))
  assert.deepEqual(parseEventDrafts(title)[0], { index: 0, lucide: 'Newspaper', incident: '全球经', description: '', newsID: [], incidentNewsIDs: [], complete: false, titleComplete: false, descriptionComplete: false })
  const summary = '{"events":[{"incident":"全球经济","description":"贸易政策正在'
  assert.throws(() => JSON.parse(summary))
  const event = parseEventDrafts(summary)[0]
  assert.equal(event.incident, '全球经济')
  assert.equal(event.titleComplete, true)
  assert.equal(event.description, '贸易政策正在')
  assert.equal(event.descriptionComplete, false)
})

test('related news appears only when an entire ID is received', () => {
  const prefix = '{"events":[{"incident":"事件","description":"摘要","newsID":['
  assert.deepEqual(parseEventDrafts(prefix + '"news-12')[0].newsID, [])
  assert.deepEqual(parseEventDrafts(prefix + '"news-123", "news-4')[0].newsID, ['news-123'])
  assert.deepEqual(parseEventDrafts(prefix + '"news-123", "news-456"]}]}')[0].newsID, ['news-123', 'news-456'])
})

test('earlier event cards keep their content while a later card grows', () => {
  const first = '{"incident":"第一条","description":"已完整生成","newsID":["one"]}'
  const prefix = `{"events":[${first},`
  const before = parseEventDrafts(prefix)
  const after = parseEventDrafts(prefix + '{"incident":"第二条正在补')
  assert.equal(before[0].complete, true)
  assert.deepEqual(after[0], before[0])
  assert.equal(after[1].index, 1)
  assert.equal(after[1].incident, '第二条正在补')
  assert.equal(after[1].complete, false)
})

test('escaped quotes, braces and Unicode stay readable at every stream boundary', () => {
  const title = '人物说“你好”与 "{文本}"'
  const full = JSON.stringify({ events: [{ incident: title, description: '第一行\n第二行\\路径', newsID: ['id"123'] }] })
  for (let end = 0; end <= full.length; end++) assert.doesNotThrow(() => parseEventDrafts(full.slice(0, end)))
  const event = parseEventDrafts(full)[0]
  assert.equal(event.incident, '人物说「你好」与 "{文本}"')
  assert.equal(event.description, '第一行\n第二行\\路径')
  assert.deepEqual(event.newsID, ['id"123'])
  assert.equal(event.complete, true)
  assert.equal(parseEventDrafts('{"events":[{"incident":"\\u4e2d\\u658')[0].incident, '中')
  assert.equal(parseEventDrafts('{"events":[{"incident":"标题\\uD83D')[0].incident, '标题')
  assert.equal(parseEventDrafts('{"events":[{"incident":"标题\\uD83D\\uDE00')[0].incident, '标题')
})

test('legacy arrays, reordered fields, duplicated IDs and emoji titles are normalized', () => {
  const event = parseEventDrafts('[{"newsID":["1","1",2],"description":"摘要","incident":"🇨🇳 经济新闻"}]')[0]
  assert.equal(event.incident, '经济新闻')
  assert.equal(event.description, '摘要')
  assert.deepEqual(event.newsID, ['1', '2'])
  assert.equal(event.titleComplete, true)
  assert.equal(event.descriptionComplete, true)
  assert.equal(event.complete, true)
})

test('partial keys, malformed prefixes and deep unknown fields never expose syntax as a title', () => {
  for (const value of ['', '{', '{"eve', '{"events":', '{"events":[{', '{"events":[{"incid', 'not json', '{"events":[00']) assert.deepEqual(parseEventDrafts(value), [])
  assert.deepEqual(parseEventDrafts('{"events":[{"__proto__":{"polluted":true},"incident":"安全标题'), [{ index: 0, lucide: 'Newspaper', incident: '安全标题', description: '', newsID: [], incidentNewsIDs: [], complete: false, titleComplete: false, descriptionComplete: false }])
  assert.equal({}.polluted, undefined)
})

test('Lucide names render only after a complete allowed value, including fields arriving late', () => {
  const prefix='{"events":[{"incident":"政策公告","lucide":"Land'
  assert.equal(parseEventDrafts(prefix)[0].lucide,'Newspaper')
  assert.equal(parseEventDrafts(prefix+'mark"')[0].lucide,'Landmark')
  assert.equal(parseEventDrafts('{"events":[{"lucide":"Cpu","incident":"模型发布')[0].lucide,'Cpu')
  for(const icon of ['<svg onload=alert(1)>','https://example.com/icon','NotAnIcon']) {
    const data=JSON.stringify({events:[{lucide:icon,incident:'标题',description:'摘要',newsID:[]}]})
    assert.equal(parseEventDrafts(data)[0].lucide,'Newspaper')
  }
})
