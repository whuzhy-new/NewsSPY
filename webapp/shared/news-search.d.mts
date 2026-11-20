import type { Filters, News } from '../src/types'
import type { AnalysisRange } from '../src/analysis-types'

export const blankFilters: Filters
export const blankDateRange: Pick<Filters, 'startDate' | 'endDate' | 'startTime' | 'endTime'>
export function analysisDateRange(filters: Filters): AnalysisRange | undefined
export function analysisPopulationFilters(filters: Filters): Filters
export function filterNews<T extends News>(news: T[], filters: Filters): T[]
export function hasFilters(filters: Filters): boolean
export function hasDateFilters(filters: Filters): boolean
export function advancedFilterCount(filters: Filters): number
export function searchFiltersFromURL(params: URLSearchParams, includeCategories?: boolean): Filters
export function searchFiltersToURL(current: URLSearchParams, filters: Filters): URLSearchParams
