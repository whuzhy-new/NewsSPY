import type { HomeReport } from '../src/types'

export function originalReportUrl(value: string): string | undefined
export function foldReprints<T extends HomeReport>(input: readonly T[], options?: { allowMissingSummaries?: boolean; allowSharedLead?: boolean }): { cards: T[]; sources: Map<string, T[]> }
type ReprintIndex<T> = ReadonlyMap<string, readonly T[]>
export function indexReprints<T extends HomeReport>(sources: ReprintIndex<T>): ReprintIndex<T>
export function foldEventReprints<T extends HomeReport>(input: readonly T[], reprintIndex?: ReprintIndex<T>): { cards: T[]; sources: Map<string, T[]>; representatives: Map<string, T> }
export type RelatedReport = { report: HomeReport; sources: HomeReport[] }
export function selectRelatedReports<T extends HomeReport>(reports: readonly T[], pinned: readonly T[], reprintIndex?: ReprintIndex<T>): { report: T; sources: T[] }[]
export const eventReportPreviewSize: number
export function groupEventCardReports<T extends HomeReport>(reports: readonly T[], ownIds: ReadonlySet<string>, reprintIndex?: ReprintIndex<T>): { report: T; sources: T[] }[]
