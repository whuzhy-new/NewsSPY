import { ArrowUpRight } from 'lucide-react'
import { originalReportUrl } from '../reprints'
import type { HomeReport } from '../types'
import './photo-credit.css'

export default function PhotoCredit({ report }: { report: Pick<HomeReport, 'media' | 'url'> }) {
  const source = originalReportUrl(report.url)
  return <figcaption className="photo-credit">{source
    ? <a href={source} target="_blank" rel="noopener noreferrer" aria-label={`配图来源：${report.media}原文`}>
      <span>{report.media}</span><ArrowUpRight size={12} aria-hidden="true" />
    </a> : <span>{report.media}</span>}</figcaption>
}
