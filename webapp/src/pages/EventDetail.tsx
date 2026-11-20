import { useMemo } from 'react'
import NewsPhoto from '../components/NewsPhoto'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowUpRight } from 'lucide-react'
import { useData } from '../context'
import { categoryLabels, parseNewsDate } from '../lib'
import type { Category, News, ReadingSnapshot } from '../types'
import { foldEventReprints, originalReportUrl } from '../reprints'
import EventIcon from '../components/EventIcon'
import NewsCard from '../components/NewsCard'
import NewsLink from '../components/NewsLink'
import NewsSource, { ReportSource } from '../components/NewsSource'
import RelativeTime from '../components/RelativeTime'
import { Empty, SectionHeading } from '../components/Shared'
import useReportPhoto from '../components/useReportPhoto'
import './event-detail.css'

const categories = Object.keys(categoryLabels) as Category[]
const dateLabel = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric',
})

function EventPhoto({ reports, lead = false }: { reports: readonly News[]; lead?: boolean }) {
  const state = useReportPhoto(reports)
  if (!state) return null
  const { image, report, onError } = state
  const photo = <NewsPhoto key={image} src={image} alt="" loading={lead ? 'eager' : 'lazy'} decoding="async" onError={onError} />
  if (!lead) return <div className="event-report-photo">{photo}</div>
  const source = originalReportUrl(report.url)
  return <figure className="event-detail-photo">
    {photo}
    <figcaption>{source ? <a href={source} target="_blank" rel="noopener noreferrer" aria-label={`配图来源：${report.media}原文`}>
      {report.media}<ArrowUpRight size={12} aria-hidden="true" />
    </a> : report.media}</figcaption>
  </figure>
}

function ReportRow({ report, sources }: { report: News; sources?: News[] }) {
  const title = report.translated_title || report.title
  const date = parseNewsDate(report.publish_time)
  return <li className="event-report">
    <time dateTime={Number.isFinite(date.getTime()) ? date.toISOString() : undefined} title={`${report.publish_time}（北京时间）`}>{report.publish_time.slice(11, 16)}</time>
    <div className="event-report-story">
      <h4><NewsLink to={`/news/${report.uid}`}>{title}</NewsLink></h4>
      <div className="event-report-sources">
        {sources ? <NewsSource media={report.media} sources={sources} /> : <ReportSource source={report} title={title} />}
      </div>
    </div>
    <EventPhoto reports={sources ?? [report]} />
  </li>
}

function projectedReports(news: News[], preview: NonNullable<ReadingSnapshot['eventDetail']>) {
  const byId = new Map(news.map(report => [report.uid, report]))
  const resolve = (ids: string[]) => ids.flatMap(id => {
    const report = byId.get(id)
    return report ? [report] : []
  })
  return {
    cards: resolve(preview.cardIds), reports: resolve(preview.photoIds),
    incidentReports: resolve(preview.incidentIds),
    sources: new Map(Object.entries(preview.sourceIds).map(([id, group]) => [id, resolve(group)])),
  }
}

export default function EventDetail() {
  const { eventId } = useParams()
  const { state } = useLocation()
  const navigate = useNavigate()
  const { data, reprintIndex } = useData()
  const news = data?.news
  const event = data?.eventLibrary?.events.find(item => item.eventId === eventId)
  const preview = data?.eventDetail
  const { cards, sources, reports, incidentReports } = useMemo(() => {
    if (preview && news) return projectedReports(news, preview)
    const ids = new Set(event?.newsID)
    const reports = (news ?? []).filter(item => ids.has(item.uid))
      .sort((a, b) => b.publish_time.localeCompare(a.publish_time))
    const { cards, sources, representatives } = foldEventReprints(reports, reprintIndex)
    const incidentReports = [...new Set((event?.incidentNewsIDs ?? []).flatMap(id => {
      const report = representatives.get(id)
      return report ? [report] : []
    }))]
    return { cards, sources, reports, incidentReports }
  }, [event, news, preview, reprintIndex])
  const days = useMemo(() => {
    const grouped = new Map<string, News[]>()
    for (const report of cards) {
      const day = report.publish_time.slice(0, 10)
      const group = grouped.get(day) ?? []
      group.push(report)
      grouped.set(day, group)
    }
    return grouped
  }, [cards])

  return <div className="event-detail page-enter">
    {state?.fromEventLink === true ?
      <button type="button" onClick={() => navigate(-1)} className="event-detail-back"><ArrowLeft size={16} aria-hidden="true" />返回</button> :
      <Link to="/events" className="event-detail-back"><ArrowLeft size={16} aria-hidden="true" />新闻焦点</Link>}
    {event ? <article>
      <header className="event-detail-header">
        <div className="event-detail-copy">
          <div className="event-detail-identity">
            <EventIcon name={event.lucide} />
            {event.name && event.name !== event.incident && <span>{event.name}</span>}
          </div>
          <h1>{event.incident}</h1>
          <div className="event-detail-meta">
            {event.status === 'archived' && (event.mergedInto
              ? <Link className="text-button" to={`/events/${event.mergedInto}`}>已归档 · 查看合并后的事件 <ArrowUpRight size={14} aria-hidden="true" /></Link>
              : <span>已归档</span>)}
            <nav aria-label="事件栏目">
              {categories.filter(key => Object.hasOwn(event.ranks, key)).map(key =>
                <Link key={key} to={`/events?category=${key}`}>{categoryLabels[key]}</Link>)}
            </nav>
            {event.progressAt && <span>实质进展于 <RelativeTime value={event.progressAt} /></span>}
          </div>
          {event.description && <p className="event-detail-summary">{event.description}</p>}
          {incidentReports.length > 0 && <div className="event-news-grid event-incident-reports">
            {incidentReports.map(report => <NewsCard key={report.uid} news={report} sources={sources.get(report.uid)} variant="compact"
              showImage={false} showSummary={false} />)}
          </div>}
        </div>
        <EventPhoto key={event.eventId} reports={reports} lead />
      </header>
      <section className="event-report-section" aria-labelledby="event-reports-title">
        <SectionHeading variant="timeline" id="event-reports-title" title="关联报道">
          {days.size > 0 && <span>北京时间</span>}
        </SectionHeading>
        {days.size ? [...days].map(([day, reports]) =>
          <div key={day} className="event-report-day">
            <h3><time dateTime={day}>{dateLabel.format(parseNewsDate(`${day} 00:00`))}</time></h3>
            <ol>{reports.map(report => <ReportRow key={report.uid} report={report} sources={sources.get(report.uid)} />)}</ol>
          </div>
        ) : <p className="muted">暂无关联报道</p>}
        <Link className="event-report-search text-button" to={`/archive?q=${encodeURIComponent((event.name || event.incident))}`}>
          检索相关新闻<ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </section>
    </article> : <Empty title="没有找到这条事件" description="" />}
  </div>
}
