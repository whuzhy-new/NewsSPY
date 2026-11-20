import { Download } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { News } from '../types'
import type { AnalysisReports } from '../analysis-types'
import { formatReadingReport } from '../context'
import { api, csvText, download } from '../lib'
import { analysisReportCount, fetchAnalysisReports } from '../analysis'
import NewsResults from './NewsResults'
import Modal from './Modal'
import { usePresenceState } from './Motion'
import { ErrorMessage, Loading } from './Shared'

export interface AnalysisDrill { title: string; ids: AnalysisReports; chronological?: boolean; note?: string }
type ReportPage = { news: News[]; version: string; total: number; mediaCount: number; nextOffset: number | null }

export default function AnalysisDrawer({ drill, news, onClose, onRefresh, hydrate = false }: {
  drill: AnalysisDrill; news: News[]; onClose: () => void; onRefresh: () => void; hydrate?: boolean
}) {
  const open = usePresenceState()
  const [page, setPage] = useState<ReportPage | null>(null)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(hydrate)
  const [readingError, setReadingError] = useState('')
  const [restart, setRestart] = useState(false)
  const [expired, setExpired] = useState(false)
  const request = useRef<AbortController | null>(null)
  const scrollBody = useRef<HTMLDivElement>(null)

  const load = useCallback((previous: ReportPage | null = null) => {
    if (request.current || (previous && previous.nextOffset === null)) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setReadingError('')
    const url = '/api/reading/articles/page'
    const task = previous
      ? api<ReportPage>(url, { method: 'POST', body: JSON.stringify({ version: previous.version, offset: previous.nextOffset }), signal: controller.signal })
      : fetchAnalysisReports<ReportPage>(url, drill.ids, { chronological: Boolean(drill.chronological) }, controller.signal)
    task
      .then(result => {
        if (controller.signal.aborted) return
        if (!previous && scrollBody.current) scrollBody.current.scrollTop = 0
        setPage({ ...result, news: [...(previous?.news ?? []), ...result.news.map(formatReadingReport)] })
        setRestart(false)
        setExpired(false)
        if (!previous) setError(false)
      })
      .catch(error => {
        if (controller.signal.aborted) return
        if (error.status === 409) {
          if (!previous && !Array.isArray(drill.ids)) setExpired(true)
          else setRestart(true)
        }
        setReadingError(error.status === 409 ? error.message : '无法读取报道样本。')
      })
      .finally(() => {
        if (request.current === controller) { request.current = null; setLoading(false) }
      })
  }, [drill.ids, drill.chronological])
  useEffect(() => {
    if (!hydrate || !open) return
    load()
    return () => { request.current?.abort(); request.current = null }
  }, [hydrate, open, load])

  const sampleSize = useMemo(() => analysisReportCount(drill.ids), [drill.ids])
  const matched = useMemo(() => {
    if (hydrate) return page?.news ?? []
    const ids = new Set(Array.isArray(drill.ids) ? drill.ids : [])
    return news.filter(item => ids.has(item.uid)).sort((a, b) => drill.chronological
      ? a.publish_time.localeCompare(b.publish_time) : b.publish_time.localeCompare(a.publish_time))
  }, [page, news, drill, hydrate])
  const mediaCount = page?.mediaCount ?? new Set(matched.map(item => item.media)).size
  const total = page?.total ?? (hydrate ? sampleSize : matched.length)
  async function exportReports() {
    setError(false)
    setExporting(true)
    try {
      const reports = page
        ? await api<News[]>('/api/reading/articles', { method: 'POST', body: JSON.stringify({ version: page.version }) })
        : matched
      download(csvText(reports), 'NewsSPY-关联报道.csv')
    } catch (error) {
      if ((error as { status?: number }).status === 409) {
        setRestart(true)
        setReadingError('报道样本已更新，请重新读取。')
      } else setError(true)
    }
    finally { setExporting(false) }
  }

  return <Modal open={open} onClose={onClose} kind="drawer" title={drill.title} closeLabel="关闭关联报道"
    className="analysis-reading" backdropClassName="analysis-reading-backdrop" bodyClassName="analysis-reading-body" bodyRef={scrollBody}
    summary={<span>{total} 篇报道{(page || !hydrate) && ` · ${mediaCount} 家媒体`}{drill.chronological ? ' · 按发表时间排列' : ''}</span>}
    actions={<>
      {restart && page?.nextOffset === null && <button type="button" className="text-button" disabled={loading}
        onClick={() => load()}>重新读取报道样本</button>}
      <button className="text-button" disabled={exporting || (hydrate && (!page || restart))} onClick={() => void exportReports()}><Download size={15} />{exporting ? '正在导出' : '导出这些报道'}</button>
      <button className="btn btn-primary" onClick={onClose}>完成</button>
    </>}>
    {drill.note && <p className="reading-note">{drill.note}</p>}
    {error && <p className="muted" role="alert">导出失败，请重试。</p>}
    {readingError && (!page || expired) && <><ErrorMessage>{readingError}</ErrorMessage>
      <button type="button" className="text-button" onClick={expired ? onRefresh : () => load()}>{expired ? '重新分析' : '重试'}</button></>}
    {hydrate && !page ? loading && <Loading label="正在读取报道样本" /> :
      <NewsResults key={drill.title} news={matched} view="list" batchSize={20} showSummary showImage={false}
        remote={page && !expired ? { total, loading, error: readingError, load: () => load(restart ? null : page) } : undefined} />}
  </Modal>
}
