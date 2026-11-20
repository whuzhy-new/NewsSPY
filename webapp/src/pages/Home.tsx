import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import NewsPhoto from '../components/NewsPhoto'
import { Link } from 'react-router-dom'
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { formatEvent, formatHomeReport, useData } from '../context'
import { api, categoryLabels, parseNewsDate } from '../lib'
import type { Category, Event, HomeReport, HomeSectionFragment, HomeSnapshot, LibraryEvent } from '../types'
import NewsSource from '../components/NewsSource'
import PhotoCredit from '../components/PhotoCredit'
import RelatedReports from '../components/RelatedReports'
import { CategoryIcon } from '../components/Layout'
import RelativeTime from '../components/RelativeTime'
import EventLink from '../components/EventLink'
import NewsLink from '../components/NewsLink'
import FocusTitle from '../components/FocusTitle'
import EventIcon from '../components/EventIcon'
import { EventBrief, HighlightHeading, NewsBrief, type HighlightHeadingProps } from '../components/BriefItems'
import { Empty, ForwardLink, SectionHeading } from '../components/Shared'
import useReportPhoto from '../components/useReportPhoto'
import useFittedRows from '../components/useFittedRows'
import { connectEvents, eventHref, reportGroupIds, type EventConnection } from '../event-connections'
import { originalReportUrl, type RelatedReport } from '../reprints'
import { briefCount, fallbackCount, featureCount, homeEventKeys, pickHomeHighlights } from '../../shared/home-layout.mjs'
import './home.css'

const categories = Object.keys(categoryLabels) as Category[]
const recentEventWindow = 48 * 60 * 60 * 1000
const categoryPageLimit = 5
const categoryLatestLimit = 40
const stackedLatestCount = 2
const mobileLatestCount = 5

function reserveEvent(event: Event, used: Set<string>, connections: ReadonlyMap<Event, EventConnection[]>) {
  const keys = [...homeEventKeys(event), ...(connections.get(event) ?? []).flatMap(({ event }) => homeEventKeys(event))]
  if (keys.some(key => used.has(key))) return false
  keys.forEach(key => used.add(key))
  return true
}

function selectHighlights(data: HomeSnapshot, focusEvents: LibraryEvent[], byId: ReadonlyMap<string, HomeReport>, groupIds: Map<string, string>, connections: ReadonlyMap<Event, EventConnection[]>) {
  const cutoff = Date.now() - recentEventWindow
  const used = new Set<string>()
  if (data.eventLibrary) return pickHomeHighlights(focusEvents).map(event => {
    const reports = event.newsID.flatMap(id => {
      const report = byId.get(id)
      return report ? [report] : []
    })
    const category = categories.find(key => Object.hasOwn(event.ranks, key)) ?? 'global'
    const latest = event.progressAt || ''
    return { category, event, reports, latest }
  })
  const candidates = categories.flatMap(category => (data.events?.[category]?.events ?? []).flatMap((event, rank) => {
    const reports = event.newsID.flatMap(id => {
      const report = byId.get(id)
      return report ? [report] : []
    })
    const latest = reports.reduce((time, report) => report.publish_time > time ? report.publish_time : time, '')
    if (!(parseNewsDate(latest).getTime() >= cutoff)) return []
    return [{ category, event, rank, latest, reports, mediaCount: new Set(reports.map(report => report.media).filter(Boolean)).size }]
  })).sort((a, b) => a.rank - b.rank || b.mediaCount - a.mediaCount || b.latest.localeCompare(a.latest))
  const selected: typeof candidates = []
  const usedReports = new Set<string>()

  for (const candidate of candidates) {
    const reportIds = new Set(candidate.reports.map(report => groupIds.get(report.uid) ?? report.uid))
    if ([...reportIds].some(id => usedReports.has(id)) || !reserveEvent(candidate.event, used, connections)) continue

    selected.push(candidate)
    reportIds.forEach(id => usedReports.add(id))
    if (selected.length === featureCount) break
  }
  return selected
}

function homeRelatedReports(event: Event, byId: ReadonlyMap<string, HomeReport>, groupIds: ReadonlyMap<string, string>,
  sourceIds: HomeSnapshot['sourceIds'], pinnedOnly = false): RelatedReport[] {
  const pinned = (event.incidentNewsIDs ?? []).filter(id => byId.has(id))
  if (pinnedOnly && !pinned.length) return []
  // Older snapshots still carry verified reprint groups for the reading list.
  const groups = event.relatedReportIds ?? (() => {
    const candidates = pinned.length ? pinned : event.newsID.filter(id => byId.has(id))
      .sort((a, b) => byId.get(b)!.publish_time.localeCompare(byId.get(a)!.publish_time))
    const ids = new Set(candidates.map(id => groupIds.get(id) ?? id))
    return [...ids].slice(0, 2).map(id => sourceIds[id] ?? [id])
  })()
  return groups.flatMap(ids => {
    const sources = ids.flatMap(id => {
      const report = byId.get(id)
      return report ? [report] : []
    }).sort((a, b) => a.publish_time.localeCompare(b.publish_time))
    return sources.length ? [{ report: sources[0], sources }] : []
  })
}

function selectHomeNews(data: HomeSnapshot, focusEvents: LibraryEvent[], cards: HomeReport[],
  groupIds: Map<string, string>, connections: ReadonlyMap<Event, EventConnection[]>) {
  const byId = new Map(data.news.map(report => [report.uid, report]))
  const highlights = selectHighlights(data, focusEvents, byId, groupIds, connections)
  const lead = highlights[0]
  const related = lead ? homeRelatedReports(lead.event, byId, groupIds, data.sourceIds, true) : []
  const fallback = highlights.length ? [] : cards.slice(0, fallbackCount)
  const used = new Set(related.flatMap(({ sources }) => sources.map(report => groupIds.get(report.uid) ?? report.uid)))
  for (const report of fallback) used.add(report.uid)
  const latest = cards.filter(report => !used.has(report.uid)).slice(0, briefCount)
  const progress = highlights.length
    ? highlights.slice(1).map(item => ({
      id: item.event.eventId ?? item.event.incident,
      name: item.event.name, icon: item.event.lucide, title: item.event.incident,
      href: eventHref(item), date: item.latest, reports: item.reports,
    }))
    : fallback.slice(1).map(report => ({
      id: report.uid, title: report.translated_title || report.title,
      href: `/news/${report.uid}`, date: report.publish_time, reports: [report],
    }))
  return { highlights, fallback, latest, progress, related, byId }
}

function selectCategoryPreviews(data: HomeSnapshot, focusEvents: LibraryEvent[], { cards, sources }: { cards: HomeReport[]; sources: Map<string, HomeReport[]> },
  groupIds: Map<string, string>, connections: ReadonlyMap<Event, EventConnection[]>,
  reading: ReturnType<typeof selectHomeNews>, progressCount: number, latestCount: number) {
  const reportGroup = (id: string) => groupIds.get(id) ?? id
  const resolveReports = (ids: string[]) => ids.flatMap(id => {
    const report = reading.byId.get(id)
    return report ? [report] : []
  })
  const used = new Set([...reading.fallback.slice(0, progressCount + 1), ...reading.latest.slice(0, latestCount),
    ...reading.related.flatMap(({ sources }) => sources)]
    .map(report => reportGroup(report.uid)))
  const displayed = new Set<string>()
  for (const { event } of reading.highlights.slice(0, progressCount + 1)) reserveEvent(event, displayed, connections)
  const sections = categories.map(category => ({
    category,
    ranked: data.eventLibrary
      ? focusEvents.filter(event => Object.hasOwn(event.ranks, category)).sort((a, b) => a.ranks[category]! - b.ranks[category]!)
      : data.events?.[category]?.events ?? [],
    selected: [] as Event[],
    next: 0,
  }))
  // Fill one position per section at a time so later sections can use shared events too.
  for (let page = 0; page < categoryPageLimit; page++) {
    for (const section of sections) {
      while (section.next < section.ranked.length) {
        const event = section.ranked[section.next++]
        if (!reserveEvent(event, displayed, connections)) continue
        section.selected.push(event)
        break
      }
    }
  }
  return sections.map(({ category, selected }) => {
    const events = selected.map(event => {
      const reports = resolveReports(event.newsID).sort((a, b) => b.publish_time.localeCompare(a.publish_time))
      const related = homeRelatedReports(event, reading.byId, groupIds, data.sourceIds)
      return { event, related, reports }
    })
    const relatedGroups = new Set(events.flatMap(({ related }) => related.flatMap(({ sources }) => sources.map(report => reportGroup(report.uid)))))
    const latest = cards.filter(report => !used.has(report.uid) && !relatedGroups.has(report.uid) &&
      (sources.get(report.uid) ?? [report]).some(source => source.categories.includes(category))).slice(0, categoryLatestLimit)
    return { category, events, latest }
  }).filter(({ events, latest }) => events.length || latest.length)
}

function CategoryReportMeta({ report, sources }: { report: HomeReport; sources?: HomeReport[] }) {
  return <div className="home-category-meta">
    <NewsSource media={report.media} sources={sources} />
    <RelativeTime value={report.publish_time} />
  </div>
}

function HomeSectionSlot({ category, version, refresh }: {
  category: Category; version: string; refresh: () => Promise<boolean>
}) {
  const [fragment, setFragment] = useState<HomeSectionFragment>()
  const [error, setError] = useState(0)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const startup = window.__newsspyHomeStartup
    const prepared = attempt === 0 && startup?.version === version ? startup.sections[category] : undefined
    const query = new URLSearchParams({ version })
    const request = prepared ?? api<HomeSectionFragment>(`/api/home/sections/${category}?${query}`, { signal: controller.signal })
      .then(data => ({ data })).catch(err => ({ status: err.status || 500 }))
    void request.then(result => {
      if (controller.signal.aborted) return
      if ('data' in result) setFragment(result.data)
      else setError(result.status)
    })
    return () => controller.abort()
  }, [version, category, attempt])

  if (!fragment) return <div className={`home-section-placeholder${error ? ' is-error' : ''}`} aria-busy={!error}>
    {error ? <div role="alert"><p>{categoryLabels[category]}暂时无法读取。</p><button type="button" className="text-button" onClick={() => {
      if (error === 409) void refresh()
      else { setError(0); setAttempt(value => value + 1) }
    }}>重新读取{categoryLabels[category]}</button></div> : null}
  </div>

  if (!fragment.events.length && !fragment.cardIds.length) return null
  const byId = new Map(fragment.news.map(report => [report.uid, formatHomeReport(report)]))
  const resolve = (ids: string[]) => ids.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
  const sources = new Map(Object.entries(fragment.sourceIds).map(([id, ids]) => [id, resolve(ids)]))
  const groups = reportGroupIds(sources)
  const events = fragment.events.map(formatEvent).map(event => ({ event,
    reports: resolve(event.newsID).sort((a, b) => b.publish_time.localeCompare(a.publish_time)),
    related: homeRelatedReports(event, byId, groups, fragment.sourceIds),
  }))
  return <CategoryPreview category={category} events={events} latest={resolve(fragment.cardIds)}
    sources={sources} focusHref={`/events?category=${category}`} />
}

function CategoryColumnHeader({ title, label, href, page, total, onMove }: {
  title: ReactNode; label: string; href: string; page: number; total: number; onMove: (direction: number) => void
}) {
  return <div className="home-category-column-heading">
    <span className="home-category-column-label">{title}</span>
    {total > 1 && <div className="home-category-pagination">
      <button type="button" aria-label={`${label}上一页`} onClick={() => onMove(-1)}><ChevronLeft size={14} aria-hidden="true" /></button>
      <span aria-live="polite">{page + 1} / {total}</span>
      <button type="button" aria-label={`${label}下一页`} onClick={() => onMove(1)}><ChevronRight size={14} aria-hidden="true" /></button>
    </div>}
    <ForwardLink className="home-category-view-all" to={href} aria-label={`查看全部${label}`} iconSize={12}>查看全部</ForwardLink>
  </div>
}

function CategoryPreview({ category, events, latest, sources, focusHref }: ReturnType<typeof selectCategoryPreviews>[number] & {
  sources: Map<string, HomeReport[]>
  focusHref: string
}) {
  const [position, setPosition] = useState(0)
  const index = Math.min(position, events.length - 1)
  const selected = events[index]
  const hasPhotos = events.some(({ reports, related }) => [...reports, ...related.flatMap(({ sources }) => sources)]
    .some(report => originalReportUrl(report.news_img)))
  const heading = `home-${category}-title`
  const label = categoryLabels[category]
  const focusRef = useRef<HTMLDivElement>(null)
  const latestRef = useRef<HTMLUListElement>(null)
  const [latestPosition, setLatestPosition] = useState(0)
  const [latestPages, setLatestPages] = useState<number[]>([])
  const [latestMotion, setLatestMotion] = useState<'forward' | 'backward'>()
  const latestPage = Math.max(0, Math.min(latestPosition, latestPages.length - 1))
  const latestStart = latestPages[latestPage - 1] ?? 0
  const latestEnd = latestPages[latestPage] ?? stackedLatestCount

  useLayoutEffect(() => {
    const focus = focusRef.current
    const list = latestRef.current
    if (!list) return
    const rows = Array.from(list.children)
    const mobile = window.matchMedia('(max-width: 700px)')
    let observer: ResizeObserver | undefined

    const updatePages = (pages: number[]) => {
      setLatestPages(previous => previous.length === pages.length && previous.every((end, index) => end === pages[index]) ? previous : pages)
      setLatestPosition(previous => Math.max(0, Math.min(previous, pages.length - 1)))
    }

    const fit = () => {
      const style = getComputedStyle(list)
      const fitted = focus && style.getPropertyValue('--fit-to-focus').trim() === '1'
      const gap = parseFloat(style.rowGap) || 0
      const available = fitted ? focus.getBoundingClientRect().height : Infinity
      const pages: number[] = []
      let height = 0
      let start = 0
      for (const [index, row] of rows.entries()) {
        const rowHeight = row.getBoundingClientRect().height
        if (index > start && (height + gap + rowHeight > available + 0.5 || (!fitted && index - start === stackedLatestCount))) {
          pages.push(index)
          if (pages.length === categoryPageLimit) break
          start = index
          height = 0
        }
        height += rowHeight + (index > start ? gap : 0)
      }
      if (pages.length < categoryPageLimit) pages.push(rows.length)
      updatePages(pages)
    }

    const layout = () => {
      observer?.disconnect()
      observer = undefined
      if (mobile.matches) {
        const pageCount = Math.min(categoryPageLimit, Math.ceil(rows.length / mobileLatestCount))
        updatePages(Array.from({ length: pageCount }, (_, index) => Math.min(rows.length, (index + 1) * mobileLatestCount)))
        return
      }
      fit()
      observer = new ResizeObserver(fit)
      if (focus) observer.observe(focus)
      observer.observe(list)
      rows.forEach(row => observer?.observe(row))
    }
    layout()
    mobile.addEventListener('change', layout)
    return () => {
      mobile.removeEventListener('change', layout)
      observer?.disconnect()
    }
  }, [events, latest])

  return <section className="home-category" aria-labelledby={heading}>
    <header className="home-category-heading">
      <h2 id={heading}><Link to={`/${category}`}>
        <span className={`category-symbol ${category}`} aria-hidden="true"><CategoryIcon category={category} size={16} /></span>
        <span>{label}</span><ArrowRight size={15} aria-hidden="true" />
      </Link></h2>
      {selected && hasPhotos && <div className="home-category-photo-slot">
        <CategoryEventPhoto key={eventHref({ category, event: selected.event })}
          href={eventHref({ category, event: selected.event })} title={selected.event.incident}
          reports={selected.reports} related={selected.related.flatMap(({ sources }) => sources)} />
      </div>}
    </header>
    {selected && <div className="home-category-focus" role="group" aria-label={`${label}焦点`}>
      <CategoryColumnHeader title={<><EventIcon name={selected.event.lucide} /><span>{selected.event.name?.trim() || selected.event.incident}</span></>}
        label={`${label}焦点`} href={focusHref} page={index} total={events.length}
        onMove={direction => setPosition((index + direction + events.length) % events.length)} />
      <div className="home-category-slide" ref={focusRef} aria-live="polite">
        {events.map(({ event, related }, page) => {
          const href = eventHref({ category, event })
          return <article key={href} inert={page !== index}>
            <h3><EventLink to={href}><FocusTitle title={event.incident} /></EventLink></h3>
            {event.description && <p>{event.description}</p>}
            <RelatedReports className="home-related" related={related} />
          </article>
        })}
      </div>
    </div>}
    {latest.length > 0 && <div className="home-category-latest">
      <CategoryColumnHeader title="即时" label={`${label}即时`} href={`/${category}`} page={latestPage} total={latestPages.length}
        onMove={direction => {
          setLatestMotion(direction > 0 ? 'forward' : 'backward')
          setLatestPosition((latestPage + direction + latestPages.length) % latestPages.length)
        }} />
      <ul className="home-category-reports" ref={latestRef} aria-label={`${label}即时`} data-motion={latestMotion}>
        {latest.map((report, index) => <li key={report.uid} inert={index < latestStart || index >= latestEnd}>
          <h3><NewsLink to={`/news/${report.uid}`}>{report.translated_title || report.title}</NewsLink></h3>
          <CategoryReportMeta report={report} sources={sources.get(report.uid)} />
        </li>)}
      </ul>
    </div>}
  </section>
}

function useReportImage(reports: HomeReport[], preferred: HomeReport[] = []) {
  const newestFirst = [...reports].sort((a, b) => b.publish_time.localeCompare(a.publish_time))
  return useReportPhoto([...preferred, ...newestFirst])
}

function CategoryEventPhoto({ href, title, reports, related }: { href: string; title: string; reports: HomeReport[]; related: HomeReport[] }) {
  const photo = useReportImage(reports, related)
  if (!photo) return null
  return <EventLink to={href} className="home-category-photo" aria-label={title}>
    <NewsPhoto src={photo.image} loading="lazy" decoding="async" onError={photo.onError} />
  </EventLink>
}

function HighlightImage({ reports, href, title }: { reports: HomeReport[]; href: string; title: string }) {
  const photo = useReportImage(reports)
  if (!photo) return null
  const { image, report, onError } = photo
  return <figure className="home-feature-photo credited-photo">
    <EventLink to={href} aria-label={title}><NewsPhoto key={image} src={image} alt="" fetchPriority="high" decoding="async" onError={onError} /></EventLink>
    <PhotoCredit report={report} />
  </figure>
}

function Feature({ name, icon, title, summary, href, date, reports, related = [] }: HighlightHeadingProps & {
  summary?: string; date?: string; reports: HomeReport[]; related?: RelatedReport[]
}) {
  return <article className="home-feature">
    <HighlightHeading name={name} icon={icon} title={title} href={href} />
    {date && <RelativeTime value={date} />}
    {summary && <p>{summary}</p>}
    <HighlightImage key={href} reports={reports} href={href} title={title} />
    <RelatedReports className="home-related" related={related} />
  </article>
}

export default function Home() {
  const { home: data, focusEvents, loadHomeSections, refresh } = useData()
  const [failedSections, setFailedSections] = useState<HomeSnapshot | null>(null)
  const sectionsError = failedSections === data
  const deskExpired = !!data?.sectionVersion && focusEvents.length < (data.eventLibrary?.events.length ?? 0)
  useEffect(() => {
    if (!deskExpired) return
    void refresh()
    const timer = window.setInterval(() => void refresh(), 16000)
    return () => clearInterval(timer)
  }, [deskExpired, refresh])
  useEffect(() => {
    if (!data?.partial || data.sectionVersion || sectionsError) return
    const frame = requestAnimationFrame(() => {
      void loadHomeSections().then(ok => { if (!ok) setFailedSections(data) })
    })
    return () => cancelAnimationFrame(frame)
  }, [data, loadHomeSections, sectionsError])
  const { reprints, groupIds, eventConnections } = useMemo(() => {
    const byId = new Map(data?.news.map(report => [report.uid, report]))
    const cards = (data?.cardIds ?? []).map(id => byId.get(id)!)
    const sources = new Map(Object.entries(data?.sourceIds ?? {}).map(([id, ids]) => [id, ids.map(uid => byId.get(uid)!)]))
    const groupIds = reportGroupIds(sources)
    const eventConnections = data?.events ? connectEvents(data.events, groupIds) : new Map<Event, EventConnection[]>()
    return { reprints: { cards, sources }, groupIds, eventConnections }
  }, [data])
  const reading = useMemo(() => data && selectHomeNews(data, focusEvents, reprints.cards, groupIds, eventConnections), [data, focusEvents, reprints, groupIds, eventConnections])
  const progressRows = useFittedRows<HTMLUListElement>(reading?.progress, 5, true)
  const briefRows = useFittedRows<HTMLOListElement>(reading?.latest, 8, true)
  const categoryPreviews = useMemo(() => data && !data.partial && reading ? selectCategoryPreviews(data, focusEvents, reprints, groupIds, eventConnections, reading, progressRows.count, briefRows.count) : [],
    [data, focusEvents, reprints, groupIds, eventConnections, reading, progressRows.count, briefRows.count])
  if (!reading || !data) return null
  const { highlights, fallback, latest, progress, related } = reading
  const { sources } = reprints
  if (!highlights.length && !fallback.length) return <Empty title="暂无新闻" description="" />
  const lead = highlights[0]
  const leadReport = fallback[0]

  return <div className="home-page page-enter">
    <div className={`home-desk ${progress.length ? '' : 'home-desk--no-progress'}`}>
      <section className="home-focus" aria-labelledby="home-focus-title">
        <SectionHeading variant="home" id="home-focus-title" title={<>头条 <span lang="en">/ Headlines</span></>} />
        {lead ? <Feature name={lead.event.name} icon={lead.event.lucide} title={lead.event.incident} summary={lead.event.description} date={lead.latest}
          href={eventHref(lead)} reports={lead.reports} related={related} /> :
          <Feature title={leadReport.translated_title || leadReport.title} summary={leadReport.translated_body || leadReport.body}
            date={leadReport.publish_time} href={`/news/${leadReport.uid}`} reports={sources.get(leadReport.uid) ?? [leadReport]} />}
      </section>

      {progress.length > 0 && <section className="home-progress" aria-labelledby="home-progress-title">
        <SectionHeading variant="home" id="home-progress-title" title={highlights.length ? <>焦点 <span lang="en">/ Focus</span></> : <>更多新闻 <span lang="en">/ News</span></>}>
          {lead && data.eventLibrary && <ForwardLink to="/events">新闻焦点</ForwardLink>}
        </SectionHeading>
        <ul ref={progressRows.listRef} className="brief-list home-fitted-list">
          {progress.map(({ id, ...item }, index) => <EventBrief key={id} {...item}
            showImage={index === 0} hidden={index >= progressRows.count} />)}
        </ul>
      </section>}

      <section className="home-latest" aria-labelledby="home-latest-title">
        <SectionHeading variant="home" id="home-latest-title" title={<>即时 <span lang="en">/ Latest</span></>}>
          <ForwardLink to="/archive" iconSize={15}>全部新闻</ForwardLink>
        </SectionHeading>
        {latest.length > 0 ? <ol ref={briefRows.listRef} className="brief-list home-briefs home-fitted-list">{latest.map((report, index) =>
          <NewsBrief key={report.uid} report={report} sources={sources.get(report.uid)} newestDay={data.latest.slice(0, 10)}
            hidden={index >= briefRows.count} />)}</ol>
          : <p className="home-no-news">暂无更多新闻</p>}
      </section>
    </div>

    {data.partial && !data.sectionVersion && <div className="home-sections">
      {sectionsError && <div role="alert"><p>栏目暂时无法读取。</p><button type="button" className="text-button" onClick={() => setFailedSections(null)}>重新读取栏目</button></div>}
    </div>}
    {data.sectionVersion && !deskExpired && <div className="home-sections">
      {categories.map(category => <HomeSectionSlot key={`${data.sectionVersion}:${category}`}
        category={category} version={data.sectionVersion!} refresh={refresh} />)}
    </div>}
    {categoryPreviews.length > 0 && <div className="home-sections">
      {categoryPreviews.map(preview => <CategoryPreview key={preview.category} {...preview} sources={sources}
        focusHref={data.eventLibrary ? `/events?category=${preview.category}` : `/${preview.category}?tab=ai`} />)}
    </div>}
  </div>
}
