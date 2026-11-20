import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useBlocker, useSearchParams } from 'react-router-dom'
import { Archive, ArrowLeft, RefreshCw } from 'lucide-react'
import { formatReadingReport, useData } from '../context'
import { useAuth } from '../auth'
import { api, categoryLabels, formatDate } from '../lib'
import type { Category, News } from '../types'
import { generateStream, type GenerationPhase } from '../ai-stream'
import { parseEventDrafts } from '../partial-events'
import EventCard from '../components/EventCard'
import EventList from '../components/EventList'
import EventPages from '../components/EventPages'
import GenerationStatus from '../components/GenerationStatus'
import ThinkingStream from '../components/ThinkingStream'
import Modal from '../components/Modal'
import { ErrorMessage, Loading } from '../components/Shared'
import Tabs from '../components/Tabs'
import focus from '../../shared/event-focus.json'
import { eventHistoryFilters, eventHistoryParams, filterEventHistory } from '../../shared/event-history.mjs'
import './event-history.css'

const categories = Object.keys(categoryLabels) as Category[]

export default function Events() {
  const { data, refresh, crawler, focusEvents, loading, error: readingError } = useData()
  const canManage = useAuth().session?.user?.role === 'admin'
  const [params, setParams] = useSearchParams()
  const [phase, setPhase] = useState<GenerationPhase>('idle')
  const [status, setStatus] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [confirmGenerate, setConfirmGenerate] = useState(false)
  const [refreshNeeded, setRefreshNeeded] = useState(false)
  const [error, setError] = useState('')
  const [reasoning, setReasoning] = useState('')
  const [output, setOutput] = useState('')
  const [draftReports, setDraftReports] = useState<News[]>([])
  const request = useRef<AbortController | null>(null)
  const drafts = useMemo(() => parseEventDrafts(output), [output])
  const generating = !['idle', 'complete', 'stopped', 'failed'].includes(phase)
  const updatingLibrary = crawler?.running && ['events', 'merging', 'ranking', 'saving'].includes(crawler.phase)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => generating && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])
  useEffect(() => {
    if (!generating) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [generating])
  useEffect(() => {
    if (!generating && blocker.state === 'blocked') blocker.reset()
  }, [generating, blocker])

  if (!data) return null
  const library = data.eventLibrary
  const category = categories.find(key => key === params.get('category'))
  const history = params.get('view') === 'history'
  let historyFilters = { query: '', start: '', end: '' }
  try { if (history) historyFilters = eventHistoryFilters(params) } catch {
    historyFilters = { query: (params.get('q') ?? '').slice(0, 200), start: '', end: '' }
  }
  const filters = eventHistoryParams(historyFilters).toString()
  const currentIds = new Set(focusEvents.map(event => event.eventId))
  const events = history
    ? (library?.events ?? []).filter(event => !currentIds.has(event.eventId))
      .sort((a, b) => (b.progressAt || b.lastSeen).localeCompare(a.progressAt || a.lastSeen))
    : focusEvents
  let filtered = category ? events.filter(event => Object.hasOwn(event.ranks, category)) : events
  if (history && !data.eventPage) filtered = filterEventHistory(filtered, historyFilters)
  if (category && !history) filtered.sort((a, b) => a.ranks[category]! - b.ranks[category]!)
  const showDrafts = !history && generating && drafts.length > 0
  function linkFor(nextCategory: Category | undefined, nextHistory: boolean) {
    const query = new URLSearchParams()
    if (nextCategory) query.set('category', nextCategory)
    if (nextHistory) {
      query.set('view', 'history')
      if (history) for (const [key, value] of eventHistoryParams(historyFilters)) query.set(key, value)
    }
    return { pathname: '/events', search: query.toString() }
  }

  async function generate() {
    if (request.current) return
    const controller = new AbortController()
    let lastPhase: string
    request.current = controller
    setPhase('preparing')
    setStatus('正在读取新闻库…')
    setReasoning('')
    setOutput('')
    setError('')
    setRefreshNeeded(false)
    try {
      if (data?.eventPage) {
        const reports = await api<News[]>('/api/reading/event-draft-reports', { signal: controller.signal })
        setDraftReports(reports.map(formatReadingReport))
      }
      const result = await generateStream({
        signal: controller.signal,
        onStatus: ({ phase, message }) => {
          if (request.current === controller) {
            setPhase(phase)
            setStatus(message)
            if (phase === 'thinking') setOutput('')
            if (phase === 'thinking' || (phase !== lastPhase && ['merging', 'ranking'].includes(phase))) setReasoning('')
            lastPhase = phase
          }
        },
        onReasoning: text => { if (request.current === controller) setReasoning(previous => previous + text) },
        onDelta: text => { if (request.current === controller) setOutput(previous => previous + text) },
      })
      if (request.current !== controller) return
      const changed = Boolean(result.updatedEventCount || result.archivedEventCount || result.revisedTitleCount)
      const refreshed = !changed || await refresh()
      if (request.current !== controller) return
      setPhase('complete')
      const changes = [
        result.updatedEventCount ? `更新 ${result.updatedEventCount} 条事件` : '',
        result.archivedEventCount ? `归档 ${result.archivedEventCount} 条重复事件` : '',
        result.revisedTitleCount ? `修订 ${result.revisedTitleCount} 条事件标题` : '',
      ].filter(Boolean)
      setStatus((result.message ?? (changes.length ? `已${changes.join('，')}` : '事件检查完成')) + (refreshed ? '' : '；已保存，页面刷新失败。'))
      setRefreshNeeded(!refreshed)
    } catch (error) {
      if (request.current !== controller) return
      if (controller.signal.aborted) {
        setPhase('stopped')
        setStatus('已停止生成')
        await refresh()
      } else {
        setPhase('failed')
        setStatus('生成未完成')
        setError((error as Error).message)
      }
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return <div className="feed-page page-enter">
    {history && <h1 className="event-history-title">历史事件</h1>}
    <div className="content-toolbar event-library-toolbar">
      <Tabs label="事件栏目" value={category ?? 'all'} onChange={value => setParams(linkFor(value === 'all' ? undefined : value, history).search)}
        options={[{ id: 'all', label: '全站' }, ...categories.map(id => ({ id, label: categoryLabels[id] }))]} />
      <div className="event-library-actions">
        <Link className="toolbar-button event-library-history" to={linkFor(category, !history)}>
          {history ? <ArrowLeft size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}
          {history ? '返回焦点' : '历史事件'}
        </Link>
        {canManage && !history && <button className="btn btn-primary" onClick={() => setConfirmGenerate(true)} disabled={loading || Boolean(readingError) || generating || crawler?.running || !data.capabilities.ai}>
          <RefreshCw size={15} className={generating || updatingLibrary ? 'spin' : ''} aria-hidden="true" />
          {generating ? '生成中' : updatingLibrary ? '自动更新中' : crawler?.running ? '采集任务进行中' : '生成事件'}
        </button>}
      </div>
    </div>
    {history && <form key={filters} className="event-history-search" onSubmit={event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const next = new URLSearchParams()
      for (const key of ['q', 'from', 'to']) {
        const value = String(form.get(key) ?? '').trim()
        if (value) next.set(key, value)
      }
      try {
        const valid = eventHistoryFilters(next)
        const query = eventHistoryParams(valid)
        query.set('view', 'history')
        if (category) query.set('category', category)
        setHistoryError('')
        setParams(query)
      } catch { setHistoryError('请检查关键词和日期范围，结束日期不能早于开始日期。') }
    }}>
      <label>关键词<input type="search" name="q" maxLength={200} defaultValue={historyFilters.query} placeholder="事件名称或进展" /></label>
      <label>开始日期<input type="date" name="from" defaultValue={historyFilters.start} /></label>
      <label>结束日期<input type="date" name="to" defaultValue={historyFilters.end} /></label>
      <button type="submit" className="btn btn-dark">查找</button>
      {filters && <Link className="text-button" to={linkFor(category, true).pathname + (category ? `?view=history&category=${category}` : '?view=history')}>清除条件</Link>}
      <p className="event-history-date-note">按实质进展或最近记录日期筛选（北京时间）</p>
      {historyError && <ErrorMessage>{historyError}</ErrorMessage>}
    </form>}
    {canManage && !history && library?.generatedAt && <p className="muted">上次生成于 {formatDate(library.generatedAt)}</p>}
    <GenerationStatus phase={phase} message={status} onStop={() => request.current?.abort()} />
    {refreshNeeded && <button type="button" className="text-button" onClick={() => void refresh().then(ok => { if (ok) setRefreshNeeded(false) })}>重新读取事件</button>}
    {reasoning && <ThinkingStream text={reasoning} active={phase === 'thinking' || phase === 'merging' || phase === 'ranking'} />}
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {canManage && !history && !data.capabilities.ai && <Link to="/admin" className="text-button">配置 DeepSeek</Link>}
    {showDrafts ? drafts.slice(0, focus.pageSize).map(event => <EventCard key={event.index} event={event} index={event.index} news={data.eventPage ? draftReports : data.news} generating />) :
      readingError ? <><ErrorMessage>{readingError}</ErrorMessage><button type="button" className="btn" onClick={() => void refresh()}>重试</button></> :
      loading ? <Loading label="正在读取事件" /> :
      data.eventPage ? <EventPages key={data.eventPage.version} identity={data.eventPage} category={category} history={history} filters={filters} refresh={refresh}
        initial={{ ...data.eventPage, events: library?.events ?? [], news: data.news, reprintGroups: data.reprintGroups ?? [] }} /> :
      <EventList key={`${history}:${category ?? 'all'}`} events={filtered} news={data.news}
        emptyTitle={history ? filters ? '没有匹配的历史事件' : '暂无历史事件' : '暂无焦点事件'} />}
    <Modal open={confirmGenerate} title="生成事件" initialFocus="[data-cancel-generate]" onClose={() => setConfirmGenerate(false)} actions={<>
      <button type="button" data-cancel-generate className="btn btn-outline" onClick={() => setConfirmGenerate(false)}>取消</button>
      <button type="button" className="btn btn-primary" onClick={() => { setConfirmGenerate(false); void generate() }}>开始生成</button>
    </>}>
      <p>将根据近期尚未关联事件的新闻生成和更新事件，并可能归档重复事件、修订事件标题。此操作会写入事件库，不能自动撤销；不会重新采集新闻。</p>
    </Modal>
    <Modal open={blocker.state === 'blocked'} title="离开事件生成" initialFocus="[data-stay-events]"
      onClose={() => { if (blocker.state === 'blocked') blocker.reset() }} actions={<>
        <button type="button" data-stay-events className="btn btn-outline" onClick={() => { if (blocker.state === 'blocked') blocker.reset() }}>继续等待</button>
        <button type="button" className="btn btn-dark" onClick={() => { if (blocker.state === 'blocked') blocker.proceed() }}>离开页面</button>
      </>}>
      <p>{phase === 'saving' ? '事件正在保存。离开后结果可能已经写入，请返回事件页确认结果后再重试。' : '离开页面将停止本次生成，已保存的事件不会被撤销。'}</p>
    </Modal>
  </div>
}
