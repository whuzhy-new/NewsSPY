import test from 'node:test'
import assert from 'node:assert/strict'
import { eventHistoryFilters, eventHistoryParams, filterEventHistory } from '../shared/event-history.mjs'
import { readingScope } from '../shared/reading-scope.mjs'

test('history search covers the entire event set and dates use Beijing time', () => {
  const events = Array.from({ length: 35 }, (_, index) => ({
    name: `事件 ${index}`, incident: index === 34 ? '历史金融进展' : '其他进展', description: '',
    progressAt: index === 34 ? '2026-11-20T16:15:00Z' : '2026-11-19 09:00', lastSeen: '2026-11-22 09:00',
  }))
  const filters = eventHistoryFilters(new URLSearchParams('q=金融&from=2026-11-21&to=2026-11-21'))
  assert.deepEqual(filterEventHistory(events, filters).map(event => event.name), ['事件 34'])
  assert.equal(filterEventHistory(events, { ...filters, end: '2026-11-20', start: '' }).length, 0)
  assert.equal(eventHistoryParams(filters).toString(), 'q=%E9%87%91%E8%9E%8D&from=2026-11-21&to=2026-11-21')
  assert.equal(readingScope('/events', '?view=history&q=金融&from=2026-11-21'),
    '/events/history?q=%E9%87%91%E8%9E%8D&from=2026-11-21')
})

test('history rejects invalid ranges and falls back to the last recorded time only when progress is missing', () => {
  assert.throws(() => eventHistoryFilters(new URLSearchParams('from=2026-02-30')), { status: 400 })
  assert.throws(() => eventHistoryFilters(new URLSearchParams('from=2026-11-22&to=2026-11-21')), { status: 400 })
  assert.throws(() => eventHistoryFilters(new URLSearchParams(`q=${'a'.repeat(201)}`)), { status: 400 })
  const filters = eventHistoryFilters(new URLSearchParams('from=2026-11-21&to=2026-11-21'))
  const events = [{ name: '', incident: '事件', description: '', progressAt: null, lastSeen: '2026-11-21 23:00' }]
  assert.deepEqual(filterEventHistory(events, filters), events)
})
