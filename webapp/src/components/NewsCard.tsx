import { useState } from 'react'
import NewsPhoto from './NewsPhoto'
import { ArrowUpRight, Globe2, ImageOff } from 'lucide-react'
import NewsLink from './NewsLink'
import { categoryLabels } from '../lib'
import RelativeTime from './RelativeTime'
import type { EventReportRow, News, NewsView } from '../types'
import { Collapse, usePresence } from './Motion'
import NewsSource from './NewsSource'
type CardNews = EventReportRow & Partial<Pick<News, 'news_img' | 'translated_title' | 'translated_body' | 'categories' | 'classification_status'>>
export default function NewsCard({ news, variant = 'grid', showSummary = true, showImage = true, showCategory = true, rank, sources }: { news: CardNews; variant?: NewsView | 'hero' | 'compact'; showSummary?: boolean; showImage?: boolean; showCategory?: boolean; rank?: number; sources?: readonly Pick<News, 'uid' | 'url' | 'media'>[] }) {
  const [imageBroken, setImageBroken] = useState(false)
  const visibleImage = showImage && variant !== 'compact' && (variant === 'hero' || variant === 'grid' || Boolean(news.news_img && !imageBroken))
  const imagePresent = usePresence(visibleImage)
  const grouped = Boolean(sources?.length)
  const title = news.translated_title || news.title
  const detail = `/news/${news.uid}`
  const content = <>
      {imagePresent && <div className={`news-image ${imageBroken || !news.news_img ? 'image-fallback' : ''}`} data-state={visibleImage ? 'open' : 'closed'} aria-hidden={!visibleImage}>
        {!imageBroken && news.news_img ? <NewsPhoto src={news.news_img} alt="" onError={() => setImageBroken(true)} loading={variant === 'hero' ? 'eager' : 'lazy'} /> : <><Globe2 strokeWidth={0.6} /><span>{news.media}</span></>}
        {showCategory && Boolean(news.categories?.length) && <span className="image-category">{news.categories?.map(category => categoryLabels[category]).join(' · ')}</span>}
        {variant === 'hero' && <span className="hero-open"><ArrowUpRight size={20} /></span>}
      </div>}
      <div className="news-card-content">
        <div className="news-card-byline">{rank !== undefined && <span className="news-rank">{String(rank + 1).padStart(2, '0')}</span>}<NewsSource media={news.media} sources={sources} /><span className="byline-dot" /><RelativeTime value={news.publish_time} /></div>
        {showCategory && variant === 'list' && <div className="news-card-categories">{news.categories?.map(category => <span key={category}>{categoryLabels[category]}</span>)}{news.classification_status === 'pending' && <span>待分类</span>}</div>}
        <h3>{title}</h3>
        {news.translated_body && <Collapse open={showSummary}><p className="news-summary">{news.translated_body}</p></Collapse>}
      </div>
    </>
  return <article className={`news-card news-card--${variant} ${!visibleImage ? 'no-image' : ''} ${grouped ? 'news-card--grouped' : ''}`}>
    {grouped ? <><NewsLink className="news-card-hit-area" to={detail} aria-label={`阅读：${title}`} /><div className="news-card-link">{content}</div></> : <NewsLink className="news-card-link" to={detail} aria-label={`阅读：${title}`}>{content}</NewsLink>}
  </article>
}
export function ImagePlaceholder() { return <span className="placeholder-icon"><ImageOff size={20} /></span> }
