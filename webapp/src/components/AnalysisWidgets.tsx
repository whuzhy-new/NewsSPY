import { useState, type CSSProperties } from 'react'
import { ArrowDownRight, ArrowUpRight, ChevronDown } from 'lucide-react'
import type { Analysis, AnalysisEntity, AnalysisReports, Change } from '../analysis-types'
import { analysisPreviewGroupLimit } from '../../shared/analysis-wire.mjs'
import { changeLabel } from '../analysis'
import { formatDate } from '../lib'
import { MediaLogo } from './NewsSource'
import { ErrorMessage, Loading, SectionHeading } from './Shared'
import useAnalysisDetail from './useAnalysisDetail'
import ChoiceGroup from './ChoiceGroup'

type AnalysisView = Analysis<AnalysisReports>
export type OpenReports = (title: string, ids: AnalysisReports, note?: string, chronological?: boolean) => void
export function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 1)
  const points = values.map((value, index) => `${index / Math.max(values.length - 1, 1) * 82},${25 - value / max * 21}`).join(' ')
  return <svg className="insight-spark" viewBox="0 0 84 28" aria-hidden="true"><polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" /></svg>
}
export function Delta({ value, comparable = true }: { value: Change; comparable?: boolean }) {
  return <span className={`insight-delta ${comparable ? value.state : 'small'}`} title={`当前 ${value.current} 篇，对照期 ${value.previous} 篇`}>{comparable && value.percent !== null && value.delta !== 0 && (value.delta > 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />)}{comparable ? changeLabel(value) : '无对照样本'}</span>
}
function More({ expanded, onClick, label }: { expanded: boolean; onClick: () => void; label: string }) {
  return <button className="insight-more" onClick={onClick}>{expanded ? '收起' : label}<ChevronDown size={14} className={expanded ? 'rotated' : ''} /></button>
}
export function TopicBoard({ analysis, open }: { analysis: AnalysisView; open: OpenReports }) {
  const [order, setOrder] = useState('rising'), [all, setAll] = useState(false)
  const effectiveOrder = analysis.quality.comparisonHasRecords ? order : 'volume'
  const topics = [...analysis.topics].sort((a, b) => effectiveOrder === 'volume' ? b.value - a.value : b.score - a.score)
  return <section className="insight-section topic-section"><SectionHeading variant="analysis" title="话题动向"><ChoiceGroup className="insight-segmented" label="话题排序" value={effectiveOrder} onChange={setOrder} options={[
    { value: 'rising', label: '升温', disabled: !analysis.quality.comparisonHasRecords,
      title: !analysis.quality.comparisonHasRecords ? '没有对照样本，按报道量排序' : undefined },
    { value: 'volume', label: '报道量' },
  ]} /></SectionHeading>{topics.length ? <><div className="topic-table-heading"><span>话题</span><span>报道</span><span>媒体</span><span>较上期</span><span>走势</span></div><div className="topic-table">{topics.slice(0, all ? 16 : 8).map((topic, index) => <button className="topic-row" key={topic.id} onClick={() => open(topic.name, topic.ids, `对照期 ${topic.change.previous} 篇；当前覆盖 ${topic.mediaCount} 家媒体。`)} aria-label={`查看话题 ${topic.name}，${topic.value} 篇报道`}><span className="topic-name"><small>{String(index + 1).padStart(2,'0')}</small><strong>{topic.name}</strong></span><span className="insight-number">{topic.value}</span><span className="insight-number muted">{topic.mediaCount}</span><Delta value={topic.change} comparable={analysis.quality.comparisonHasRecords} /><Sparkline values={topic.series} /></button>)}</div>{topics.length > 8 && <More expanded={all} onClick={() => setAll(!all)} label="展开更多话题" />}</> : <p className="insight-empty">当前样本尚不足以形成重复出现的话题。</p>}</section>
}
export function MediaRanking({ analysis, open }: { analysis: AnalysisView; open: OpenReports }) {
  const [all, setAll] = useState(false)
  const max = Math.max(...analysis.media.map(item => item.value), 1)
  return <section className="insight-section"><SectionHeading variant="analysis" title="媒体关注"><span className="insight-caption">占当前样本</span></SectionHeading><div className="media-ranking">{analysis.media.slice(0, all ? undefined : 8).map(item => <button key={item.name} onClick={() => open(item.name, item.ids)} className="media-rank-row"><span className="media-rank-name"><MediaLogo media={item.name} /><span className="media-rank-track"><i style={{ width: `${item.value / max * 100}%` }} /></span></span><strong>{item.value}</strong><span>{(item.share * 100).toFixed(1)}%</span></button>)}</div>{analysis.media.length > 8 && <More expanded={all} onClick={() => setAll(!all)} label={`全部 ${analysis.media.length} 家媒体`} />}</section>
}
export function SourceMatrix({ analysis, open }: { analysis: AnalysisView; open: OpenReports }) {
  const [mode, setMode] = useState('share')
  const matrix = analysis.matrix
  const max = Math.max(...matrix.cells.map(item => mode === 'share' ? item.share : item.count), 1e-6)
  return <section className="insight-section matrix-section"><SectionHeading variant="analysis" title="媒体 × 话题"><ChoiceGroup className="insight-segmented" label="矩阵统计方式" value={mode} onChange={setMode}
    options={[{ value: 'share', label: '媒体内占比' }, { value: 'count', label: '篇数' }]} /></SectionHeading>{matrix.topics.length ? <div className="insight-matrix-scroll"><table className="insight-matrix"><thead><tr><th>媒体</th>{matrix.topics.map(item => <th key={item.id} title={item.name}>{item.name}</th>)}</tr></thead><tbody>{matrix.media.map((medium, y) => <tr key={medium.name}><th>{medium.name}</th>{matrix.topics.map((topic, x) => {
    const cell = matrix.cells[y * matrix.topics.length + x], ratio = (mode === 'share' ? cell.share : cell.count) / max
    return <td key={topic.id}><button disabled={!cell.count} style={{ '--cell-opacity': cell.count ? .06 + ratio * .64 : 0 } as CSSProperties} onClick={() => open(`${medium.name} · ${topic.name}`, cell.ids)} aria-label={`${medium.name}，${topic.name}，${cell.count} 篇，占该媒体 ${(cell.share * 100).toFixed(1)}%`} title={`${cell.count} 篇 · 占该媒体 ${(cell.share * 100).toFixed(1)}%`}>{cell.count ? mode === 'share' ? `${(cell.share * 100).toFixed(cell.share < .1 ? 1 : 0)}%` : cell.count : '—'}</button></td>
  })}</tr>)}</tbody></table></div> : <p className="insight-empty">形成话题后可查看媒体之间的关注分布。</p>}</section>
}
export function SimilarReports({ analysis, open, onRefresh }: { analysis: AnalysisView; open: OpenReports; onRefresh: () => void }) {
  const [all, setAll] = useState(false)
  const count = analysis.summary.groupCount
  const sample = analysis.deferred && !Array.isArray(analysis.ids) && count > analysis.groups.length ? analysis.ids.sample : undefined
  const details = useAnalysisDetail(sample, 'groups', all)
  const groups = all && details.data ? details.data.groups : analysis.groups
  return <section className="insight-section">
    <SectionHeading variant="analysis" title="相似报道"><span className="insight-caption">{count} 组</span></SectionHeading>
    {count ? <>
      <div className="report-groups">{groups.slice(0, all ? undefined : analysisPreviewGroupLimit).map(group =>
        <button key={group.id} className="report-group" onClick={() => open(group.title, group.ids, `样本内最早发表：${formatDate(group.firstAt)}；最近发表：${formatDate(group.lastAt)}。按标题相似度归组。`, true)}>
          <div><span className="group-count">{group.count}<small>篇</small></span><h3>{group.title}</h3><ArrowUpRight size={17} /></div>
          <p>{group.mediaCount} 家媒体<span>·</span>{formatDate(group.lastAt, true)}</p>
        </button>)}</div>
      {all && sample && !details.data && (details.error
        ? <><ErrorMessage>{details.error}</ErrorMessage><button className="btn" onClick={details.expired ? onRefresh : details.retry}>{details.expired ? '重新分析' : '重试'}</button></>
        : <Loading label="正在读取相似报道组" />)}
      {count > analysisPreviewGroupLimit && <More expanded={all} onClick={() => setAll(!all)} label="查看全部相似报道组" />}
    </> : <p className="insight-empty">当前样本没有达到归组阈值的相似标题。</p>}
  </section>
}
export function EntityTracker({ analysis, open }: { analysis: AnalysisView; open: OpenReports }) {
  const labels = { organization: '机构', person: '人物', place: '地区', product: '产品' }
  const [type, setType] = useState<AnalysisEntity['type']>('organization'), [all, setAll] = useState(false)
  const entities = analysis.entities.filter(item => item.type === type)
  return <section className="insight-section"><SectionHeading variant="analysis" title="实体追踪"><ChoiceGroup<AnalysisEntity['type']> className="insight-segmented entity-choices" label="实体类型" value={type}
    onChange={value => { setType(value); setAll(false) }} options={(Object.keys(labels) as AnalysisEntity['type'][]).map(value => ({ value, label: labels[value] }))} /></SectionHeading>{entities.length ? <><div className="entity-grid">{entities.slice(0, all ? undefined : 12).map(entity => <button key={entity.id} className="entity-item" onClick={() => open(entity.name, entity.ids, '按本地实体词典及别名匹配。')}><span><strong>{entity.name}</strong><small>{entity.value} 篇 · {entity.mediaCount} 家媒体</small></span><Sparkline values={entity.series} /></button>)}</div>{entities.length > 12 && <More expanded={all} onClick={() => setAll(!all)} label={`全部 ${entities.length} 个${labels[type]}`} />}</> : <p className="insight-empty">当前样本没有匹配到词典中的{labels[type]}。</p>}</section>
}
