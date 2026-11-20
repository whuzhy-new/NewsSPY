import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectHomeSection, projectHomeSnapshot } from '../server/home.mjs'

function report(uid, media, minute, news_img = '') {
  return {
    uid, media, categories: ['global'], publish_time: `2026-11-17 10:${minute}`,
    title: `Original ${uid}`, translated_title: `标题 ${uid}`, news_img, url: `https://example.com/${uid}`,
  }
}

test('homepage keeps displayed originals and every event photo with just enough reports for the media order', () => {
  const reports = [
    report('older', '媒体甲', '10'),
    report('newer', ' 媒体甲 ', '25'),
    report('photo-first', '媒体甲', '16', 'https://example.com/first.jpg'),
    report('photo-fallback', '媒体甲', '15', 'https://example.com/fallback.jpg'),
    report('other-media', '媒体乙', '20'),
    report('invalid-photo', '媒体甲', '11', 'javascript:void(0)'),
    report('recent', '媒体丙', '30'),
    report('related', '媒体甲', '04'),
    report('reprint', '媒体乙', '06'),
    report('future-lead-photo', '媒体甲', '07', 'https://example.com/next.jpg'),
  ]
  reports.find(row => row.uid === 'recent').translated_body = '即时摘要'
  const first = {
    eventId: 'first', name: '事件名称', incident: '最新进展', progressAt: '2026-11-17 10:20',
    newsID: ['older', 'newer', 'photo-first', 'photo-fallback', 'other-media', 'invalid-photo', 'related'],
    incidentNewsIDs: ['related'], relatedReportIds: [['related', 'reprint']],
  }
  const second = {
    eventId: 'second', name: ' ', incident: '另一事件', progressAt: '2026-11-17 10:10',
    newsID: ['future-lead-photo'], incidentNewsIDs: [], relatedReportIds: [],
  }
  const data = {
    cardIds: ['related', 'recent'], sourceIds: { related: ['related', 'reprint'] },
    news: reports, eventLibrary: { events: [first, second] },
  }
  const compact = projectHomeSnapshot(data, 'compact')
  const byId = new Map(compact.news.map(row => [row.uid, row]))
  assert.equal(compact.partial, true)
  assert.deepEqual(compact.cardIds, ['related', 'recent'])
  assert.deepEqual(compact.sourceIds, data.sourceIds)
  assert.deepEqual(compact.eventLibrary.events[0].newsID, ['newer', 'photo-first', 'photo-fallback', 'other-media'])
  assert.deepEqual(compact.eventLibrary.events[0].relatedReportIds, first.relatedReportIds)
  assert.deepEqual(compact.recommendations, [
    { eventId: 'first', name: '事件名称', progressAt: first.progressAt },
    { eventId: 'second', name: '另一事件', progressAt: second.progressAt },
  ])
  assert.equal(byId.get('recent').title, '标题 recent')
  assert.equal(byId.get('recent').translated_body, '即时摘要')
  assert.equal(byId.get('related').url, 'https://example.com/related')
  assert.equal(byId.get('reprint').url, 'https://example.com/reprint')
  assert.equal(byId.get('photo-fallback').url, 'https://example.com/photo-fallback')
  assert.equal(byId.get('future-lead-photo').news_img, 'https://example.com/next.jpg')
  assert.equal(byId.get('newer').title, '')
  assert.deepEqual(byId.get('newer').categories, [])
  assert.equal(byId.has('older'), false)
  assert.equal(byId.has('invalid-photo'), false)
  assert.equal(projectHomeSnapshot(data, 'sections').news.length, reports.length)
  assert.equal(projectHomeSnapshot(data, 'sections').eventLibrary.events[0].newsID.length, 7)
})

test('separate homepage sections share one event allocation and exclude the desk reports', () => {
  const a = { ...report('a', '媒体甲', '30'), categories: ['global', 'china'] }
  const b = { ...report('b', '媒体乙', '29'), categories: ['global', 'china'] }
  const c = report('c', '媒体甲', '28')
  const d = { ...report('d', '媒体乙', '27'), categories: ['china'] }
  const events = [
    { eventId: 'top', name: '头条', incident: '头条进展', ranks: { global: 1, china: 1 }, newsID: ['a'], incidentNewsIDs: ['a'], relatedReportIds: [['a']] },
    { eventId: 'shared', name: '共享事件', incident: '共享进展', ranks: { global: 2, china: 2 }, newsID: ['c'], incidentNewsIDs: [], relatedReportIds: [['c']] },
    { eventId: 'china', name: '中国事件', incident: '中国进展', ranks: { china: 3 }, newsID: ['d'], incidentNewsIDs: [], relatedReportIds: [] },
  ]
  const data = { eventLibrary: { events }, news: [a, b, c, d], cardIds: ['a', 'b', 'c', 'd'], sourceIds: {} }
  const global = projectHomeSection(data, 'global', 0, 1)
  const china = projectHomeSection(data, 'china', 0, 1)
  assert.deepEqual(global.events.map(event => event.eventId), ['shared'])
  assert.deepEqual(china.events.map(event => event.eventId), ['china'])
  assert.deepEqual(global.news.map(row => row.uid), ['c'])
  assert.deepEqual(china.cardIds, ['d'])
  assert.deepEqual(china.news.map(row => row.uid), ['d'])
})
