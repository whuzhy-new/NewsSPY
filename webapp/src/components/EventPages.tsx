import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatEvent, formatReadingReport } from '../context'
import { api } from '../lib'
import { indexReprints } from '../reprints'
import type { Category, EventPage, EventPageInfo } from '../types'
import EventList from './EventList'

const loadedPages = new WeakMap<EventPageInfo, EventPage>()
const changed = '事件列表已更新，请刷新结果后继续。'

export default function EventPages({ initial, identity, category, history, filters, refresh }: {
  initial: EventPage; identity: EventPageInfo; category?: Category; history: boolean; filters: string; refresh: () => Promise<boolean>
}) {
  const [page, setPage] = useState(() => loadedPages.get(identity) ?? initial)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])

  const advance = useCallback(() => {
    if (request.current || page.nextOffset === null) return
    if (error === changed) {
      void refresh()
      return
    }
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ history: history ? '1' : '0', offset: String(page.nextOffset), version: page.version })
    if (category) params.set('category', category)
    if (filters) params.set('filters', filters)
    if (page.projected) params.set('cards', 'preview')
    api<EventPage>(`/api/reading/events?${params}`, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return
      const news = new Map(page.news.map(report => [report.uid, report]))
      for (const report of result.news) if (!news.has(report.uid)) news.set(report.uid, formatReadingReport(report))
      const next = { ...result, events: [...page.events, ...result.events.map(formatEvent)], news: [...news.values()],
        reprintGroups: [...page.reprintGroups, ...result.reprintGroups] }
      loadedPages.set(identity, next)
      setPage(next)
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message)
    }).finally(() => {
      if (request.current === controller) { request.current = null; setLoading(false) }
    })
  }, [category, error, filters, history, identity, page, refresh])

  const sourceIndex = useMemo(() => {
    const byId = new Map(page.news.map(report => [report.uid, report]))
    return indexReprints(new Map(page.reprintGroups.map((ids, index) => [String(index), ids.flatMap(id => byId.get(id) ?? [])])))
  }, [page])

  return <EventList events={page.events} news={page.news} sourceIndex={sourceIndex}
    emptyTitle={history ? filters ? '没有匹配的历史事件' : '暂无历史事件' : '暂无焦点事件'}
    remote={{ total: page.total, loading, error, load: advance }} />
}
