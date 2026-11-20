import { blankFilters } from './lib.ts'
import { searchFiltersToURL } from '../shared/news-search.mjs'
export { blankDateRange, searchFiltersFromURL, searchFiltersToURL } from '../shared/news-search.mjs'
import type { Filters } from './types.ts'

export const classificationLabels = { pending: '待分类', unassigned: '未归栏' }
export function newsSearchURL(query: string) {
  const params = searchFiltersToURL(new URLSearchParams(), { ...blankFilters, query })
  return params.size ? `/archive?${params}` : '/archive'
}

export function validSearchRange(filters: Filters) {
  const { startDate, startTime, endDate, endTime } = filters
  if (startDate && endDate) return `${startDate} ${startTime || '00:00'}` <= `${endDate} ${endTime || '23:59'}`
  if (!startDate && !endDate && startTime && endTime) return startTime <= endTime
  return true
}
