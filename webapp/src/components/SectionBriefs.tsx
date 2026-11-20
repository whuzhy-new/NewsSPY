import type { To } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { Category, Event, News } from '../types'
import { eventHref } from '../event-connections'
import { EventBrief, NewsBrief } from './BriefItems'
import { Empty, ForwardLink, SectionHeading } from './Shared'
import useFittedRows from './useFittedRows'

const mobileLimit = 5

export default function SectionBriefs({ category, events, news, sources, reportsById, showImage, showSummary, focusHref, latestHref, search }: {
  category: Category; events: Event[]; news: News[]; sources: ReadonlyMap<string, readonly News[]>
  reportsById: ReadonlyMap<string, News>; showImage: boolean; showSummary: boolean
  focusHref: To; latestHref: To; search: ReactNode
}) {
  const { listRef, count } = useFittedRows<HTMLUListElement>(news, mobileLimit, true)
  const newestDay = news[0]?.publish_time.slice(0, 10) ?? ''

  return <div className="section-briefs">
    <section className="section-more-focus" aria-labelledby="section-more-focus-heading">
      <SectionHeading variant="feed" id="section-more-focus-heading" title="更多焦点">
        <ForwardLink to={focusHref} className="section-feed-link">全部焦点</ForwardLink>
      </SectionHeading>
      <ul className="brief-list">
        {events.slice(0, 6).map((event, index) => {
          const href = eventHref({ category, event })
          const reports = [...new Set([...(event.incidentNewsIDs ?? []), ...event.newsID])].flatMap(id => {
            const report = reportsById.get(id)
            return report ? [report] : []
          })
          const date = 'progressAt' in event && typeof event.progressAt === 'string' ? event.progressAt : undefined
          return <EventBrief key={href} name={event.name} icon={event.lucide} title={event.incident} href={href} date={date}
            reports={reports} photoReports={reports} showImage={showImage}
            summary={showSummary && index < 3 ? event.description : undefined} />
        })}
      </ul>
    </section>
    <section className="section-stream section-brief-stream" id="section-latest" aria-labelledby="section-stream-heading">
      <SectionHeading variant="feed" id="section-stream-heading" title="即时">
        <ForwardLink to={latestHref} className="section-feed-link">全部即时</ForwardLink>
      </SectionHeading>
      <div className="section-brief-search">{search}</div>
      {news.length > 0 ? <ul className="brief-list section-brief-fit" ref={listRef}>
        {news.slice(0, 18).map((report, index) =>
          <NewsBrief key={report.uid} report={report} sources={sources.get(report.uid)}
            newestDay={newestDay} hidden={index >= count} />)}
      </ul> : <Empty />}
    </section>
  </div>
}
