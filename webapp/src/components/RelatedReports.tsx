import NewsLink from './NewsLink'
import type { RelatedReport } from '../reprints'
import NewsSource from './NewsSource'
import './related-reports.css'

export default function RelatedReports({ related, className }: { related: RelatedReport[]; className: string }) {
  if (!related.length) return null
  return <ul className={`related-reports ${className}`} aria-label="关联报道">
    {related.map(({ report, sources }) => <li key={report.uid}>
      <div className="related-report-meta">
        <NewsSource media={report.media} sources={sources.length > 1 ? sources : undefined} />
      </div>
      <NewsLink to={`/news/${report.uid}`}>{report.translated_title || report.title}</NewsLink>
    </li>)}
  </ul>
}
