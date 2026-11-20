import { parseNewsDate } from './news-text.mjs'

const dateParts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

function validDate(value) {
  if (!value) return true
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function eventHistoryFilters(params) {
  const query = (params.get('q') ?? '').trim()
  const start = params.get('from') ?? ''
  const end = params.get('to') ?? ''
  if (query.length > 200 || !validDate(start) || !validDate(end) || (start && end && start > end)) {
    throw Object.assign(new Error('事件检索条件无效，请检查关键词和日期范围。'), { status: 400 })
  }
  return { query, start, end }
}

export function eventHistoryParams(filters) {
  const params = new URLSearchParams()
  if (filters.query) params.set('q', filters.query)
  if (filters.start) params.set('from', filters.start)
  if (filters.end) params.set('to', filters.end)
  return params
}

export function filterEventHistory(events, filters) {
  const query = filters.query.normalize('NFKC').toLocaleLowerCase()
  return events.filter(event => {
    if (query && ![event.name, event.incident, event.description].some(value =>
      (value ?? '').normalize('NFKC').toLocaleLowerCase().includes(query))) return false
    if (!filters.start && !filters.end) return true
    const date = parseNewsDate(event.progressAt || event.lastSeen || '')
    if (!Number.isFinite(date.getTime())) return false
    const parts = Object.fromEntries(dateParts.formatToParts(date).map(part => [part.type, part.value]))
    const day = `${parts.year}-${parts.month}-${parts.day}`
    return (!filters.start || day >= filters.start) && (!filters.end || day <= filters.end)
  })
}
