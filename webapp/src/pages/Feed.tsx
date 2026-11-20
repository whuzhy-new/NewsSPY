import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowLeft } from 'lucide-react'
import { useData } from '../context'
import { api, blankFilters, filterNews, hasFilters, normalizeQuotes } from '../lib'
import type { Category, Filters, SectionTopics } from '../types'
import { useReadingSettings } from '../use-reading-settings'
import { searchFiltersFromURL, searchFiltersToURL } from '../search'
import NewsResults from '../components/NewsResults'
import ArchivePages from '../components/ArchivePages'
import { AppliedSearchFilters, SearchControls } from '../components/NewsSearch'
import DisplayOptions from '../components/DisplayOptions'
import { Empty, ErrorMessage, ForwardLink, Loading, SectionHeading } from '../components/Shared'
import EventList from '../components/EventList'
import SectionSpotlight from '../components/SectionSpotlight'
import SectionBriefs from '../components/SectionBriefs'
import Tabs, { TabPanel } from '../components/Tabs'
import { useContentMotion } from '../components/Motion'
import { foldReprints } from '../reprints'
import './section-feed.css'

const pilots = new Set<Category>(['taiwan', 'ai'])

export default function Feed({ category }: { category: Category }) {
  const { data, eventConnections, focusEvents, refresh, loading, error, stale } = useData()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab')
  const fullLatest = tab === 'latest'
  const page = useRef<HTMLDivElement>(null)
  useContentMotion(page, tab ?? 'section')
  const { view, setView, summary, setSummary, images, setImages } = useReadingSettings(true)
  const pilot = pilots.has(category)
  const sectionId = pilot && !fullLatest ? params.get('topic') ?? '' : ''
  const [topicResponse, setTopicResponse] = useState<{ requested: string; sections: SectionTopics | null; error: boolean }>()
  const [retryTopics, setRetryTopics] = useState(0)
  const filters = useMemo(() => searchFiltersFromURL(params, false), [params])
  const news = useMemo(() => data?.news.filter(item => item.categories.includes(category)) || [], [data?.news, category])
  const remotePage = data?.section?.page
  useEffect(() => {
    if (!pilot || !data || data.section || tab === 'ai' || fullLatest || loading) return
    const controller = new AbortController()
    api<SectionTopics>(`/api/section-topics/${category}?topic=${encodeURIComponent(sectionId)}`, { signal: controller.signal })
      .then(sections => { if (!controller.signal.aborted) setTopicResponse({ requested: sectionId, sections, error: false }) })
      .catch(() => {
        if (!controller.signal.aborted) setTopicResponse(previous => ({ requested: sectionId, sections: previous?.sections ?? null, error: true }))
      })
    return () => controller.abort()
  }, [category, data, pilot, sectionId, tab, fullLatest, retryTopics, loading])
  const sections = data?.section ? data.section.topics : topicResponse?.sections
  const topicError = !remotePage && topicResponse?.requested === sectionId && topicResponse.error
  const section = sections?.topics.find(item => item.id === sectionId) ??
    (sections?.selected?.id === sectionId ? sections.selected : null)
  const filtered = useMemo(() => {
    if (remotePage) return []
    const ids = new Set(section?.newsIds)
    return filterNews(news, filters).filter(item => !sectionId || ids.has(item.uid))
  }, [news, filters, section, sectionId, remotePage])
  const reading = useMemo(() => {
    if (!remotePage) return foldReprints(filtered)
    const byId = new Map(remotePage.news.map(report => [report.uid, report]))
    const reports = (ids: string[]) => ids.flatMap(id => byId.get(id) ?? [])
    return { cards: reports(remotePage.cardIds), sources: new Map(
      Object.entries(remotePage.sourceIds).map(([id, ids]) => [id, reports(ids)]),
    ) }
  }, [filtered, remotePage])
  const events = data?.events[category]
  const eventTitle = params.get('event')
  const visibleEvents = data?.eventLibrary
    ? focusEvents.filter(event => Object.hasOwn(event.ranks, category)).sort((a, b) => a.ranks[category]! - b.ranks[category]!)
    : events?.events ?? []
  const eventIndex = eventTitle ? visibleEvents.findIndex(event => event.incident === normalizeQuotes(eventTitle)) : -1
  useEffect(() => {
    if (loading || error || tab !== 'ai' || eventIndex < 0) return
    const frame = requestAnimationFrame(() => {
      const heading = document.getElementById(`summary-event-${eventIndex}`)
      heading?.focus({ preventScroll: true })
      heading?.scrollIntoView({ block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [tab, eventIndex, eventTitle, loading, error])
  function viewHref(next: 'section' | 'latest' | 'ai') {
    const updated = next === 'section' ? searchFiltersToURL(params, blankFilters) : new URLSearchParams(params)
    updated.delete('event')
    if (next === 'section') updated.delete('tab')
    else updated.set('tab', next)
    if (next === 'latest') updated.delete('topic')
    const query = updated.toString()
    return { search: query ? `?${query}` : '' }
  }
  function setFilters(value: Filters) {
    const next = searchFiltersToURL(params, value)
    if (hasFilters(value) && !sectionId) next.set('tab', 'latest')
    if (next.toString() !== params.toString()) setParams(next)
  }
  function chooseSection(id: string) {
    if (id === sectionId) return
    setParams(current => {
      const updated = new URLSearchParams(current)
      if (id) updated.set('topic', id)
      else updated.delete('topic')
      return updated
    })
  }
  if (!data || !events) return null
  const pending = stale && error ? <><ErrorMessage>{error}</ErrorMessage><button type="button" className="btn" onClick={() => void refresh()}>重试</button></> :
    stale && loading ? <Loading label="正在读取栏目" /> : null
  const showSpotlight = !pending && !fullLatest && !sectionId && !hasFilters(filters) && visibleEvents.length > 0
  const topicPending = Boolean(!remotePage && sectionId && !section && !topicError && topicResponse?.requested !== sectionId)

  if (tab === 'ai') return <div ref={page} className="section-feed page-enter">
    <section className="ai-section" aria-labelledby="section-events-heading">
      <SectionHeading variant="feed" id="section-events-heading" title="栏目焦点" titleGroupClassName="section-stream-heading"
        beforeTitle={<Link to={viewHref('section')} className="section-feed-link"><ArrowLeft size={15} aria-hidden="true" />返回栏目</Link>}>
        <ForwardLink to={`/events?category=${category}`} className="section-feed-link" iconSize={15}>新闻焦点</ForwardLink>
      </SectionHeading>
      {pending ?? <EventList key={`${category}:${events.generatedAt}`} events={visibleEvents} news={data.news} connections={eventConnections} focusIndex={eventIndex} />}
    </section>
  </div>

  const topics = [{ id: '', label: '焦点' }, ...(sections?.topics ?? [])]
  if (!topics.some(item => item.id === sectionId)) topics.push({ id: sectionId, label: section?.label ?? '话题已失效' })
  const hasTabs = pilot && !fullLatest
  const focusLinks = <nav className="section-focus-nav" aria-label="栏目阅读入口">
    <a href="#section-latest" className="section-feed-link">即时<ArrowDown size={14} aria-hidden="true" /></a>
    <ForwardLink to={viewHref('ai')} className="section-feed-link" iconSize={15}>全部焦点</ForwardLink>
  </nav>
  const streamTools = <div className="toolbar-actions">
    {!pilot && !showSpotlight && !fullLatest && <ForwardLink to={viewHref('ai')} className="section-feed-link" iconSize={15}>栏目焦点</ForwardLink>}
    <DisplayOptions view={view} onViewChange={next => { setView(next); if (next === 'masonry') setImages(true) }}
      summary={summary} onSummaryChange={setSummary} images={images} onImagesChange={setImages} />
  </div>
  const query = searchFiltersToURL(new URLSearchParams(), filters)
  if (fullLatest) query.set('tab', 'latest')
  else if (sectionId) query.set('topic', sectionId)
  const searchControls = <SearchControls value={filters} onChange={setFilters} news={news} publishers={data.section?.publishers} label="搜索栏目新闻" />
  const stream = <section className="section-stream" id="section-latest"
    aria-labelledby={sectionId ? undefined : 'section-stream-heading'} aria-label={sectionId ? section?.label ?? '话题新闻' : undefined}>
    {!sectionId && <SectionHeading variant="feed" id="section-stream-heading" title="即时" titleGroupClassName="section-stream-heading"
      beforeTitle={fullLatest && <Link to={viewHref('section')} className="section-feed-link"><ArrowLeft size={15} aria-hidden="true" />返回栏目</Link>}>
      {streamTools}
    </SectionHeading>}
    <div className="section-search">
      {searchControls}
      <AppliedSearchFilters value={filters} onChange={setFilters} />
    </div>
    {pending ?? (topicPending ? <Loading label="正在读取话题" /> : topicError ? <Empty title="暂时无法读取话题" description="">
      <button type="button" className="btn" onClick={() => {
        setTopicResponse(previous => previous && { ...previous, requested: '', error: false })
        setRetryTopics(count => count + 1)
      }}>重试</button>
    </Empty> : reading.cards.length ? remotePage ?
      <ArchivePages key={remotePage.version} identity={remotePage} first={remotePage} filters={query.toString()} folded
        view={view} summary={summary} images={images} refresh={refresh} endpoint={`/api/reading/sections/${category}`} showCategory={false} /> :
      <NewsResults key={JSON.stringify([filters, sectionId])}
      news={reading.cards} sources={reading.sources} view={view} showSummary={summary} showImage={images} showCategory={false} /> :
      sectionId && !section ? <Empty title="该话题已结束或不存在" description=""><Link className="btn" to={`/${category}`}>返回栏目焦点</Link><Link className="btn" to={viewHref('latest')}>查看即时新闻</Link></Empty> : <Empty>
        {hasFilters(filters) && <button className="btn" type="button" onClick={() => setFilters(blankFilters)}>清除搜索</button>}
      </Empty>)}
  </section>
  const content = showSpotlight ? <SectionSpotlight category={category} events={visibleEvents} reports={data.news} showSummary={summary} showImage={images}
    heading={pilot ? <h2 id="section-focus-heading" className="section-focus-label">焦点</h2> :
      <SectionHeading variant="feed" id="section-focus-heading" title="焦点">{focusLinks}</SectionHeading>}
    renderFollowing={(remaining, reportsById) => remaining.length ? <SectionBriefs category={category} events={remaining}
      news={reading.cards} sources={reading.sources} reportsById={reportsById} showImage={images} showSummary={summary}
      focusHref={viewHref('ai')} latestHref={viewHref('latest')} search={searchControls} /> : stream} /> : stream

  return <div ref={page} className="section-feed page-enter">
    {!stale && error && <><ErrorMessage>刷新失败，仍显示之前的内容。{error}</ErrorMessage><button type="button" className="btn" onClick={() => void refresh()}>重试</button></>}
    {hasTabs && <header className="content-toolbar section-tab-heading">
      <Tabs label="栏目内容" value={sectionId} options={topics} panelId="section-reading-panel" onChange={chooseSection} />
      {sectionId ? streamTools : showSpotlight && focusLinks}
    </header>}
    {hasTabs ? <TabPanel id="section-reading-panel" value={sectionId}>{content}</TabPanel> : content}
  </div>
}
