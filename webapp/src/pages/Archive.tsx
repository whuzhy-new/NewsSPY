import { Suspense, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, BarChart3, List } from 'lucide-react'
import { useData } from '../context'
import { api, csvText, download, filterNews, hasFilters } from '../lib'
import NewsResults from '../components/NewsResults'
import ArchivePages from '../components/ArchivePages'
import Tabs, { TabPanel } from '../components/Tabs'
import type { Filters, News } from '../types'
import { useReadingSettings } from '../use-reading-settings'
import { AppliedSearchFilters, SearchControls } from '../components/NewsSearch'
import DisplayOptions from '../components/DisplayOptions'
import { Empty, ErrorMessage, Loading } from '../components/Shared'
import { routePages } from '../route-pages'
import { analysisScope } from '../analysis'
import { foldReprints } from '../reprints'
import { blankDateRange, searchFiltersFromURL, searchFiltersToURL } from '../search'
import { unpackAnalysis } from '../../shared/analysis-wire.mjs'
export default function Archive() {
  const { data, loading, error, refresh } = useData(), [params, setParams] = useSearchParams()
  const filters = useMemo(() => searchFiltersFromURL(params), [params])
  const tab = params.get('view') === 'analysis' ? 'analysis' : 'news'
  function setFilters(value: Filters) {
    const next = searchFiltersToURL(params, value)
    if (next.toString() !== params.toString()) setParams(next)
  }
  function setTab(value: string) {
    setParams(current => {
      const next = new URLSearchParams(current)
      if (value === 'analysis') next.set('view', 'analysis')
      else next.delete('view')
      return next
    })
  }
  const { view, setView, fold, setFold, summary, setSummary, images, setImages } = useReadingSettings(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(false)
  const filtered = useMemo(() => data?.archive?.cardIds ? data.news : filterNews(data?.news || [], filters), [data, filters])
  const firstPage = useMemo(() => data?.archive?.page ? {
    ...data.archive.page, news: data.news, cardIds: data.archive.cardIds ?? [], sourceIds: data.archive.sourceIds ?? {},
  } : undefined, [data])
  const reading = useMemo(() => {
    if (!fold) return { cards: filtered, sources: undefined }
    if (!data?.archive?.cardIds) return foldReprints(filtered)
    const byId = new Map(filtered.map(report => [report.uid, report]))
    const resolve = (ids: string[]) => ids.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
    return { cards: resolve(data.archive.cardIds), sources: new Map(
      Object.entries(data.archive.sourceIds ?? {}).map(([id, sources]) => [id, resolve(sources)]),
    ) }
  }, [fold, filtered, data])
  const scope = useMemo(() => analysisScope(data?.news || [], data?.archive
    ? { ...filters, query: '', legacyKeywords: undefined } : filters), [data, filters])
  const initial = data?.initialAnalysis
  const initialAnalysis = useMemo(() => initial && unpackAnalysis(initial), [initial])
  const loadExport = async (selection = filters) => data?.archive
    ? api<News[]>(`/api/archive/export?${new URLSearchParams({ filters: searchFiltersToURL(new URLSearchParams(), selection).toString() })}`)
    : filterNews(data?.news ?? [], selection)
  async function exportResults() {
    setExporting(true)
    setExportError(false)
    try { download(csvText(await loadExport()), `NewsSPY-新闻-${new Date().toISOString().slice(0,10)}.csv`) }
    catch { setExportError(true) }
    finally { setExporting(false) }
  }
  if (!data) return null
  const total = firstPage ? fold ? firstPage.total : firstPage.originalTotal : reading.cards.length
  return <div className="archive-page page-enter">
    <div className="archive-search">
      <SearchControls value={filters} onChange={setFilters} news={data.news} categories publishers={data.archive?.publishers} />
      <AppliedSearchFilters value={filters} onChange={setFilters} />
    </div>
    <div className="content-toolbar">
      <Tabs label="仓库视图" value={tab} panelId="archive-tab-panel" onChange={setTab} options={[
        { id: 'news', label: '新闻', Icon: List, count: loading || error ? undefined : total.toLocaleString() },
        { id: 'analysis', label: '分析', Icon: BarChart3 },
      ]} />
      <div className="toolbar-actions">
        <button className="toolbar-button" onClick={() => void exportResults()}
          disabled={(!data.archive?.analytics && !(firstPage?.originalTotal ?? filtered.length)) || exporting || loading || Boolean(error)}><Download size={15} aria-hidden="true" />{exporting ? '正在导出' : '导出'}</button>
        {tab === 'news' && <DisplayOptions view={view} onViewChange={next => { setView(next); if (next === 'masonry') setImages(true) }}
          summary={summary} onSummaryChange={setSummary} images={images} onImagesChange={setImages} fold={fold} onFoldChange={setFold} />}
      </div>
    </div>
    {exportError && <p className="muted" role="alert">导出失败，请重试。</p>}
    <TabPanel id="archive-tab-panel" value={tab}>
      {error ? <><ErrorMessage>{error}</ErrorMessage><button className="btn" onClick={() => void refresh()}>重试</button></>
        : loading ? <Loading label="正在读取搜索结果" />
        : tab === 'analysis' ? <Suspense fallback={<Loading label="正在读取分析样本" />}>
        <routePages.analysisPanel.View news={scope.population} range={scope.range}
        initialAnalysis={initialAnalysis} initialAnalysisExpiresAt={data.initialAnalysisExpiresAt}
        selection={data.archive?.analytics ? searchFiltersToURL(new URLSearchParams(), filters).toString() : undefined}
        loadFullNews={data.archive?.analytics ? undefined : () => loadExport({ ...filters, ...blankDateRange })}
        onClearRange={() => setFilters({ ...filters, ...blankDateRange })} /></Suspense> : total ? firstPage && data.archive?.page ?
          <ArchivePages key={JSON.stringify([filters, fold, firstPage.version])} first={firstPage} identity={data.archive.page} folded={fold} view={view}
            filters={searchFiltersToURL(new URLSearchParams(), filters).toString()} summary={summary} images={images} refresh={refresh} /> :
          <NewsResults key={JSON.stringify([filters, fold])} news={reading.cards} sources={reading.sources} view={view} batchSize={20} showSummary={summary} showImage={images} /> : <Empty>
        {hasFilters(filters) && <button type="button" className="btn" onClick={() => setParams(new URLSearchParams())}>清除搜索</button>}
      </Empty>}
    </TabPanel>
    {data.invalid > 0 && <div className="archive-footnote">{data.invalid} 条无效历史记录已单独保留</div>}
  </div>
}
