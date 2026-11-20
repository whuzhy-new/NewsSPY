import { SectionHeading } from './Shared'
import { memo, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Event, EventReportGroup, EventReportPreview, LibraryEvent, News } from '../types'
import type { EventDraft } from '../partial-events'
import NewsCard from './NewsCard'
import EventIcon from './EventIcon'
import EventLink from './EventLink'
import FocusTitle from './FocusTitle'
import { api, categoryLabels } from '../lib'
import { eventHref, type EventConnection } from '../event-connections'
import { eventReportPreviewSize, groupEventCardReports } from '../../shared/reprints.mjs'
import { useData } from '../context'
import RelativeTime from './RelativeTime'

type Props = { event: Event & Partial<EventDraft>; index: number; news: News[]; connections?: EventConnection[]; generating?: boolean; sourceIndex?: ReadonlyMap<string, readonly News[]> }
function legacyGroups(event: Event, news: News[], connections: EventConnection[] | undefined,
  generating: boolean, reprintIndex: ReadonlyMap<string, readonly News[]>) {
  const ownIds = new Set(event.newsID)
  const incidentIds = event.incidentNewsIDs ?? []
  if (generating) incidentIds.forEach(id => ownIds.add(id))
  const relatedIds = new Set([...ownIds, ...(connections?.flatMap(({ event }) => event.newsID) ?? [])])
  const reportsById = new Map(news.filter(item => relatedIds.has(item.uid)).map(item => [item.uid, item]))
  const leadReports = incidentIds.flatMap(id => {
    const report = reportsById.get(id)
    return report ? [report] : []
  })
  leadReports.forEach(item => reportsById.delete(item.uid))
  return groupEventCardReports([...leadReports, ...reportsById.values()], ownIds, reprintIndex)
}

function renderReport({ report, sources }: EventReportGroup) {
  return <NewsCard key={report.uid} news={report} sources={sources && sources.length > 1 ? sources : undefined}
    variant="compact" showImage={false} showSummary={false} />
}

function MoreReports({ eventId, preview }: { eventId: string; preview: EventReportPreview }) {
  const { refresh } = useData()
  const request = useRef<AbortController | null>(null)
  const [groups, setGroups] = useState<EventReportGroup[]>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<{ message: string; stale: boolean }>()
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])

  function load() {
    if (groups || request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError(undefined)
    api<EventReportGroup[]>(`/api/reading/events/${encodeURIComponent(eventId)}/reports?version=${preview.version}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setGroups(result) })
      .catch(error => { if (!controller.signal.aborted) setError({ message: error.message, stale: error.status === 409 }) })
      .finally(() => {
        if (request.current === controller) { request.current = null; setPending(false) }
      })
  }
  return <details className="event-more-reports" onToggle={event => { if (event.currentTarget.open && !error) load() }}>
    <summary>其余 {preview.total - preview.groups.length} 篇报道<ChevronDown size={15} aria-hidden="true" /></summary>
    {pending && <p className="muted" role="status">正在读取报道</p>}
    {error && <p className="muted" role="alert">{error.message} <button className="text-button" onClick={error.stale ? () => void refresh() : load}>
      {error.stale ? '刷新列表' : '重试'}
    </button></p>}
    {groups && <div className="event-news-grid">{groups.map(renderReport)}</div>}
  </details>
}

function EventCard({ event, index, news, connections, generating = false, sourceIndex }: Props) {
  const { reprintIndex } = useData()
  const preview = generating ? undefined : event.reportPreview
  const related = preview?.groups ?? legacyGroups(event, news, connections, generating, sourceIndex ?? reprintIndex)
  const total = preview?.total ?? related.length
  const active = generating && !event.complete
  const titleTyping = active && !event.titleComplete
  const descriptionTyping = active && event.titleComplete && !event.descriptionComplete
  const title = titleTyping ? event.incident : <FocusTitle title={event.incident} />
  const libraryEvent = event as Partial<LibraryEvent>
  return <section className={`event-card ${generating ? 'event-card--draft' : ''}`} aria-busy={active}>
    <div className="event-number"><EventIcon name={event.lucide} /><span>{String(index + 1).padStart(2, '0')}</span></div>
    <div className="event-content">
      <SectionHeading id={generating ? undefined : `summary-event-${index}`} titleTabIndex={generating ? undefined : -1} title={<>
        {event.eventId ? <EventLink to={`/events/${event.eventId}`}>{title}</EventLink> : title}
        {titleTyping && <span className="stream-cursor" aria-hidden="true" />}
      </>}>
        {(total > 0 || libraryEvent.progressAt || libraryEvent.lastSeen || libraryEvent.status === 'archived') && <span className="quiet-label event-card-meta">
          {libraryEvent.status === 'archived' && <span>已归档</span>}
          {libraryEvent.progressAt && <span>实质进展于 <RelativeTime value={libraryEvent.progressAt} showDate /></span>}
          {!libraryEvent.progressAt && libraryEvent.lastSeen && <span>最近记录于 <RelativeTime value={libraryEvent.lastSeen} showDate /></span>}
          {total > 0 && <span>{total} 条关联报道</span>}
        </span>}
      </SectionHeading>
      {(event.description || descriptionTyping) && <p className="event-description">{event.description}{descriptionTyping && <span className="stream-cursor" aria-hidden="true" />}</p>}
      {Boolean(connections?.length) && <nav className="event-connections" aria-label="同一事件的其他栏目">
        {connections?.map(connection => <EventLink key={`${connection.category}-${connection.index}`} to={eventHref(connection)}
          aria-label={`${categoryLabels[connection.category]}：${connection.event.incident}`} title={connection.event.incident}>
          {categoryLabels[connection.category]}<ArrowUpRight size={13} aria-hidden="true" />
        </EventLink>)}
      </nav>}
      {related.length > 0 ? <div className="event-news-grid">{related.slice(0, eventReportPreviewSize).map(renderReport)}</div> : !generating && <p className="muted">暂无关联报道</p>}
      {!generating && total > eventReportPreviewSize && (preview && event.eventId
        ? <MoreReports key={preview.version} eventId={event.eventId} preview={preview} />
        : <details className="event-more-reports"><summary>其余 {total - eventReportPreviewSize} 篇报道<ChevronDown size={15} aria-hidden="true" /></summary>
          <div className="event-news-grid">{related.slice(eventReportPreviewSize).map(renderReport)}</div>
        </details>)}
      {!generating && <Link className="text-button" to={`/archive?q=${encodeURIComponent((event.name || event.incident))}`}>检索相关新闻<ArrowUpRight size={14} /></Link>}
    </div>
  </section>
}

// Completed cards stay in place while the current card receives new text.
export default memo(EventCard, (a, b) => a.index === b.index && a.news === b.news && a.generating === b.generating && a.connections === b.connections && a.event.eventId === b.event.eventId
  && a.sourceIndex === b.sourceIndex
  && a.event.reportPreview === b.event.reportPreview
  && (a.event as Partial<LibraryEvent>).progressAt === (b.event as Partial<LibraryEvent>).progressAt
  && (a.event as Partial<LibraryEvent>).lastSeen === (b.event as Partial<LibraryEvent>).lastSeen
  && (a.event as Partial<LibraryEvent>).status === (b.event as Partial<LibraryEvent>).status
  && a.event.lucide === b.event.lucide && a.event.incident === b.event.incident && a.event.description === b.event.description
  && a.event.newsID.join('\0') === b.event.newsID.join('\0') && a.event.complete === b.event.complete
  && a.event.incidentNewsIDs?.join('\0') === b.event.incidentNewsIDs?.join('\0')
  && a.event.titleComplete === b.event.titleComplete && a.event.descriptionComplete === b.event.descriptionComplete)
