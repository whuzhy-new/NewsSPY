import type { Analysis, AnalysisReports } from '../src/analysis-types'

export type AnalysisSampleRef = { sample: string; group: number }
export interface IndexedAnalysis {
  encoding: 'indexed'
  statistics: unknown
  reportIds: string[]
  groups: number[][]
  similar: number
  sample?: string
}
export interface SummaryAnalysis {
  encoding: 'summary'
  statistics: unknown
  groupSizes: number[]
  similar: number
  sample: string
  deferred?: true
}
export const analysisPreviewGroupLimit: number
export type AnalysisDetail = {
  groups: Pick<Analysis<AnalysisReports>, 'groups'>
  exploration: Pick<Analysis<AnalysisReports>, 'words' | 'nodes' | 'links'>
}
export interface AnalysisDetailPacket { statistics: unknown; groupSizes: number[] }
export function packAnalysis(analysis: Analysis): IndexedAnalysis
export function summarizeAnalysis(packet: IndexedAnalysis, preview?: boolean): Omit<SummaryAnalysis, 'sample'>
export function packAnalysisDetail(packet: IndexedAnalysis, view: keyof AnalysisDetail): AnalysisDetailPacket
export function unpackAnalysisDetail<K extends keyof AnalysisDetail>(packet: AnalysisDetailPacket, sample: string): AnalysisDetail[K]
export function unpackAnalysis(packet: Analysis | IndexedAnalysis): Analysis
export function unpackAnalysis(packet: Analysis | IndexedAnalysis | SummaryAnalysis): Analysis<AnalysisReports>
export function analysisSampleRef(ids: string[]): AnalysisSampleRef | undefined
export function similarReportIds<R extends AnalysisReports>(analysis: Analysis<R>): R
