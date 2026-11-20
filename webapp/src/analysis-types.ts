export type AnalysisPeriod = '24h' | '7d' | '30d' | 'all' | 'custom'
export interface AnalysisRange { start?: string; end?: string }
export type AnalysisReports = string[] | { sample: string; group: number; count: number }
export interface Change { current: number; previous: number; delta: number; percent: number | null; state: 'new' | 'small' | 'up' | 'down' | 'stable' }
export interface Counted<R extends AnalysisReports = string[]> { name: string; value: number; ids: R }
export interface AnalysisTopic<R extends AnalysisReports = string[]> extends Counted<R> { id: string; terms: string[]; mediaCount: number; change: Change; series: number[]; score: number }
export interface AnalysisEntity<R extends AnalysisReports = string[]> extends Counted<R> { id: string; type: 'organization' | 'person' | 'place' | 'product'; mediaCount: number; change: Change; series: number[] }
export interface AnalysisGroup<R extends AnalysisReports = string[]> { id: string; title: string; ids: R; count: number; mediaCount: number; firstAt: string; lastAt: string; terms: string[] }
export interface Analysis<R extends AnalysisReports = string[]> {
  version: number; generatedAt: string; analyzedCount: number; ids: R
  deferred?: true
  window: { period: AnalysisPeriod; start: string; end: string; previousStart: string; previousEnd: string; unit: 'hour' | 'day' | 'week' }
  summary: { reports: Change; media: Change; topicCount: number; groupCount: number; groupedReports: number; entities: number }
  timeline: { start: string; end: string; count: number; previous: number; status: 'observed' | 'unobserved'; ids: R; previousIds: R }[]
  topics: AnalysisTopic<R>[]
  media: (Counted<R> & { share: number; change: Change; topicCount: number })[]
  categories: Counted<R>[]
  matrix: { topics: { id: string; name: string }[]; media: { name: string; value: number }[]; cells: { x: number; y: number; count: number; share: number; ids: R }[] }
  groups: AnalysisGroup<R>[]; entities: AnalysisEntity<R>[]
  words: (Counted<R> & { previous: number })[]
  nodes: Counted<R>[]; links: { source: string; target: string; value: number; strength: number; ids: R }[]
  quality: { scopeCount: number; invalidTime: number; future: number; withSummary: number; emptyBuckets: number; coverage: 'unverified'; comparisonHasRecords: boolean; textScope: string; categoryCounting: string }
}
