import NewsLink from './NewsLink'
import { parseNewsDate } from '../lib'
import type { Event, HomeReport } from '../types'
import EventIcon from './EventIcon'
import EventLink from './EventLink'
import FocusTitle from './FocusTitle'
import NewsPhoto from './NewsPhoto'
import NewsSource, { MediaLogo } from './NewsSource'
import RelativeTime from './RelativeTime'
import useReportPhoto from './useReportPhoto'
import './brief-items.css'

export type HighlightHeadingProps = { name?: string; icon?: Event['lucide']; title: string; href: string }

export function HighlightHeading({ name, icon, title, href }: HighlightHeadingProps) {
  const separateName = name && name !== title
  return <>
    {separateName && <span className="highlight-event-name"><EventIcon name={icon} /><span>{name}</span></span>}
    <h3 className="highlight-title"><EventLink to={href}>
      {!separateName && icon && <EventIcon name={icon} />}
      {name || icon ? <FocusTitle title={title} /> : title}
    </EventLink></h3>
  </>
}

export function EventBrief({ name, icon, title, href, date, reports, photoReports, showImage, summary, hidden }: HighlightHeadingProps & {
  date?: string; reports: readonly HomeReport[]; photoReports?: readonly HomeReport[]
  showImage: boolean; summary?: string; hidden?: boolean
}) {
  const latestReports = [...reports].sort((a, b) => b.publish_time.localeCompare(a.publish_time))
  const photo = useReportPhoto(showImage ? photoReports ?? latestReports : [])
  const media = [...new Set(latestReports.map(report => report.media.trim()).filter(Boolean))]
  const visibleMedia = media.slice(0, 2)
  const remainingMedia = media.length - visibleMedia.length
  return <li className="event-brief-item" inert={hidden}>
    <div className="event-brief-entry">
      <div>
        <HighlightHeading name={name} icon={icon} title={title} href={href} />
        <div className="event-brief-meta">
          {date && <RelativeTime value={date} />}
          {visibleMedia.map(name => <MediaLogo key={name} media={name} />)}
          {remainingMedia > 0 && <span className="event-brief-media-count" title={`共 ${media.length} 家媒体`}>+{remainingMedia}</span>}
        </div>
        {summary && <p className="event-brief-summary">{summary}</p>}
      </div>
      {photo && <NewsPhoto key={photo.image} className="event-brief-photo"
        src={photo.image} alt="" loading="lazy" decoding="async" onError={photo.onError} />}
    </div>
  </li>
}

export function NewsBrief({ report, sources, newestDay, hidden }: { report: HomeReport; sources?: readonly HomeReport[]; newestDay: string; hidden: boolean }) {
  const date = parseNewsDate(report.publish_time)
  const recent = report.publish_time.slice(0, 10) === newestDay
  return <li className="news-brief" inert={hidden}>
    <div className="news-brief-entry">
      <time dateTime={Number.isFinite(date.getTime()) ? date.toISOString() : undefined} title={`${report.publish_time}（北京时间）`}>
        {!recent && <span>{report.publish_time.slice(5, 10)}</span>}
        {report.publish_time.slice(11, 16)}
      </time>
      <div className="news-brief-story">
        <h3><NewsLink to={`/news/${report.uid}`}>{report.translated_title || report.title}</NewsLink></h3>
        <div className="news-brief-sources"><NewsSource media={report.media} sources={sources} /></div>
      </div>
    </div>
  </li>
}
