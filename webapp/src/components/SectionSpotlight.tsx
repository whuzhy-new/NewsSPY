import { useMemo, type ReactNode } from 'react'
import NewsPhoto from './NewsPhoto'
import type { Category, Event, News } from '../types'
import { eventHref } from '../event-connections'
import { useData } from '../context'
import { selectRelatedReports } from '../reprints'
import EventIcon from './EventIcon'
import EventLink from './EventLink'
import FocusTitle from './FocusTitle'
import PhotoCredit from './PhotoCredit'
import RelatedReports from './RelatedReports'
import RelativeTime from './RelativeTime'
import { findReportPhoto, useReportPhotoFailures } from './useReportPhoto'

function EventName({ event }: { event: Event }) {
  return <div className="section-event-name">
    <EventIcon name={event.lucide} />
    {event.name && <span>{event.name}</span>}
  </div>
}

function SpotlightHeading({ event, href }: { event: Event; href: string }) {
  return <div>
    <EventName event={event} />
    <h3><EventLink to={href}><FocusTitle title={event.incident} /></EventLink></h3>
    {'progressAt' in event && typeof event.progressAt === 'string' && <RelativeTime value={event.progressAt} />}
  </div>
}

function SpotlightPhoto({ report, image, href, title, onError }: {
  report: News; image: string; href: string; title: string; onError: () => void
}) {
  return <figure className="section-focus-photo credited-photo">
    <EventLink to={href} tabIndex={-1} aria-label={title}>
      <NewsPhoto key={image} src={image} alt="" fetchPriority="high" decoding="async" onError={onError} />
    </EventLink>
    <PhotoCredit report={report} />
  </figure>
}

function SpotlightReports({ pinned, latest, groups, resolve }: { pinned: News[]; latest: News[]; groups?: string[][]; resolve: (ids: string[]) => News[] }) {
  const { reprintIndex } = useData()
  const related = groups ? groups.flatMap(ids => {
    const sources = resolve(ids)
    return sources.length ? [{ report: sources[0], sources }] : []
  }) : selectRelatedReports(latest, pinned, reprintIndex)
  return <RelatedReports className="section-focus-reports" related={related} />
}

export default function SectionSpotlight({ category, events, reports, showImage, showSummary, heading, renderFollowing }: {
  category: Category; events: Event[]; reports: News[]; showImage: boolean; showSummary: boolean
  heading: ReactNode; renderFollowing: (remaining: Event[], reportsById: ReadonlyMap<string, News>) => ReactNode
}) {
  const featured = events.slice(0, 2)
  const { failedImages, markFailed } = useReportPhotoFailures()
  const byId = useMemo(() => new Map(reports.map(report => [report.uid, report])), [reports])
  if (!featured.length) return null
  const resolve = (ids: string[]) => ids.flatMap(id => {
    const report = byId.get(id)
    return report ? [report] : []
  })
  const getEventReports = (event: Event) => ({
    pinned: resolve(event.incidentNewsIDs ?? []),
    latest: resolve(event.newsID).sort((a, b) => b.publish_time.localeCompare(a.publish_time)),
  })
  let nextEvent = featured.length
  const columns = featured.map(event => {
    const { pinned, latest } = getEventReports(event)
    const href = eventHref({ category, event })
    const photo = showImage ? findReportPhoto([...pinned, ...latest], failedImages) : null
    const supplement = showImage && !photo ? events[nextEvent++] : undefined

    return <div key={href} className="section-focus-column">
      <article className="section-focus-lead">
        <SpotlightHeading event={event} href={href} />
        {photo && <SpotlightPhoto {...photo} href={href} title={event.incident}
          onError={() => markFailed(photo.image)} />}
        {showSummary && event.description && <p className="section-focus-summary">{event.description}</p>}
        <SpotlightReports pinned={pinned} latest={latest} groups={event.relatedReportIds} resolve={resolve} />
      </article>
      {supplement && <article className="section-focus-supplement">
        <SpotlightHeading event={supplement} href={eventHref({ category, event: supplement })} />
        {showSummary && supplement.description && <p className="section-focus-summary">{supplement.description}</p>}
        <SpotlightReports {...getEventReports(supplement)} groups={supplement.relatedReportIds} resolve={resolve} />
      </article>}
    </div>
  })
  return <>
    <section className="section-focus" aria-labelledby="section-focus-heading">
      {heading}
      <div className={`section-focus-grid${featured.length === 1 ? ' section-focus-grid--single' : ''}`}>{columns}</div>
    </section>
    {renderFollowing(events.slice(nextEvent), byId)}
  </>
}
