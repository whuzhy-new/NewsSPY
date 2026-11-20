import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { useData } from '../context'
import { newsSearchURL } from '../search'
import { normalizeQuotes } from '../lib'
import EventLink from './EventLink'
import './news-search.css'

const rotationTime = 5000

export default function NavigationSearch() {
  const { navigationEvents } = useData()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [focused, setFocused] = useState(false)
  const [hovered, setHovered] = useState(false)
  const next = navigationEvents.length ? navigationEvents[index % navigationEvents.length] : undefined
  const label = next ? normalizeQuotes(next.name.trim() || next.incident || '') : ''
  const paused = Boolean(query) || focused || hovered
  const hasRotation = navigationEvents.length > 1

  useEffect(() => {
    if (paused || !hasRotation) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let timer: ReturnType<typeof setInterval> | undefined
    function sync() {
      clearInterval(timer)
      if (!motion.matches && !document.hidden) timer = setInterval(() => setIndex(value => value + 1), rotationTime)
    }
    sync()
    motion.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [paused, hasRotation, navigationEvents[0]?.eventId])

  return <form role="search" aria-label="全站搜索" className="keyword-search navigation-search"
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true) }}
    onPointerLeave={event => { if (event.pointerType === 'mouse') setHovered(false) }}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
    }}
    onSubmit={event => {
      event.preventDefault()
      navigate(newsSearchURL(query))
      setQuery('')
    }}>
    <div className="navigation-search-entry">
      <input type="search" aria-label="搜索全部新闻" aria-describedby={!query && next && (focused || hovered) ? 'navigation-search-recommendation' : undefined} placeholder="搜索新闻"
        value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {!query && next && (focused || hovered) && <div className="navigation-search-suggestions" id="navigation-search-recommendation"><EventLink key={next.eventId} className="navigation-search-hint" to={`/events/${encodeURIComponent(next.eventId)}`} aria-label={`推荐事件：${label}`}>{label}</EventLink></div>}
    {query && <button type="button" className="icon-button keyword-clear" aria-label="清除搜索内容"
      onClick={event => { setQuery(''); event.currentTarget.form?.querySelector('input')?.focus() }}><X size={15} /></button>}
    <button type="submit" className="keyword-submit" aria-label="提交全站搜索" title="搜索新闻">
      <Search size={17} aria-hidden="true" />
    </button>
  </form>
}
