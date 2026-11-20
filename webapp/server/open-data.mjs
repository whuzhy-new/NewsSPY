import { createHmac, timingSafeEqual } from 'node:crypto'
import { CATEGORIES, EVENT_LIBRARY_PATH, loadNews } from './data.mjs'
import { eventProgressAt, readEventLibrary } from './event-library.mjs'

const sevenDays = 7 * 24 * 60 * 60 * 1000
const cursorAge = 15 * 60 * 1000
const invalid = message => Object.assign(new Error(message), { status: 400 })
const timeISO = value => new Date(value).toISOString()
const optionalString = (value, field, max) => {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > max) throw invalid(`无效的 ${field}。`)
  return value.trim()
}

function timestamp(value) {
  if (typeof value !== 'string' || !value) return NaN
  // Source dates without an offset are recorded in Beijing time.
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/.exec(value)
  if (!match) return NaN
  const [, date, hours, seconds = ':00', zone = '+08:00'] = match
  const utcMidnight = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(utcMidnight) || timeISO(utcMidnight).slice(0, 10) !== date || hours.slice(0, 2) > '23') return NaN
  return Date.parse(`${date}T${hours}${seconds}${zone}`)
}

function httpLink(value) {
  try {
    const url = new URL(value)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* Optional source link */ }
  return null
}

const displayText = value => (value || '').replaceAll('“', '「').replaceAll('”', '」')
const searchText = value => displayText(value).normalize('NFKC').toLowerCase()
const within = (time, now) => time >= now - sevenDays && time <= now
const siteUrl = (origin, path, id) => `${origin}/${path}/${encodeURIComponent(id)}`

function newsResult(origin, row, time) {
  return {
    id: row.uid,
    title: displayText(row.translated_title || row.title),
    summary: displayText(row.translated_body || row.body),
    media: row.media,
    publishedAt: timeISO(time),
    categories: row.categories,
    originalUrl: httpLink(row.url),
    url: siteUrl(origin, 'news', row.uid),
  }
}

function signedCursor(secret, data) {
  const text = Buffer.from(JSON.stringify(data)).toString('base64url')
  return text + '.' + createHmac('sha256', secret).update(text).digest('base64url')
}

function readCursor(secret, raw, scope, now, filters) {
  const [text, signature] = raw.split('.')
  const expected = createHmac('sha256', secret).update(text).digest()
  const actual = Buffer.from(signature || '', 'base64url')
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(raw) || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw invalid('分页游标无效。')
  }
  const page = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'))
  if (page.scope !== scope || page.asOf > now || now - page.asOf >= cursorAge ||
      JSON.stringify(page.filters) !== JSON.stringify(filters)) throw invalid('分页游标已过期或与筛选条件不符。')
  return page
}

function query(input, kind) {
  const category = optionalString(input.category, 'category', 30)
  if (category && !Object.hasOwn(CATEGORIES, category)) throw invalid('栏目无效。')
  const fromValue = optionalString(input.from, 'from', 40)
  const toValue = optionalString(input.to, 'to', 40)
  const from = fromValue ? timestamp(fromValue) : null
  const to = toValue ? timestamp(toValue) : null
  if ((from !== null && !Number.isFinite(from)) || (to !== null && !Number.isFinite(to)) ||
      (from !== null && to !== null && from > to)) throw invalid('时间范围无效。')
  const limitValue = optionalString(input.limit, 'limit', 3)
  const limit = limitValue ? Number(limitValue) : 30
  if (limitValue && (!/^\d+$/.test(limitValue) || limit < 1 || limit > 100)) throw invalid('limit 须在 1 至 100 之间。')
  return {
    filters: {
      category, from, to, q: searchText(optionalString(input.q, 'q', 200)),
      media: kind === 'news' ? optionalString(input.media, 'media', 120) : '',
    },
    limit, cursor: optionalString(input.cursor, 'cursor', 2500),
  }
}

const compareId = (a, b) => a < b ? -1 : a > b ? 1 : 0
const compare = (a, b) => b.time - a.time || compareId(a.id, b.id)

function eventRecord(row, news, times, origin, now) {
  const reports = row.newsID.flatMap(id => {
    const report = news.get(id)
    const time = times.get(id)
    if (!report || !within(time, now)) return []
    const { summary, categories, ...reference } = newsResult(origin, report, time)
    return [reference]
  })
  return {
    id: row.eventId,
    name: displayText(row.name),
    title: displayText(row.incident),
    summary: displayText(row.description),
    progressAt: timeISO(row.time),
    categories: Object.keys(row.ranks),
    reports,
    ...(row.status === 'archived' ? { status: row.status, mergedInto: row.mergedInto } : {}),
    url: siteUrl(origin, 'events', row.eventId),
  }
}

export async function openData({ kind, id, params, origin, secret, grantId, now }) {
  const options = id ? null : query(params, kind)
  const scope = `${kind}:${grantId}`
  const page = options?.cursor ? readCursor(secret, options.cursor, scope, now, options.filters) : null
  const asOf = page?.asOf ?? now
  // Expired data stays out of subsequent pages even if the cursor's reference time is older.
  const visible = time => within(time, now) && time <= asOf
  const { news } = await loadNews()
  const newsById = new Map(news.map(row => [row.uid, row]))
  const times = new Map(news.map(row => [row.uid, timestamp(row.publish_time)]))
  const publishedAt = new Map(news.flatMap(row => {
    const time = times.get(row.uid)
    return Number.isFinite(time) ? [[row.uid, timeISO(time)]] : []
  }))
  const records = kind === 'news'
    ? news.map(row => ({ id: row.uid, row, time: times.get(row.uid), categories: row.categories }))
    : (readEventLibrary(EVENT_LIBRARY_PATH)?.events ?? []).map(row => {
      const time = timestamp(eventProgressAt(row, publishedAt))
      return { id: row.eventId, row: { ...row, time }, time, categories: Object.keys(row.ranks) }
    })
  const format = ({ row, time }) => kind === 'news' ? newsResult(origin, row, time) : eventRecord(row, newsById, times, origin, now)
  if (id) {
    const record = records.find(record => record.id === id && visible(record.time))
    return record ? format(record) : null
  }
  const { category, from, to, q, media } = options.filters
  const words = q.split(/\s+/u).filter(Boolean)
  const matches = records.filter(record => {
    if (kind === 'events' && record.row.status === 'archived') return false
    if (!visible(record.time) || (page && compare(record, page.last) <= 0)) return false
    const { row, time, categories } = record
    if (category && !categories.includes(category)) return false
    if (media && row.media !== media) return false
    if ((from !== null && time < from) || (to !== null && time > to)) return false
    if (!words.length) return true
    const fields = kind === 'news'
      ? [row.title, row.translated_title, row.body, row.translated_body, row.media]
      : [row.name, row.incident, row.description]
    const haystack = searchText(fields.join(' '))
    return words.every(word => haystack.includes(word))
  }).sort(compare)
  const items = matches.slice(0, options.limit)
  const last = items.at(-1)
  const nextCursor = matches.length > items.length
    ? signedCursor(secret, { scope, asOf, filters: options.filters, last: { id: last.id, time: last.time } })
    : null
  return { items: items.map(format), nextCursor, asOf: timeISO(asOf) }
}
