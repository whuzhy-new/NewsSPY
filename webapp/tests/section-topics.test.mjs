import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { generateSectionTopics } from '../server/section-topics.mjs'

function stream(value) {
  const frame = { choices: [{ delta: { content: JSON.stringify(value) }, finish_reason: 'stop' }] }
  return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  })
}

test('section topic links survive a rename and cooling, while incremental review preserves multi-topic assignments', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'newsspy-section-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'topics.json')
  const originalKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-only-key'
  t.after(() => {
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = originalKey
  })
  const now = Date.parse('2026-11-14T01:00:00Z')
  const report = (uid, title, category = 'taiwan') => ({
    uid, title, body: title, categories: [category], publish_time: '2026-11-14 08:00',
  })
  const news = [report('a', '新北市长政见会'), report('b', '台湾地方选举开票'), report('other', '模型发布', 'ai')]
  const events = [{ name: '新北选举', incident: '新北举行辩论', progressAt: null, ranks: { taiwan: 1 }, newsID: ['a'], incidentNewsIDs: ['a'] }]
  let calls = 0
  let localRace
  const read = async () => JSON.parse(await readFile(file, 'utf8'))
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    calls++
    const input = JSON.parse(JSON.parse(options.body).messages[1].content)
    if (calls === 1) {
      assert.deepEqual(input.events, [['新北选举', '新北举行辩论']])
      assert.deepEqual(input.fixed.map(topic => topic.id), ['elections', 'cross-strait'])
      return stream({ topics: [{ label: '新北市长选战', definition: '新北竞选' }] })
    }
    if (calls === 2) {
      assert.equal(input.reports.length, 2)
      assert.deepEqual(input.reports[0][3], ['新北选举'])
      return stream({ matches: [[1, 1, 3], [2, 1]] })
    }
    if (calls === 3) {
      assert.deepEqual(input.reports.map(row => row[1]), ['选务通告'])
      return stream({ matches: [[1, 1]] })
    }
    if (calls === 4) {
      assert.ok(input.previous.some(topic => topic.id === localRace.id))
      return stream({ topics: [{ previousId: localRace.id, label: '新北市长选举', definition: '新北竞选' }] })
    }
    if (calls === 5) return stream({ matches: [[1, 1, 3], [2, 1], [3, 1]] })
    if (calls === 6 || calls === 8) return stream({ topics: [] })
    if (calls === 7) return stream({ matches: [[1, 1], [2, 1], [3, 1]] })
    return stream({ matches: [[1, 99]] })
  })
  await generateSectionTopics(file, 'taiwan', news, events, { now })
  const [election, , race] = (await read()).topics
  localRace = race
  assert.equal(election.id, 'elections')
  assert.equal(election.fixed, true)
  assert.deepEqual(election.newsIds, ['a', 'b'])
  assert.deepEqual(localRace.newsIds, ['a'])
  assert.equal((await generateSectionTopics(file, 'taiwan', news, events, { now })).updated, false)
  assert.equal(calls, 2)
  news.push(report('c', '选务通告'))
  await generateSectionTopics(file, 'taiwan', news, events, { now: now + 3600_000 })
  assert.deepEqual((await read()).topics[0].newsIds, ['a', 'b', 'c'])
  await generateSectionTopics(file, 'taiwan', news, events, { now: now + 7 * 3600_000 })
  assert.equal((await read()).topics[2].id, localRace.id)
  assert.equal((await read()).topics[2].label, '新北市长选举')
  await generateSectionTopics(file, 'taiwan', news, events, { now: now + 14 * 3600_000 })
  const state = await read()
  assert.equal(state.topics[0].id, election.id)
  assert.equal(state.topics[0].label, '九合一选举')
  assert.equal(state.topics[2].id, localRace.id)
  assert.equal(state.topics[2].active, false)
  assert.deepEqual(state.topics[2].newsIds, ['a'])
  news.push(report('d', '另一场地方选举'))
  await assert.rejects(generateSectionTopics(file, 'taiwan', news, events, { now: now + 21 * 3600_000 }), /未知的归类编号/)
  assert.deepEqual(await read(), state)
})
