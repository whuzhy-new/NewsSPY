import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatReadingReport } from '../context'
import { api } from '../lib'
import type { ArchivePage, ArchivePageInfo, NewsView } from '../types'
import NewsResults from './NewsResults'

const history = new WeakMap<ArchivePageInfo, Map<boolean, ArchivePage>>()
const updatedMessage = '新闻库已更新，请刷新结果后继续。'

export default function ArchivePages({ first, identity, filters, folded, view, summary, images, refresh, endpoint = '/api/archive/page', showCategory = true }: {
  first: ArchivePage; identity: ArchivePageInfo; filters: string; folded: boolean; view: NewsView
  summary: boolean; images: boolean; refresh: () => Promise<boolean>
  endpoint?: string; showCategory?: boolean
}) {
  const [page, setPage] = useState(() => history.get(identity)?.get(folded) ??
    (folded ? first : { ...first, news: [], sourceIds: {}, cardIds: [], total: first.originalTotal, nextOffset: 0 }))
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])

  const advance = useCallback(() => {
    if (request.current || page.nextOffset === null) return
    if (error === updatedMessage) {
      void refresh()
      return
    }
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ filters, fold: folded ? '1' : '0',
      offset: String(page.nextOffset), version: page.version })
    api<ArchivePage>(`${endpoint}?${params}`, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return
      const next = { ...result,
        news: [...page.news, ...result.news.map(formatReadingReport)],
        cardIds: [...page.cardIds, ...result.cardIds],
        sourceIds: { ...page.sourceIds, ...result.sourceIds },
      }
      let modes = history.get(identity)
      if (!modes) { modes = new Map(); history.set(identity, modes) }
      modes.set(folded, next)
      setPage(next)
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message)
    }).finally(() => {
      if (request.current === controller) { request.current = null; setLoading(false) }
    })
  }, [page, filters, folded, identity, error, refresh, endpoint])

  const reading = useMemo(() => {
    const byId = new Map(page.news.map(news => [news.uid, news]))
    const resolve = (ids: string[]) => ids.flatMap(id => byId.get(id) ?? [])
    return { cards: resolve(page.cardIds), sources: new Map(
      Object.entries(page.sourceIds).map(([id, sources]) => [id, resolve(sources)]),
    ) }
  }, [page])
  return <NewsResults news={reading.cards} sources={reading.sources} view={view} showSummary={summary} showImage={images} showCategory={showCategory}
    remote={{ total: page.total, loading, error, load: advance }} />
}
