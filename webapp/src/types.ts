import type { EventIconName } from '../shared/event-icons.mjs'
import type categoryLabels from '../shared/categories.json'
export type Category = keyof typeof categoryLabels
export type NewsView = 'list' | 'grid' | 'masonry'
export interface News {
  uid: string; newsID: string; categories: Category[]; aliases: string[]; classification_status: 'pending' | 'classified' | 'manual'; media: string; publish_time: string
  title: string; translated_title: string; body: string; translated_body: string; news_img: string; url: string
}
export type EventReportRow = Pick<News, 'uid' | 'media' | 'publish_time' | 'title' | 'url'>
export type EventReportGroup = { report: EventReportRow; sources?: EventReportRow[] }
export type EventReportPreview = { groups: EventReportGroup[]; total: number; version: string }
export interface Event { lucide: EventIconName; incident: string; description: string; newsID: string[]; incidentNewsIDs?: string[]; eventId?: string; name?: string; relatedReportIds?: string[][]; reportPreview?: EventReportPreview }
export interface LibraryEvent extends Event {
  eventId: string; name: string; incidentNewsIDs: string[]; firstSeen: string; lastSeen: string; progressAt?: string | null; globalRank: number | null; ranks: Partial<Record<Category, number>>
  status?: 'active' | 'archived'; mergedInto?: string | null
}
export type EventRecommendation = Pick<LibraryEvent, 'eventId' | 'name'> & Partial<Pick<LibraryEvent, 'incident'>>
export interface EventLibrary {
  events: LibraryEvent[]; generatedAt: string; windowStart: string; windowEnd: string; articleCount: number
}
export interface EventData { events: Event[]; generatedAt: string | null }
export type HomeReport = Pick<News, 'uid' | 'media' | 'categories' | 'publish_time' | 'title' | 'translated_title' | 'translated_body' | 'body' | 'news_img' | 'url'>
export interface HomeSnapshot {
  news: HomeReport[]; cardIds: string[]; sourceIds: Record<string, string[]>
  eventLibrary: EventLibrary | null; events: Record<Category, EventData> | null
  logos: Bootstrap['logos']; categories: Bootstrap['categories']; latest: string
  partial?: true
  sectionVersion?: string
  recommendations?: (EventRecommendation & Pick<LibraryEvent, 'progressAt'>)[]
}
type RequiredHomeFields = 'uid' | 'media' | 'categories' | 'publish_time' | 'title'
export type HomeWire = Omit<HomeSnapshot, 'news'> & {
  news: (Pick<HomeReport, RequiredHomeFields> & Partial<Omit<HomeReport, RequiredHomeFields>>)[]
}
export type HomeSectionFragment = {
  events: Event[]; news: HomeWire['news']; cardIds: string[]; sourceIds: HomeSnapshot['sourceIds']
}
declare global {
  interface Window {
    __newsspyStartHomeSections?: (version: string) => void
    __newsspyHomeStartup?: {
      version: string
      sections: Record<Category, Promise<{ data: HomeSectionFragment } | { status: number }>>
    }
  }
}
export type CrawlerPhase = 'collecting' | 'translating' | 'classifying' | 'events' | 'merging' | 'ranking' | 'saving'
export interface CrawlerProgress { done: number; total: number; failed: number; skipped: number; source?: string }
export interface CrawlerState {
  running: boolean; stopping?: boolean; stopped?: boolean; action: 'collect' | 'classify' | null; phase: CrawlerPhase | 'idle'; startedAt: string | null;
  finishedAt: string | null; exitCode: number | null; eventCount: number | null; issue: string | null;
  stages: Partial<Record<CrawlerPhase, CrawlerProgress>>; lines: string[]
}
export interface Log { time: string; file: string; amount: string; status: string }
export interface Bootstrap {
  news: News[]; invalid: number; rawTotal: number; logos: Record<string, string>; logs: Log[]
  events: Record<Category, EventData>
  eventLibrary: EventLibrary | null
  categories: Record<Category, { count: number; media: string[]; updatedAt: string | null }>
  pool: { total: number; pending: number; classified: number; manual: number; multiCategory: number; unassigned: number };
  latest: string; earliest: string; mediaCount: number; capabilities: { ai: boolean; aiProvider: string; aiModel: string; aiWindowHours: number }
}
export type ArchivePageInfo = { version: string; total: number; originalTotal: number; nextOffset: number | null }
export type ArchivePage = ArchivePageInfo & { news: News[]; cardIds: string[]; sourceIds: Record<string, string[]> }
export type SectionTopic = { id: string; label: string; fixed: boolean; active: boolean; newsIds?: string[] }
export type SectionTopics = { topics: SectionTopic[]; selected: SectionTopic | null }
export type EventPageInfo = { version: string; total: number; nextOffset: number | null; projected?: true }
export type EventPage = EventPageInfo & { events: LibraryEvent[]; news: News[]; reprintGroups: string[][] }
export type ReadingSnapshot = Bootstrap & {
  recommendations?: EventRecommendation[]
  archive?: { publishers: string[]; cardIds?: string[]; sourceIds?: Record<string, string[]>; page?: ArchivePageInfo; analytics?: boolean }
  section?: { page: ArchivePage; topics: SectionTopics | null; publishers: string[] }
  reprintGroups?: string[][]
  eventPage?: EventPageInfo
  eventDetail?: { cardIds: string[]; incidentIds: string[]; photoIds: string[]; sourceIds: Record<string, string[]> }
  initialAnalysis?: import('./analysis-types').Analysis | import('../shared/analysis-wire.mjs').IndexedAnalysis | import('../shared/analysis-wire.mjs').SummaryAnalysis
  initialAnalysisExpiresAt?: number
}
export interface Filters {
  query: string; legacyKeywords?: { terms: string[]; any: boolean }; classification?: '' | 'pending' | 'unassigned'; categories: Category[]; media: string[]
  startDate: string; endDate: string; startTime: string; endTime: string
}
export interface Topic { words: string[]; label: string; count: number }
export type { Analysis } from './analysis-types'
export interface Resource { rows: Record<string, string>[]; columns: string[]; version: string; label: string; backup?: string }
