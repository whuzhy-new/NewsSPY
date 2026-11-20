import categoryLabels from './categories.json' with { type: 'json' }
import { normalizeQuotes, parseNewsDate } from './news-text.mjs'

export const blankDateRange = { startDate: '', endDate: '', startTime: '', endTime: '' }
export const blankFilters = { query: '', classification: '', categories: [], media: [], ...blankDateRange }
const dateFields = { from: 'startDate', to: 'endDate', after: 'startTime', before: 'endTime' }

export function analysisDateRange(filters) {
  if (!filters.startDate && !filters.endDate) return undefined
  const start = filters.startDate ? `${filters.startDate} ${filters.startTime || '00:00'}:00` : undefined
  const end = filters.endDate ? parseNewsDate(`${filters.endDate} ${filters.endTime || '23:59'}`) : undefined
  return { start, end: end && new Date(end.getTime() + 60000).toISOString() }
}

export function analysisPopulationFilters(filters) {
  return { ...filters, startDate: '', endDate: '',
    startTime: filters.startDate ? '' : filters.startTime, endTime: filters.endDate ? '' : filters.endTime }
}

const queryParts = /(-)?(?:"([^"]*)"|((?:[^\s",、;。!?()[\]{}]|(?<=\d),(?=\d))+))/gu
const latinWord = '[\\p{Script=Latin}\\p{M}\\p{N}_]'

function normalizeForSearch(value) {
  return value.normalize('NFKC').replace(/[“”「」『』]/gu, '"').replace(/\s+/gu, ' ').trim().toLowerCase()
}

function matcher(value) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = /^[\p{Script=Latin}\p{N}_]/u.test(value) ? `(?<!${latinWord})` : ''
  const end = /[\p{Script=Latin}\p{N}_]$/u.test(value) ? `(?!${latinWord})` : ''
  return new RegExp(`${start}${escaped}${end}`, 'u')
}

export function compileKeywordQuery(query) {
  const included = new Map()
  const excluded = new Map()
  for (const [, minus, phrase, word] of normalizeForSearch(query).matchAll(queryParts)) {
    const value = (phrase ?? word).trim()
    if (value && value !== '-') (minus ? excluded : included).set(value, matcher(value))
  }
  if (!included.size && !excluded.size) return undefined
  const terms = [...included.values()]
  const negativeTerms = [...excluded.values()]
  const titlePhrase = included.size > 1 ? matcher([...included.keys()].join(' ')) : undefined

  return item => {
    const titles = [item.title, item.translated_title].map(normalizeForSearch)
    const bodies = [item.body, item.translated_body].map(normalizeForSearch)
    const any = (term, fields) => fields.some(field => term.test(field))
    for (const term of negativeTerms) {
      if (any(term, titles) || any(term, bodies)) return undefined
    }
    let titleMatches = 0
    for (const term of terms) {
      if (any(term, titles)) titleMatches++
      else if (!any(term, bodies)) return undefined
    }
    return titleMatches * 2 + Number(Boolean(titlePhrase && any(titlePhrase, titles)))
  }
}

export function filterNews(news, filters) {
  const legacyWords = filters.legacyKeywords?.terms.map(word => normalizeQuotes(word).toLowerCase())
  const match = !legacyWords ? compileKeywordQuery(filters.query) : undefined
  const byDate = hasDateFilters(filters)
  const filtered = news.filter(item => {
    if (filters.classification === 'pending' && item.classification_status !== 'pending') return false
    if (filters.classification === 'unassigned' && (item.categories.length || item.classification_status === 'pending')) return false
    if (filters.categories.length && !item.categories.some(category => filters.categories.includes(category))) return false
    if (filters.media.length && !filters.media.includes(item.media)) return false
    if (legacyWords) {
      const text = normalizeQuotes(`${item.title} ${item.translated_title} ${item.body} ${item.translated_body}`).toLowerCase()
      if (!(filters.legacyKeywords?.any ? legacyWords.some(word => text.includes(word)) : legacyWords.every(word => text.includes(word)))) return false
    }
    if (byDate) {
      // Published times in the reading pool are stored as Beijing local minutes.
      const stamp = item.publish_time.slice(0, 16)
      const time = stamp.slice(11)
      if (filters.startDate && stamp < `${filters.startDate} ${filters.startTime || '00:00'}`) return false
      if (filters.endDate && stamp > `${filters.endDate} ${filters.endTime || '23:59'}`) return false
      if (!filters.startDate && filters.startTime && time < filters.startTime) return false
      if (!filters.endDate && filters.endTime && time > filters.endTime) return false
    }
    return true
  })
  if (!match) return filtered
  const hits = []
  for (const item of filtered) {
    const score = match(item)
    if (score !== undefined) hits.push({ item, score })
  }
  return hits.sort((a, b) => b.score - a.score || b.item.publish_time.localeCompare(a.item.publish_time)).map(({ item }) => item)
}
export function hasFilters(filters) {
  return Boolean(filters.query.trim()) || Boolean(advancedFilterCount(filters))
}
export function hasDateFilters(filters) {
  return Boolean(filters.startDate || filters.endDate || filters.startTime || filters.endTime)
}
export function advancedFilterCount(filters) {
  return filters.categories.length + filters.media.length + Number(Boolean(filters.classification)) + Number(hasDateFilters(filters))
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const calendar = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(calendar.getTime()) && calendar.toISOString().slice(0, 10) === value
}

export function searchFiltersFromURL(params, includeCategories = true) {
  const terms = params.getAll('q').map(word => word.trim()).filter(Boolean)
  const classification = params.get('classification')
  const range = { ...blankDateRange }
  for (const [key, field] of Object.entries(dateFields)) {
    const value = params.get(key) || ''
    if (field.endsWith('Date') ? validDate(value) : /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) range[field] = value
  }
  return {
    ...blankFilters,
    ...range,
    query: terms.join(' '),
    // Preserve existing links with multiple keyword fields until a new query is submitted.
    ...(terms.length > 1 ? { legacyKeywords: { terms, any: params.get('logic') === 'OR' } } : {}),
    media: [...new Set(params.getAll('media').filter(Boolean))],
    categories: includeCategories ? [...new Set(params.getAll('category').filter(
      value => Object.hasOwn(categoryLabels, value),
    ))] : [],
    classification: includeCategories && (classification === 'pending' || classification === 'unassigned') ? classification : '',
  }
}

const searchParams = ['q', 'logic', 'category', 'media', 'classification', ...Object.keys(dateFields)]

export function searchFiltersToURL(current, filters) {
  const params = new URLSearchParams(current)
  searchParams.forEach(key => params.delete(key))
  if (filters.legacyKeywords) {
    filters.legacyKeywords.terms.forEach(term => params.append('q', term))
    if (filters.legacyKeywords.any) params.set('logic', 'OR')
  } else if (filters.query.trim()) params.set('q', filters.query.trim())
  filters.categories.forEach(category => params.append('category', category))
  filters.media.forEach(media => params.append('media', media))
  if (filters.classification) params.set('classification', filters.classification)
  for (const [key, field] of Object.entries(dateFields)) {
    if (filters[field]) params.set(key, filters[field])
  }
  return params
}
