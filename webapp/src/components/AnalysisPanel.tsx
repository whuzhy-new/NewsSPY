import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { BarChart3, ChevronDown, Download, Info, Network, RefreshCw, Settings2 } from 'lucide-react'
import type { News } from '../types'
import type { Analysis, AnalysisPeriod, AnalysisRange, AnalysisReports } from '../analysis-types'
import { api, categoryLabels, csvText, download, formatDate } from '../lib'
import { analysisReport, analysisReportCount, fetchAnalysisDetail, fetchAnalysisReports, windowLabel } from '../analysis'
import { similarReportIds, unpackAnalysis, type IndexedAnalysis, type SummaryAnalysis } from '../../shared/analysis-wire.mjs'
import { readDesignToken } from '../design-tokens'
import { Empty, ErrorMessage, Loading, SectionHeading } from './Shared'
import ChoiceGroup from './ChoiceGroup'
import { Collapse, Presence, usePresence } from './Motion'
import WordCloud from './WordCloud'
import AnalysisDrawer, { type AnalysisDrill } from './AnalysisDrawer'
import { Delta, EntityTracker, MediaRanking, SimilarReports, SourceMatrix, TopicBoard, type OpenReports } from './AnalysisWidgets'
import useAnalysisDetail from './useAnalysisDetail'

const periods: [AnalysisPeriod, string][] = [['24h','24 小时'],['7d','7 天'],['30d','30 天'],['all','全部']]
const ChartView = lazy(() => import('./Chart'))
function Chart(props: ComponentProps<typeof ChartView>) {
  return <Suspense fallback={<div aria-hidden="true" style={{ height: props.height }} />}><ChartView {...props} /></Suspense>
}
const hourLabel = (value: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value))
type AnalysisView = Analysis<AnalysisReports>
type SavedView = { period: AnalysisPeriod; minCount: number; maxWords: number; scheme: string; trendColor: string; lineWidth: number; background: string; explore: boolean; settings: boolean; drill: AnalysisDrill | null }
const storageKey = 'newsspy:analysis-views'
function readViews(): Record<string, SavedView> {
  try { return JSON.parse(sessionStorage.getItem(storageKey) || '{}') } catch { return {} }
}
function saveView(key: string, view: SavedView) {
  try {
    const views = readViews()
    delete views[key]
    views[key] = view
    const entries = Object.entries(views).slice(-20)
    sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(entries)))
  } catch { /* Session storage may be disabled or full; the analysis remains usable. */ }
}

export default function AnalysisPanel({ news, mode = 'selection', range, onClearRange, actions, initialAnalysis, initialAnalysisExpiresAt, loadFullNews, selection }: {
  news: News[]; mode?: 'monitor' | 'selection'; range?: AnalysisRange; onClearRange?: () => void
  actions?: ReactNode; initialAnalysis?: AnalysisView; initialAnalysisExpiresAt?: number; loadFullNews?: (signal?: AbortSignal) => Promise<News[]>; selection?: string
}) {
  const location = useLocation()
  const viewKey = useMemo(() => {
    const params = new URLSearchParams(location.search)
    params.delete('view')
    return `${location.pathname}?${params}`
  }, [location.pathname, location.search])
  const saved = useMemo(() => readViews()[viewKey], [])
  const expiresAt = initialAnalysisExpiresAt ?? (initialAnalysis ? Date.parse(initialAnalysis.generatedAt) + 60000 : 0)
  const usableInitial = expiresAt > Date.now() ? initialAnalysis : undefined
  const [analysis, setAnalysis] = useState<AnalysisView | null>(usableInitial ?? null)
  const [period, setPeriod] = useState<AnalysisPeriod>(saved?.period ?? (range ? 'custom' : mode === 'monitor' ? '24h' : 'all'))
  const [error, setError] = useState(''), [loading, setLoading] = useState(!usableInitial || Boolean(saved && (saved.period !== usableInitial.window.period || saved.minCount !== 2 || saved.maxWords !== 80))), [retry, setRetry] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(''), [exportDone, setExportDone] = useState(false)
  const [lastExport, setLastExport] = useState('')
  const exportRequest = useRef<AbortController | null>(null)
  const [minCount, setMinCount] = useState(saved?.minCount ?? 2), [maxWords, setMaxWords] = useState(saved?.maxWords ?? 80), [scheme, setScheme] = useState(saved?.scheme ?? 'brand')
  const [trendColor, setTrendColor] = useState(() => saved?.trendColor ?? readDesignToken('--color-brand'))
  const [lineWidth, setLineWidth] = useState(saved?.lineWidth ?? 2)
  const [background, setBackground] = useState(() => saved?.background ?? readDesignToken('--color-background'))
  const chartTheme = useMemo(() => ({
    comparison: readDesignToken('--color-chart-comparison'),
    muted: readDesignToken('--color-muted'),
    border: readDesignToken('--color-border'),
    labelSize: parseFloat(readDesignToken('--font-2xs')),
    node: readDesignToken('--color-chart-bar'),
  }), [])
  const [explore, setExplore] = useState(saved?.explore ?? false), [settings, setSettings] = useState(saved?.settings ?? false), [drill, setDrill] = useState<AnalysisDrill | null>(saved?.drill ?? null)
  useEffect(() => { saveView(viewKey, { period, minCount, maxWords, scheme, trendColor, lineWidth, background, explore, settings, drill }) },
    [viewKey, period, minCount, maxWords, scheme, trendColor, lineWidth, background, explore, settings, drill])
  useEffect(() => () => { exportRequest.current?.abort() }, [])
  const explorePresent = usePresence(explore)
  const explorationSample = analysis?.deferred && !Array.isArray(analysis.ids) ? analysis.ids.sample : undefined
  const exploration = useAnalysisDetail(explorationSample, 'exploration', explore && !loading)
  const ids = useMemo(() => news.map(item => item.uid), [news])
  useEffect(() => { setPeriod(value => range ? 'custom' : value === 'custom' ? mode === 'monitor' ? '24h' : 'all' : value) }, [range?.start, range?.end, mode])
  const requestSettings = JSON.stringify([ids, period, range?.start, range?.end, minCount, maxWords, selection])
  const previousSettings = useRef(requestSettings)
  useEffect(() => {
    if (previousSettings.current !== requestSettings) { setDrill(null); setExportDone(false); setExportError(''); previousSettings.current = requestSettings }
    if (initialAnalysis && period === initialAnalysis.window.period && minCount === 2 && maxWords === 80 &&
      retry === 0 && expiresAt > Date.now()) {
      setAnalysis(initialAnalysis)
      setLoading(false)
      setError('')
      return
    }
    const controller = new AbortController()
    setLoading(true); setError('')
    const timer = setTimeout(() => {
      const input = selection === undefined ? { ids } : { filters: selection, encoding: 'preview' }
      api<Analysis | IndexedAnalysis | SummaryAnalysis>(selection === undefined ? '/api/analytics' : '/api/analytics/selection', {
        method: 'POST', body: JSON.stringify({ ...input, period, ...(period === 'custom' ? range : {}), minCount, maxWords }), signal: controller.signal,
      })
        .then(result => { if (!controller.signal.aborted) setAnalysis(unpackAnalysis(result)) })
        .catch(error => { if (!controller.signal.aborted) setError((error as Error).message) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 120)
    return () => { clearTimeout(timer); controller.abort() }
  }, [ids, period, range?.start, range?.end, minCount, maxWords, retry, initialAnalysis, expiresAt, selection, requestSettings])
  const openReports: OpenReports = (title, matches, note, chronological = false) => { if (analysisReportCount(matches)) setDrill({ title, ids: matches, note, chronological }) }
  function choosePeriod(next: AnalysisPeriod) { setPeriod(next); if (next !== 'custom' && range) onClearRange?.() }
  async function exportAnalysis(kind: string) {
    if (!analysis || exporting) return
    const controller = new AbortController()
    exportRequest.current = controller
    const timer = window.setTimeout(() => controller.abort(), 30000)
    setLastExport(kind); setExportError(''); setExportDone(false); setExporting(true)
    try {
      if (kind === 'json') {
        const packet = Array.isArray(analysis.ids) ? analysis
          : unpackAnalysis(await api<IndexedAnalysis>(`/api/analytics/samples/${encodeURIComponent(analysis.ids.sample)}`, { signal: controller.signal }))
        if (!controller.signal.aborted) { download(JSON.stringify(packet, null, 2), 'NewsSPY-分析统计.json', 'application/json'); setExportDone(true) }
        return
      }
      const reports = selection !== undefined
        ? await fetchAnalysisReports<News[]>('/api/reading/articles', analysis.ids, {}, controller.signal)
        : kind === 'news' && loadFullNews ? await loadFullNews(controller.signal) : news
      const ids = Array.isArray(analysis.ids) ? new Set(analysis.ids) : null
      const selected = ids ? reports.filter(row => ids.has(row.uid)) : reports
      if (kind === 'report') {
        const groups = explorationSample && analysis.summary.groupCount > analysis.groups.length
          ? (await fetchAnalysisDetail(explorationSample, 'groups', controller.signal)).groups : analysis.groups
        if (!controller.signal.aborted) download(analysisReport({ ...analysis, groups }, selected), 'NewsSPY-分析报告.txt', 'text/plain;charset=utf-8')
      } else if (!controller.signal.aborted) download(csvText(selected), 'NewsSPY-分析样本.csv')
      if (!controller.signal.aborted) setExportDone(true)
    } catch { setExportError(controller.signal.aborted ? '导出已取消或超时，请重试。' : '导出失败，请重试。') }
    finally { clearTimeout(timer); if (exportRequest.current === controller) exportRequest.current = null; setExporting(false) }
  }
  const periodBar = <div className="insight-toolbar"><ChoiceGroup<AnalysisPeriod> className="insight-periods" label="分析时段" value={period} onChange={choosePeriod}
    options={[...periods.map(([value, label]) => ({ value, label })), ...(range ? [{ value: 'custom' as const, label: '筛选时段' }] : [])]} /><div className="toolbar-actions">{loading && <RefreshCw className="spin insight-loading" size={15} aria-label="更新分析中" />}{actions}<button className="toolbar-button" aria-label="分析设置" aria-expanded={settings} onClick={() => setSettings(!settings)}><Settings2 size={16} /></button><details className="insight-export"><summary className="toolbar-button" aria-label={exporting ? "正在导出分析" : "导出分析（当前时段）"}><Download size={16} />{exporting ? "正在导出" : "导出分析"}</summary><div className="insight-export-menu">{[['report','分析报告'],['news','新闻样本'],['json','完整统计']].map(([kind,label]) => <button key={kind} disabled={!analysis || loading || exporting || Boolean(error)} onClick={event => { exportAnalysis(kind); event.currentTarget.closest('details')?.removeAttribute('open') }}>{label}</button>)}</div></details></div></div>
  const controls = <Collapse open={settings}><div className="insight-settings"><label>共现最低篇数<input aria-label="共现最低篇数" type="number" min="2" max="200" value={minCount} onChange={event => setMinCount(Math.max(2, Math.min(200, Number(event.target.value) || 2)))} /></label><label>探索词数<select aria-label="探索词数" value={maxWords} onChange={event => setMaxWords(Number(event.target.value))}>{[10,40,80,120,200,500].map(value => <option key={value} value={value}>{value}</option>)}</select></label><label>线条颜色<input type="color" aria-label="趋势线条颜色" value={trendColor} onChange={event => setTrendColor(event.target.value)} /></label><label>线条粗细<input type="range" aria-label="趋势线条粗细" min="1" max="10" value={lineWidth} onChange={event => setLineWidth(Number(event.target.value))} /></label><label>词云背景<input type="color" aria-label="词云背景" value={background} onChange={event => setBackground(event.target.value)} /></label><label>词云配色<select aria-label="词云配色" value={scheme} onChange={event => setScheme(event.target.value)}><option value="brand">NewsSPY 红</option><option value="blue">海蓝</option><option value="viridis">Viridis</option></select></label></div></Collapse>
  if (!analysis && loading) return <>{periodBar}{controls}<Loading label="正在分析新闻样本" /></>
  if (error && !analysis) return <>{periodBar}{controls}<ErrorMessage>{error}</ErrorMessage><button className="btn" onClick={() => setRetry(value => value + 1)}>重新分析</button></>
  if (!analysis) return null
  const hourly = analysis.window.unit === 'hour'
  const explorationData = exploration.data ?? analysis
  const refreshAnalysis = () => { setDrill(null); setRetry(value => value + 1) }
  const openNetworkItem = (value: string) => {
    const [kind, index] = value.split(':')
    const position = Number(index)
    if (kind === 'node') {
      const node = explorationData.nodes[position]
      if (node) openReports(node.name, node.ids)
    } else if (kind === 'link') {
      const link = explorationData.links[position]
      if (link) openReports(`${link.source} · ${link.target}`, link.ids)
    }
  }
  const openBucket = (index: number, previous = false) => {
    const item = analysis.timeline[index]
    if (!item) return
    const shift = previous ? Date.parse(analysis.window.previousStart) - Date.parse(analysis.window.start) : 0
    const start = new Date(Date.parse(item.start) + shift).toISOString(), end = new Date(Date.parse(item.end) + shift).toISOString()
    openReports(`${previous ? '对照期 · ' : ''}${formatDate(start)} 起的报道`, previous ? item.previousIds : item.ids, `${formatDate(start)} — ${formatDate(end)}`)
  }
  const trendOption = {
    color: [trendColor, chartTheme.comparison], tooltip: { trigger: 'axis', renderMode: 'richText' }, legend: { data: ['当前时段','上一等长时段'], right: 0, top: 0, textStyle: { color: chartTheme.muted, fontSize: chartTheme.labelSize }, itemWidth: 15, itemHeight: 4 },
    grid: { left: 38, right: 14, top: 44, bottom: 40 },
    xAxis: { type: 'category', data: analysis.timeline.map(item => hourly ? hourLabel(item.start) : formatDate(item.start).slice(0, 10)), axisLine: { lineStyle: { color: chartTheme.border } }, axisLabel: { color: chartTheme.muted, fontSize: chartTheme.labelSize, hideOverlap: true }, axisTick: { show: false }, boundaryGap: false },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { color: chartTheme.muted, fontSize: chartTheme.labelSize }, splitLine: { lineStyle: { color: chartTheme.border, type: 'dashed' } } },
    series: [
      { name: '当前时段', type: 'line', data: analysis.timeline.map(item => item.count || null), symbolSize: 6, connectNulls: false, lineStyle: { width: lineWidth }, areaStyle: { opacity: .045 }, emphasis: { focus: 'series' } },
      { name: '上一等长时段', type: 'line', data: analysis.timeline.map(item => item.previous || null), symbolSize: 4, connectNulls: false, lineStyle: { width: 1.5, type: 'dashed' } },
    ],
  }
  return <div className="analysis-panel insight-panel" aria-busy={loading}>
    {periodBar}{controls}
    {error && <><ErrorMessage>{error} 当前显示上次分析结果。</ErrorMessage><button type="button" className="btn" onClick={() => setRetry(value => value + 1)}>重新分析</button></>}
    {exporting && <p className="muted" role="status">正在导出当前时段的分析。<button type="button" className="text-button" onClick={() => exportRequest.current?.abort()}>取消</button></p>}
    {exportError && <p className="muted" role="alert">{exportError} <button type="button" className="text-button" onClick={() => void exportAnalysis(lastExport)}>重试</button></p>}
    {exportDone && <p className="muted" role="status">分析已导出。</p>}
    <div className="insight-range"><span>{windowLabel(analysis)}</span><span>{hourly ? '按小时' : analysis.window.unit === 'week' ? '按周' : '按日'} · 北京时间</span><span>仅统计库内报道，采集覆盖尚未经连续验证。</span></div>
    <div className="insight-content" inert={loading}>
      <div className="insight-metrics"><button onClick={() => openReports('当前时段全部报道', analysis.ids)}><span>收录报道</span><strong>{analysis.analyzedCount.toLocaleString()}</strong><Delta value={analysis.summary.reports} comparable={analysis.quality.comparisonHasRecords} /></button><div><span>覆盖媒体</span><strong>{analysis.media.length}</strong><small>对照期 {analysis.summary.media.previous} 家</small></div><button onClick={() => openReports('相似报道样本', similarReportIds(analysis))}><span>相似报道组</span><strong>{analysis.summary.groupCount}</strong><small>涉及 {analysis.summary.groupedReports} 篇报道</small></button><div><span>识别实体</span><strong>{analysis.entities.length}</strong><small>机构 · 人物 · 地区 · 产品</small></div></div>
      {!analysis.analyzedCount ? <Empty title="这个时段暂无收录新闻" description="可切换到更长时段，或调整筛选条件。" /> : <>
        <TopicBoard analysis={analysis} open={openReports} />
        <div className="insight-two-columns"><section className="insight-section"><SectionHeading variant="analysis" title="报道趋势"><BarChart3 size={17} /></SectionHeading><Chart label="当前时段与上一等长时段报道趋势" height={264} option={trendOption} onSelect={event => { if (event.dataIndex !== undefined) openBucket(event.dataIndex, event.seriesIndex === 1) }} /><select className="insight-bucket-select" aria-label="查看时段报道" value="" onChange={event => { const [kind, index] = event.target.value.split(':'); openBucket(Number(index), kind === 'previous') }}><option value="" disabled>查看某一时段的报道</option><optgroup label="当前时段">{analysis.timeline.map((item, index) => item.count > 0 && <option key={item.start} value={`current:${index}`}>{formatDate(item.start)} · {item.count} 篇</option>)}</optgroup><optgroup label="对照时段">{analysis.timeline.map((item,index) => item.previous > 0 && <option key={item.start} value={`previous:${index}`}>对照期第 {index + 1} 段 · {item.previous} 篇</option>)}</optgroup></select></section><MediaRanking analysis={analysis} open={openReports} /></div>
        <SourceMatrix analysis={analysis} open={openReports} /><SimilarReports analysis={analysis} open={openReports} onRefresh={refreshAnalysis} /><EntityTracker analysis={analysis} open={openReports} />
        <div className="insight-category-row">{analysis.categories.map(item => item.value > 0 && <button key={item.name} onClick={() => openReports(categoryLabels[item.name as keyof typeof categoryLabels], item.ids, analysis.quality.categoryCounting)}>{categoryLabels[item.name as keyof typeof categoryLabels]}<strong>{item.value}</strong></button>)}</div>
        <section className="insight-section exploration-section"><button className="insight-disclosure" aria-expanded={explore} onClick={() => setExplore(!explore)}><span><Network size={18} />词语探索</span><ChevronDown size={17} className={explore ? 'rotated' : ''} /></button><Collapse open={explore}>{explorePresent && <div className="insight-exploration">{explorationSample && !exploration.data ? (
          exploration.error
            ? <><ErrorMessage>{exploration.error}</ErrorMessage><button className="btn" onClick={exploration.expired ? refreshAnalysis : exploration.retry}>{exploration.expired ? '重新分析' : '重试'}</button></>
            : <Loading label="正在读取词语探索" />
        ) : <><div className="insight-exploration-actions"><button className="text-button" onClick={() => { const svg = document.getElementById('news-wordcloud'); if (svg) download(svg.outerHTML, 'NewsSPY-词云.svg', 'image/svg+xml') }}><Download size={14} />导出词云</button></div><div className="insight-word-list">{explorationData.words.slice(0, 18).map(word => <button key={word.name} onClick={() => openReports(word.name, word.ids)}>{word.name}<strong>{word.value}</strong></button>)}</div><WordCloud words={explorationData.words} scheme={scheme} background={background} onSelect={name => { const word = explorationData.words.find(item => item.name === name); if (word) openReports(word.name, word.ids) }} />{explorationData.links.length > 0 && <><Chart label="词语共现网络，点击节点或连线查看报道" height={380} option={{ tooltip: { renderMode: 'richText' }, series: [{ type: 'graph', layout: 'force', roam: true, draggable: true, label: { show: true, color: chartTheme.muted, fontSize: chartTheme.labelSize }, force: { repulsion: 260, edgeLength: [60, 140], gravity: .08 }, data: explorationData.nodes.map(node => ({ ...node, symbolSize: Math.min(12 + Math.sqrt(node.value) * 3, 45), itemStyle: { color: chartTheme.node } })), links: explorationData.links, lineStyle: { color: chartTheme.comparison, opacity: .5 }, emphasis: { focus: 'adjacency' } }] }} onSelect={event => { if (event.data?.ids) openReports(event.name || '词语共现报道', event.data.ids) }} /><select className="insight-bucket-select" aria-label="查看词语或共现关系的报道" value="" onChange={event => openNetworkItem(event.target.value)}><option value="" disabled>查看词语或共现关系的报道</option><optgroup label="词语">{explorationData.nodes.map((node, index) => <option key={node.name} value={`node:${index}`}>{node.name} · {node.value} 篇</option>)}</optgroup><optgroup label="共现关系">{explorationData.links.map((link, index) => <option key={`${link.source}:${link.target}`} value={`link:${index}`}>{link.source} · {link.target} · {link.value} 篇</option>)}</optgroup></select></>}</>}</div>}</Collapse></section>
      </>}
      <details className="insight-methodology"><summary><Info size={14} />统计口径与数据覆盖<ChevronDown size={14} /></summary><div><p>仅统计本项目已收录新闻；空档为无收录记录，采集覆盖尚未经连续验证。</p><p>当前时段与上一等长时段采用相同的关键词、媒体和栏目筛选，所有图表使用当前时段全部 {analysis.analyzedCount.toLocaleString()} 篇去重新闻。对照期 {analysis.summary.reports.previous.toLocaleString()} 篇；少于 3 篇时不计算增长百分比。</p><p>热词依据{analysis.quality.textScope}。升温排序综合报道量、覆盖媒体数和相较上期的变化；话题之间允许重叠。实体使用本地词典与别名，相似报道使用标题相似度和 72 小时时间窗口。</p><p>{analysis.quality.categoryCounting}。有摘要 {analysis.quality.withSummary} 篇，{analysis.quality.emptyBuckets} 个时段无收录记录{analysis.quality.future > 0 ? `；排除 ${analysis.quality.future} 条未来时间记录` : ''}{analysis.quality.invalidTime > 0 ? `；排除 ${analysis.quality.invalidTime} 条无效时间记录` : ''}。</p><p>对照时段：{formatDate(analysis.window.previousStart)} — {formatDate(analysis.window.previousEnd)}。统计范围和报道增量不代表全网覆盖或全网热度。</p></div></details>
    </div><Presence show={Boolean(drill)}>{drill && <AnalysisDrawer key={drill.title} drill={drill} news={news}
      hydrate={Boolean(loadFullNews) || selection !== undefined} onClose={() => setDrill(null)}
      onRefresh={refreshAnalysis} />}</Presence>
  </div>
}
