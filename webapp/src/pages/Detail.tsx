import { useEffect, useRef, useState, type FormEvent } from 'react'
import NewsPhoto from '../components/NewsPhoto'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowUpRight, BookOpen, Clock3, Languages, Search, LoaderCircle } from 'lucide-react'
import { useData } from '../context'
import { api, categoryLabels } from '../lib'
import RelativeTime from '../components/RelativeTime'
import NewsCard from '../components/NewsCard'
import { MediaLogo } from '../components/NewsSource'
import EventLink from '../components/EventLink'
import { Empty, ErrorMessage, SectionHeading } from '../components/Shared'
import ChoiceGroup from '../components/ChoiceGroup'
import { originalReportUrl } from '../reprints'
interface EncyclopediaResult { title: string; summary: string; image?: string; url: string; source: string }
export default function Detail() {
  const { uid } = useParams(), { data, reprintIndex } = useData()
  const { state } = useLocation(), navigate = useNavigate()
  const news = data?.news.find(n => n.uid === uid || n.aliases.includes(uid || ''))
  const [original, setOriginal] = useState(false), [imageBroken, setImageBroken] = useState(false)
  const [term, setTerm] = useState(''), [source, setSource] = useState('wikipedia'), [results, setResults] = useState<EncyclopediaResult[] | null>(null)
  const [loading, setLoading] = useState(false), [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => { if (news && state?.fromNewsKeyboard === true) title.current?.focus({ preventScroll: true }) }, [news, state?.fromNewsKeyboard])
  function clearSearch() {
    request.current?.abort()
    request.current = null
    setLoading(false); setResults(null); setError('')
  }
  async function search(event: FormEvent) {
    event.preventDefault(); if (!term.trim() || request.current) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true); setError(''); setResults(null)
    try {
      const next = await api<EncyclopediaResult[]>(`/api/encyclopedia?q=${encodeURIComponent(term.trim())}&source=${source}`, { signal: controller.signal })
      if (request.current === controller) setResults(next)
    } catch (error) { if (request.current === controller && !controller.signal.aborted) setError((error as Error).message) }
    finally { if (request.current === controller) { request.current = null; setLoading(false) } }
  }
  if (!data || !news) return <Empty title="没有找到这条新闻"><Link className="btn" to="/archive">前往新闻仓库</Link></Empty>
  const duplicateIds = new Set((reprintIndex.get(news.uid) ?? []).map(item => item.uid))
  const headline = (news.translated_title || news.title).trim()
  const related = data.news.filter(n => n.uid !== news.uid && !duplicateIds.has(n.uid) &&
    (n.translated_title || n.title).trim() !== headline && n.categories.some(category => news.categories.includes(category))).slice(0, 3)
  const events = data.eventLibrary?.events.filter(event => event.newsID.includes(news.uid)) ?? []
  const canSwitchLanguage = Boolean(news.title && news.translated_title && news.title.trim() !== news.translated_title.trim() ||
    news.body && news.body.trim() !== (news.translated_body ?? '').trim())
  const originalUrl = originalReportUrl(news.url)
  return <div className="detail-page page-enter">{state?.fromNewsLink === true ? <button type="button" className="text-button back-link" onClick={() => navigate(-1)}><ArrowLeft size={15} aria-hidden="true" />返回</button> : <Link className="text-button back-link" to={news.categories[0] ? `/${news.categories[0]}` : '/archive'}><ArrowLeft size={15} aria-hidden="true" />返回{news.categories[0] ? categoryLabels[news.categories[0]] : '新闻仓库'}</Link>}<div className="detail-layout"><article className="detail-article">
      <div className="detail-kicker">{news.categories.map(category => <Link key={category} to={`/${category}`}>{categoryLabels[category]}</Link>)}{!news.categories.length && '新闻仓库'}</div>
      <h1 ref={title} tabIndex={-1}>{original ? news.title || news.translated_title : news.translated_title || news.title}</h1>
      <div className="detail-meta">
        <MediaLogo media={news.media} /><span><Clock3 size={14} /><RelativeTime value={news.publish_time} showDate /></span>
        {canSwitchLanguage && <button type="button" className="text-button" aria-pressed={original} onClick={() => setOriginal(previous => !previous)}><Languages size={15} aria-hidden="true" />{original ? '显示中文' : '显示原语言'}</button>}
      </div>
      {news.news_img && !imageBroken && <NewsPhoto className="detail-image" src={news.news_img} alt="" onError={() => setImageBroken(true)} />}
      <p className="detail-body">{(original ? news.body : news.translated_body) || '这条新闻暂未提供摘要，请前往来源网站阅读全文。'}</p>
      {originalUrl && <div className="detail-original"><a className="btn btn-primary" href={originalUrl} target="_blank" rel="noopener noreferrer">打开{news.media}原文<ArrowUpRight size={16} aria-hidden="true" /></a></div>}
      {events.length > 0 && <nav className="event-connections" aria-label="关联事件">{events.map(event => <EventLink key={event.eventId} to={`/events/${event.eventId}`}>{event.incident}<ArrowUpRight size={14} aria-hidden="true" /></EventLink>)}</nav>}
      </article>
      <aside className="encyclopedia-panel"><span className="encyclopedia-icon"><BookOpen size={24} /></span><h2>百科检索</h2><form onSubmit={event => void search(event)}><ChoiceGroup className="segmented" label="百科来源" value={source} onChange={value => { if (value !== source) { clearSearch(); setSource(value) } }}
        options={[{ value: 'wikipedia', label: '维基百科' }, { value: 'baidu', label: '百度百科' }]} /><input aria-label="百科检索词" placeholder="人物、机构或关键词" value={term} onChange={e => { clearSearch(); setTerm(e.target.value) }} /><button className="btn btn-dark" disabled={loading || !term.trim()}>{loading ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />}检索百科</button></form>{error && <ErrorMessage>{error}</ErrorMessage>}{results?.length === 0 && <p className="muted">暂无匹配条目，试试其他关键词。</p>}{results?.map(result => <a className="encyclopedia-result" key={result.url} href={result.url} target="_blank" rel="noopener noreferrer"><h3>{result.title}<ArrowUpRight size={14} /></h3><p>{result.summary}</p><span>{result.source}</span></a>)}{term.trim() && <a className="text-button encyclopedia-direct" target="_blank" rel="noopener noreferrer" href={source === 'baidu' ? `https://baike.baidu.com/search?word=${encodeURIComponent(term)}` : `https://zh.wikipedia.org/w/index.php?search=${encodeURIComponent(term)}`}>直接前往百科检索<ArrowUpRight size={13} /></a>}</aside></div>{related.length > 0 && <><SectionHeading title="继续探索" /><div className="news-grid">{related.map(n => <NewsCard key={n.uid} news={n} showSummary={false} showCategory={false} />)}</div></>}</div>
}
