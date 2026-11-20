import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const minute = 60_000
const day = 1440 * minute
const shanghaiOffset = 480 * minute
const defaults = { enabled: false, intervalMinutes: 60, dailyWindow: null, nextRunAt: null, lastRunAt: null }

function validInterval(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= 1440
}

function timeMinutes(value) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

function nextRun(config, now) {
  if (!config.enabled) return null
  if (!config.dailyWindow) return new Date(now + config.intervalMinutes * minute).toISOString()
  const { start, end, intervalMinutes, offHoursIntervalMinutes } = config.dailyWindow
  const midnight = Math.floor((now + shanghaiOffset) / day) * day - shanghaiOffset
  const windowStart = midnight + timeMinutes(start) * minute
  const windowEnd = midnight + timeMinutes(end) * minute
  let anchor, boundary, interval
  if (now < windowStart) {
    anchor = windowEnd - day
    boundary = windowStart
    interval = offHoursIntervalMinutes
  } else if (now < windowEnd) {
    anchor = windowStart
    boundary = windowEnd
    interval = intervalMinutes
  } else {
    anchor = windowEnd
    boundary = windowStart + day
    interval = offHoursIntervalMinutes
  }
  const step = interval * minute
  const next = anchor + (Math.floor((now - anchor) / step) + 1) * step
  return new Date(Math.min(next, boundary)).toISOString()
}

export function createCrawlerSchedule(directory) {
  const file = path.join(directory, 'crawler-schedule.json')
  let state = defaults
  try { state = { ...defaults, ...JSON.parse(readFileSync(file, 'utf8')) } }
  catch (error) { if (error.code !== 'ENOENT') throw error }

  function save(next) {
    mkdirSync(directory, { recursive: true })
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(next) + '\n', { mode: 0o600, flag: 'wx' })
      renameSync(temporary, file)
      state = next
    } finally { rmSync(temporary, { force: true }) }
    return state
  }

  return {
    status: () => state,
    configure({ enabled, intervalMinutes, dailyWindow = state.dailyWindow }, now = Date.now()) {
      if (typeof enabled !== 'boolean' || !validInterval(intervalMinutes)) {
        throw Object.assign(new Error('采集间隔请输入 1 至 1440 分钟。'), { status: 400 })
      }
      if (dailyWindow !== null) {
        if (!dailyWindow || !Number.isFinite(timeMinutes(dailyWindow.start)) || !Number.isFinite(timeMinutes(dailyWindow.end)) ||
            timeMinutes(dailyWindow.start) >= timeMinutes(dailyWindow.end) ||
            !validInterval(dailyWindow.intervalMinutes) || !validInterval(dailyWindow.offHoursIntervalMinutes)) {
          throw Object.assign(new Error('请填写有效的日间时段和 1 至 1440 分钟的采集间隔，开始时间须早于结束时间。'), { status: 400 })
        }
        const { start, end, intervalMinutes: daytimeInterval, offHoursIntervalMinutes } = dailyWindow
        dailyWindow = { start, end, intervalMinutes: daytimeInterval, offHoursIntervalMinutes }
      }
      if (enabled === state.enabled && intervalMinutes === state.intervalMinutes && JSON.stringify(dailyWindow) === JSON.stringify(state.dailyWindow)) return state
      const next = { ...state, enabled, intervalMinutes, dailyWindow }
      return save({ ...next, nextRunAt: nextRun(next, now) })
    },
    due: (now = Date.now()) => state.enabled && Date.parse(state.nextRunAt) <= now,
    started(now = Date.now()) {
      return save({ ...state, lastRunAt: new Date(now).toISOString(), nextRunAt: nextRun(state, now) })
    },
  }
}
