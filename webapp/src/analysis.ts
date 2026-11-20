import type { Filters, News } from './types'
import type { Analysis, AnalysisReports, Change } from './analysis-types'
import { api, filterNews, formatDate } from './lib.ts'
import { analysisDateRange, analysisPopulationFilters } from '../shared/news-search.mjs'
import { analysisSampleRef, unpackAnalysisDetail, type AnalysisDetail, type AnalysisDetailPacket } from '../shared/analysis-wire.mjs'

export const analysisReportCount = (reports: AnalysisReports) => Array.isArray(reports) ? new Set(reports).size : reports.count

export async function fetchAnalysisDetail<K extends keyof AnalysisDetail>(sample: string, view: K, signal?: AbortSignal) {
  const params = new URLSearchParams({ view })
  const packet = await api<AnalysisDetailPacket>(`/api/analytics/samples/${encodeURIComponent(sample)}?${params}`, { signal })
  return unpackAnalysisDetail<K>(packet, sample)
}

export async function fetchAnalysisReports<T>(url: string, reports: AnalysisReports, fields: { chronological?: boolean } = {}, signal?: AbortSignal) {
  const post = (selection: { ids: string[] } | NonNullable<ReturnType<typeof analysisSampleRef>>) =>
    api<T>(url, { method: 'POST', body: JSON.stringify({ ...fields, ...selection }), signal })
  if (!Array.isArray(reports)) return post({ sample: reports.sample, group: reports.group })
  const reference = analysisSampleRef(reports)
  if (reference) {
    try { return await post(reference) }
    catch (error) {
      if (signal?.aborted || ![400, 409].includes((error as { status: number }).status)) throw error
    }
  }
  return post({ ids: reports })
}

export function analysisScope(news: News[], filters: Filters) {
  // The previous period uses identical keyword/media/category filters, outside the current date window.
  return { population: filterNews(news, analysisPopulationFilters(filters)), range: analysisDateRange(filters) }
}
export function changeLabel(change: Change) {
  if (change.state === 'new') return '本期新见'
  if (change.percent === null) return change.current === 0 && change.previous === 0 ? '—' : '基数较小'
  return `${change.percent > 0 ? '+' : ''}${change.percent}%`
}
export const windowLabel = (analysis: Analysis<AnalysisReports>) => `${formatDate(analysis.window.start)} — ${formatDate(new Date(Date.parse(analysis.window.end) - 1).toISOString())}`
export function analysisReport(analysis: Analysis<AnalysisReports>, news: News[]) {
  return [
    'NewsSPY 新闻观察报告', `生成时间：${formatDate(analysis.generatedAt)}`, `当前时段：${windowLabel(analysis)}`,
    `对照时段：${formatDate(analysis.window.previousStart)} — ${formatDate(analysis.window.previousEnd)}`,
    `收录报道：${analysis.analyzedCount} 篇；对照期 ${analysis.summary.reports.previous} 篇`, `覆盖媒体：${analysis.media.length} 家`,
    `相似报道：${analysis.groups.length} 组，共 ${analysis.summary.groupedReports} 篇`, '',
    '话题动向', ...analysis.topics.map((topic, i) => `${i + 1}. ${topic.name}：${topic.value} 篇 / ${topic.mediaCount} 家媒体；对照期 ${topic.change.previous} 篇；${analysis.quality.comparisonHasRecords ? changeLabel(topic.change) : '无对照样本'}`), '',
    '媒体关注', ...analysis.media.map(medium => `${medium.name}：${medium.value} 篇，占 ${(medium.share * 100).toFixed(1)}%`), '',
    '相似报道组', ...analysis.groups.map(group => `${group.title}：${group.count} 篇 / ${group.mediaCount} 家媒体；样本内最早 ${formatDate(group.firstAt)}`), '',
    '统计口径', '全部指标使用当前时段的同一组去重新闻。每个词在一篇报道内只计一次。实体采用本地词典识别，相似报道采用标题相似度与72小时时间窗口归组。',
    '升温排序综合报道量、覆盖媒体数、相较上期的增量。对照期少于3篇不计算百分比。',
    '以上反映本项目收录范围。空档表示没有收录记录，采集覆盖未经连续验证；增量不能直接解释为全网热度增长。', analysis.quality.categoryCounting, '',
    '新闻样本', ...news.map(item => `${item.translated_title || item.title}\n${item.media} · ${formatDate(item.publish_time)}\n${item.url}\n`),
  ].join('\n')
}
