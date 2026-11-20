import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import type { Bootstrap, CrawlerState, Event, EventLibrary, EventRecommendation, HomeReport, HomeSnapshot, HomeWire, LibraryEvent, News, ReadingSnapshot } from './types'
import { api, categoryLabels, normalizeQuotes, parseNewsDate } from './lib'
import { useAuth } from './auth'
import { foldReprints, indexReprints } from './reprints'
import { connectEvents, reportGroupIds, type EventConnection } from './event-connections'
import { useMinuteClock } from './components/RelativeTime'
import focus from '../shared/event-focus.json'
import { readingScope } from './reading-scope'

const emptyReprints = foldReprints<News>([])
const emptyConnections = new Map<Event, EventConnection[]>()
export function formatEvent<T extends Event>(event: T): T {
  return {
    ...event,
    incident: normalizeQuotes(event.incident),
    description: normalizeQuotes(event.description),
    ...(event.name === undefined ? {} : { name: normalizeQuotes(event.name) }),
  }
}
const formatEvents = (events: Bootstrap['events']) => Object.fromEntries(
  Object.entries(events).map(([key, category]) => [key, { ...category, events: category.events.map(formatEvent) }]),
) as Bootstrap['events']
const formatLibrary = (library: EventLibrary | null) => library && { ...library, events: library.events.map(formatEvent) }

export function formatHomeReport(report: HomeWire['news'][number]): HomeReport {
  return { translated_title: report.title, body: '', translated_body: '', news_img: '', url: '', ...report }
}

function formatHome(home: HomeWire): HomeSnapshot {
  return {
    ...home,
    eventLibrary: formatLibrary(home.eventLibrary),
    events: home.events && formatEvents(home.events),
    news: home.news.map(formatHomeReport),
  }
}
export function formatReadingReport(item: News): News {
  return {
    ...item, title: normalizeQuotes(item.title), body: normalizeQuotes(item.body ?? item.translated_body),
    translated_title: normalizeQuotes(item.translated_title ?? item.title), translated_body: normalizeQuotes(item.translated_body),
  }
}
function formatReading(next: ReadingSnapshot): ReadingSnapshot {
  return {
    ...next,
    events: formatEvents(next.events),
    eventLibrary: formatLibrary(next.eventLibrary),
    news: next.news.map(formatReadingReport),
    section: next.section && { ...next.section, page: { ...next.section.page, news: next.section.page.news.map(formatReadingReport) } },
  }
}

function inFocusWindow(event: Pick<LibraryEvent, 'progressAt'>, now: number) {
  const progress = parseNewsDate(event.progressAt ?? '').getTime()
  return progress <= now && progress > now - focus.windowHours * 3600000
}

function visibleFocus(library: EventLibrary | null | undefined, now: number) {
  return (library?.events ?? []).filter(event => {
    return event.status !== 'archived' && inFocusWindow(event, now)
  }).sort((a, b) => (a.globalRank ?? Infinity) - (b.globalRank ?? Infinity) ||
    (b.progressAt ?? '').localeCompare(a.progressAt ?? '') || a.eventId.localeCompare(b.eventId))
    .slice(0, focus.limit)
}
const DataContext = createContext({
  data: null as ReadingSnapshot | null, error: '', loading: true, stale: false, refresh: async () => false,
  home: null as HomeSnapshot | null,
  loadHomeSections: async () => false,
  presentation: null as Pick<Bootstrap, 'logos' | 'categories' | 'latest'> | null,
  crawler: null as CrawlerState | null, checkCrawler: async () => {},
  reprints: emptyReprints,
  reprintIndex: indexReprints(emptyReprints.sources),
  groupIds: reportGroupIds(emptyReprints.sources),
  eventConnections: emptyConnections,
  focusEvents: [] as LibraryEvent[],
  navigationEvents: [] as EventRecommendation[],
})
export function DataProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const canManage = session?.user?.role === 'admin'
  const { pathname, search } = useLocation()
  const view = readingScope(pathname, search)
  const [home, setHome] = useState(() => session?.home ? formatHome(session.home) : null)
  const [snapshots, setSnapshots] = useState(() => new Map(session?.reading
    ? [[session.reading.scope, formatReading(session.reading.data)]] : []))
  const snapshot = view ? snapshots.get(view) : undefined
  const canRetain = ['/archive', '/analytics', '/events'].includes(pathname) || Object.hasOwn(categoryLabels, pathname.slice(1))
  const previousSearch = canRetain && !snapshot ? [...snapshots].reverse().find(([scope]) => {
    const path = scope.split('?')[0]
    return path === pathname || (pathname === '/events' && path === '/events/history')
  })?.[1] : undefined
  const data = snapshot ?? previousSearch ?? null
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [loadingViews, setLoadingViews] = useState<Record<string, boolean>>({})
  const [crawler, setCrawler] = useState<CrawlerState | null>(null)
  const [separateNavigation, setSeparateNavigation] = useState<EventRecommendation[] | null>(null)
  const now = useMinuteClock()
  const library = view === 'home' ? home?.eventLibrary : data?.eventLibrary
  const focusEvents = useMemo(() => visibleFocus(library, now), [library, now])
  const navigationLibrary = library ?? data?.eventLibrary ?? home?.eventLibrary
  const homeRecommendations = useMemo(() => home?.recommendations?.filter(event => inFocusWindow(event, now)),
    [home?.recommendations, now])
  const recommendations = view === 'home' && home ? homeRecommendations
    : data?.recommendations ?? snapshots.values().next().value?.recommendations
  const navigationEvents = useMemo(() => recommendations ?? separateNavigation ?? visibleFocus(navigationLibrary, now),
    [navigationLibrary, separateNavigation, recommendations, now])
  const navigationReady = !view || (view === 'home' ? !!home : !!data)
  useEffect(() => {
    if (!navigationReady || recommendations || separateNavigation) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void api<EventRecommendation[]>('/api/event-recommendations', { signal: controller.signal })
        .then(events => { if (!controller.signal.aborted) setSeparateNavigation(events) }).catch(() => {})
    }, 750)
    return () => { clearTimeout(timer); controller.abort() }
  }, [navigationReady, recommendations, separateNavigation])
  const news = data?.news
  const summaries = data?.events
  const skipReprints = Boolean(data?.archive || data?.reprintGroups)
  const reprints = useMemo(() => news && !skipReprints ? foldReprints(news) : emptyReprints, [news, skipReprints])
  const sourceGroups = data?.reprintGroups
  const reprintIndex = useMemo(() => {
    if (!sourceGroups || !news) return indexReprints(reprints.sources)
    const byId = new Map(news.map(report => [report.uid, report]))
    return indexReprints(new Map(sourceGroups.map((ids, index) => [String(index), ids.flatMap(id => byId.get(id) ?? [])])))
  }, [news, sourceGroups, reprints])
  const groupIds = useMemo(() => reportGroupIds(reprints.sources), [reprints])
  const eventConnections = useMemo(() => summaries && !data?.eventLibrary ? connectEvents(summaries, groupIds) : emptyConnections, [summaries, groupIds, data?.eventLibrary])
  const inFlight = useRef<Record<string, Promise<boolean> | undefined>>({})
  const sectionsInFlight = useRef<{ home: HomeSnapshot; request: Promise<boolean> } | null>(null)
  const loadHomeSections = useCallback(async () => {
    if (!home?.partial) return true
    if (sectionsInFlight.current?.home === home) return sectionsInFlight.current.request
    const request = api<HomeWire>('/api/home?home=sections').then(next => {
      const formatted = formatHome(next)
      setHome(previous => previous === home ? formatted : previous)
      return true
    }).catch(() => false).finally(() => {
      if (sectionsInFlight.current?.request === request) sectionsInFlight.current = null
    })
    sectionsInFlight.current = { home, request }
    return request
  }, [home])
  const load = useCallback((target: string, invalidate = false) => {
    const existing = inFlight.current[target]
    if (existing) return existing
    setLoadingViews(previous => ({ ...previous, [target]: true }))
    const request = (async () => {
      try {
        if (target === 'home') {
          const query = new URLSearchParams({ home: 'desk' })
          if (window.__newsspyStartHomeSections && crypto.randomUUID) {
            const version = crypto.randomUUID()
            query.set('version', version)
            window.__newsspyStartHomeSections(version)
          }
          setHome(formatHome(await api<HomeWire>(`/api/home?${query}`)))
          if (invalidate) setSnapshots(new Map())
        } else {
          let next: ReadingSnapshot
          try { next = await api<ReadingSnapshot>(`/api/reading?${new URLSearchParams({ scope: target, archive: 'paged', reading: 'paged', analysis: 'preview', cards: 'compact', nav: 'separate' })}`) }
          catch (error) {
            if (!(error instanceof Error) || error.message !== '接口不存在') throw error
            next = await api<ReadingSnapshot>('/api/bootstrap')
          }
          const formatted = formatReading(next)
          setSnapshots(previous => {
            const cache = invalidate ? new Map<string, ReadingSnapshot>() : new Map(previous)
            cache.delete(target)
            cache.set(target, formatted)
            if (cache.size > 5) cache.delete(cache.keys().next().value!)
            return cache
          })
          if (invalidate) setHome(null)
        }
        setErrors(previous => ({ ...previous, [target]: '' }))
        return true
      }
      catch (error) {
        setErrors(previous => ({ ...previous, [target]: error instanceof Error ? error.message : '刷新失败' }))
        return false
      }
      finally {
        setLoadingViews(previous => ({ ...previous, [target]: false }))
        delete inFlight.current[target]
      }
    })()
    inFlight.current[target] = request
    return request
  }, [])
  const refresh = useCallback(async () => {
    const ok = await load(view ?? 'home', true)
    if (ok) setSeparateNavigation(null)
    return ok
  }, [load, view])
  const checkCrawler = useCallback(async () => {
    const state = await api<CrawlerState>('/api/crawler/status')
    setCrawler(state)
  }, [])
  useEffect(() => {
    if (!view) return
    const missing = view === 'home' ? !home : !snapshot
    if (missing && !errors[view]) void load(view)
  }, [view, home, snapshot, errors, load])
  useEffect(() => { if (canManage) void checkCrawler().catch(() => {}) }, [checkCrawler, canManage])
  useEffect(() => {
    if (!canManage) return
    const timer = setInterval(() => { if (!document.hidden) void checkCrawler().catch(() => {}) }, crawler?.running ? 2000 : 15000)
    return () => clearInterval(timer)
  }, [canManage, crawler?.running, checkCrawler])
  const lastFinished = useRef<string | null>(null)
  const sawCrawlerRun = useRef(false)
  useEffect(() => {
    if (crawler?.running) sawCrawlerRun.current = true
    if (crawler?.finishedAt && crawler.finishedAt !== lastFinished.current) {
      const previous = lastFinished.current
      lastFinished.current = crawler.finishedAt
      if (!previous && !sawCrawlerRun.current) return
      void refresh()
    }
  }, [crawler?.running, crawler?.finishedAt, refresh])
  const presentation = view === 'home' ? home : data ?? home
  const error = view ? errors[view] : ''
  const loading = view === 'home' ? loadingViews.home || !home && !error
    : view ? loadingViews[view] || !snapshot && !error : loadingViews.home || false
  return <DataContext.Provider value={{ data, home, loadHomeSections, presentation, error, loading, stale: Boolean(previousSearch), refresh, crawler, checkCrawler, reprints,
    reprintIndex, groupIds, eventConnections, focusEvents, navigationEvents }}>{children}</DataContext.Provider>
}
export const useData = () => useContext(DataContext)
