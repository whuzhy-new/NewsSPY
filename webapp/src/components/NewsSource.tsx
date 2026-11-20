import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { useData } from '../context'
import { originalReportUrl } from '../reprints'
import type { News } from '../types'

type Source = Pick<News, 'uid' | 'url' | 'media'>

export function MediaLogo({ media }: { media: string }) {
  const { presentation } = useData()
  const [failedUrl, setFailedUrl] = useState('')
  const src = presentation?.logos[media]
  if (!src || src === failedUrl) return <span className="media-name">{media}</span>
  return <img className="media-logo" src={src} alt={media} loading="lazy" onError={() => setFailedUrl(src)} />
}

export function ReportSource({ source, title }: { source: Source; title?: string }) {
  const href = originalReportUrl(source.url)
  if (!href) return <MediaLogo media={source.media} />
  return <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`阅读${source.media}原文${title ? `：${title}` : ''}`}>
    <MediaLogo media={source.media} /><ArrowUpRight size={12} aria-hidden="true" />
  </a>
}

export default function NewsSource({ media, sources }: { media: string; sources?: readonly Source[] }) {
  if (!sources?.length) return <MediaLogo media={media} />
  return <span className="news-card-sources" role="group" aria-label="媒体原文">
    {sources.map(source => <ReportSource key={source.uid} source={source} />)}
  </span>
}
