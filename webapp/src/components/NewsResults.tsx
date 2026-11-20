import { useLayoutEffect, useRef } from 'react'
import type { News, NewsView } from '../types'
import NewsCard from './NewsCard'
import { useContentMotion } from './Motion'
import ListContinuation, { useListContinuation, type RemoteContinuation } from './ListContinuation'

export default function NewsResults({ news, view, batchSize = 18, showSummary, showImage, showCategory = true, sources, remote }: { news: News[]; view: NewsView; batchSize?: number; showSummary: boolean; showImage: boolean; showCategory?: boolean; sources?: ReadonlyMap<string, readonly News[]>; remote?: RemoteContinuation }) {
  const list = useRef<HTMLDivElement>(null)
  const { end, hasMore, sentinel, loadMore } = useListContinuation(news.length, batchSize, 480, 0, remote)
  useContentMotion(list, `${view}:${showImage}`)
  const visible = news.slice(0, end)

  // Grid spans keep existing masonry cards in place when more stories append.
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const links = Array.from(element.querySelectorAll<HTMLElement>('.news-card-link'))
    function measure(link: HTMLElement) {
      const card = link.parentElement!
      if (view === 'masonry') card.style.gridRowEnd = `span ${Math.ceil((link.getBoundingClientRect().height + 22) / 2)}`
      else card.style.removeProperty('grid-row-end')
    }
    links.forEach(measure)
    if (view !== 'masonry') return
    const observer = new ResizeObserver(entries => entries.forEach(entry => measure(entry.target as HTMLElement)))
    links.forEach(link => observer.observe(link))
    return () => observer.disconnect()
  }, [view, end, news, showImage, showSummary])

  return <>
    <div ref={list} className={`feed-news ${view === 'masonry' ? 'news-masonry' : view === 'grid' ? 'news-grid' : 'news-list'}`}>
      {visible.map(item => <NewsCard key={item.uid} news={item} sources={sources?.get(item.uid)} variant={view} showSummary={showSummary} showImage={showImage} showCategory={showCategory} />)}
    </div>
    <ListContinuation hasMore={hasMore} sentinel={sentinel} total={remote?.total ?? news.length} onLoad={loadMore} remote={remote} />
  </>
}
