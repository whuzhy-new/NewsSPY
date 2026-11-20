import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createCrawlerSchedule } from '../server/crawler-schedule.mjs'

const dailyWindow = { start: '11:00', end: '23:00', intervalMinutes: 90, offHoursIntervalMinutes: 360 }
const at = time => Date.parse(`2026-11-20T${time}+08:00`)
const iso = time => new Date(at(time)).toISOString()

function fixture(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'newsspy-schedule-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('daily schedule follows Beijing wall time at day, night and midnight boundaries', t => {
  const directory = fixture(t)
  for (const [now, next] of [
    ['00:00:00', '05:00:00'], ['04:59:59', '05:00:00'], ['05:00:00', '11:00:00'],
    ['10:59:59', '11:00:00'], ['11:00:00', '12:30:00'], ['11:47:00', '12:30:00'],
    ['12:30:00', '14:00:00'], ['21:30:00', '23:00:00'], ['22:59:59', '23:00:00'],
  ]) {
    const schedule = createCrawlerSchedule(directory)
    schedule.configure({ enabled: false, intervalMinutes: 60, dailyWindow }, at(now))
    assert.equal(schedule.configure({ enabled: true, intervalMinutes: 60, dailyWindow }, at(now)).nextRunAt, iso(next))
  }
  const schedule = createCrawlerSchedule(directory)
  schedule.started(at('23:00:00'))
  assert.equal(schedule.status().nextRunAt, new Date('2026-11-21T05:00:00+08:00').toISOString())
})

test('all ten daily slots are spaced correctly across repeated runs without drift', t => {
  const schedule = createCrawlerSchedule(fixture(t))
  schedule.configure({ enabled: true, intervalMinutes: 60, dailyWindow }, at('00:00:00'))
  const slots = ['05:00:00', '11:00:00', '12:30:00', '14:00:00', '15:30:00', '17:00:00', '18:30:00', '20:00:00', '21:30:00', '23:00:00']
  for (const slot of slots) {
    assert.equal(schedule.status().nextRunAt, iso(slot))
    assert.equal(schedule.due(at(slot) - 1), false)
    assert.equal(schedule.due(at(slot)), true)
    schedule.started(at(slot) + 3000)
  }
  assert.equal(schedule.status().nextRunAt, new Date('2026-11-21T05:00:00+08:00').toISOString())
})

test('old fixed-interval files migrate and switching modes persists across restarts', t => {
  const directory = fixture(t)
  const file = path.join(directory, 'crawler-schedule.json')
  writeFileSync(file, JSON.stringify({ enabled: true, intervalMinutes: 60, lastRunAt: iso('10:00:00'), nextRunAt: iso('11:00:00') }))
  let schedule = createCrawlerSchedule(directory)
  assert.equal(schedule.status().dailyWindow, null)
  assert.equal(schedule.status().nextRunAt, iso('11:00:00'))
  schedule.configure({ enabled: true, intervalMinutes: 60, dailyWindow }, at('10:10:00'))
  schedule = createCrawlerSchedule(directory)
  assert.deepEqual(schedule.status().dailyWindow, dailyWindow)
  assert.equal(schedule.status().lastRunAt, iso('10:00:00'))
  assert.equal(schedule.due(at('14:07:00')), true)
  schedule.started(at('14:07:00'))
  assert.equal(schedule.status().nextRunAt, iso('15:30:00'))
  schedule.configure({ enabled: false, intervalMinutes: 60 }, at('14:08:00'))
  assert.equal(schedule.due(at('15:30:00')), false)
  assert.equal(schedule.status().nextRunAt, null)
  assert.deepEqual(schedule.status().dailyWindow, dailyWindow)
  schedule.configure({ enabled: true, intervalMinutes: 45, dailyWindow: null }, at('14:08:00'))
  assert.equal(schedule.status().nextRunAt, iso('14:53:00'))
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).dailyWindow, null)
})

test('invalid windows leave the stored schedule intact and equal settings preserve pending runs', t => {
  const directory = fixture(t)
  const schedule = createCrawlerSchedule(directory)
  const saved = schedule.configure({ enabled: true, intervalMinutes: 60, dailyWindow }, at('10:00:00'))
  const file = path.join(directory, 'crawler-schedule.json')
  const before = readFileSync(file, 'utf8')
  for (const change of [
    { start: '23:00' }, { start: '25:00' }, { end: '11:00' }, { end: 'bad' },
    { intervalMinutes: 0 }, { intervalMinutes: 1.5 }, { offHoursIntervalMinutes: 1441 },
  ]) {
    assert.throws(() => schedule.configure({ enabled: true, intervalMinutes: 60, dailyWindow: { ...dailyWindow, ...change } }), { status: 400 })
    assert.equal(readFileSync(file, 'utf8'), before)
  }
  assert.deepEqual(schedule.configure({ enabled: true, intervalMinutes: 60, dailyWindow }, at('13:00:00')), saved)
  schedule.configure({ enabled: true, intervalMinutes: 60, dailyWindow: { ...dailyWindow, intervalMinutes: 100 } }, at('22:55:00'))
  assert.equal(schedule.status().nextRunAt, iso('23:00:00'))
})
