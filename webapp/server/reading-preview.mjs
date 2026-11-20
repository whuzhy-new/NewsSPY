import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import categories from '../shared/categories.json' with { type: 'json' }
import { fallbackCount, pickHomeHighlights } from '../shared/home-layout.mjs'
import { normalizeQuotes } from '../shared/news-text.mjs'
import { originalReportUrl } from '../shared/reprints.mjs'

const route = (kind, id) => `/${kind}/${encodeURIComponent(id)}`
const eventLink = event => route('events', event.eventId)
const newsLink = report => route('news', report.uid)
const text = value => normalizeQuotes(value ?? '')

export function isReadingPreviewScope(scope) {
  if (!scope) return false
  return scope === 'home' || scope === '/events' || scope.startsWith('/events?') ||
    (scope !== '/events/history' && /^\/(events|news)\/[^/?]+$/.test(scope)) ||
    Object.hasOwn(categories, scope.slice(1))
}

function headline(event) {
  return { title: event.incident, name: event.name, description: event.description, href: eventLink(event) }
}

function reportLead(report) {
  return { title: report.translated_title || report.title, name: report.media,
    description: report.translated_body || report.body, href: newsLink(report) }
}

function links(items, className) {
  return h('ul', { className }, items.map(item =>
    h('li', { key: item.href }, h('a', { href: item.href }, text(item.title)))))
}

function leadCard(item, titleTag = 'h3') {
  return h('article', { className: 'startup-lead' },
    item.name && item.name !== item.title ? h('span', { className: 'startup-kicker' }, text(item.name)) : null,
    h(titleTag, null, item.href ? h('a', { href: item.href }, text(item.title)) : text(item.title)),
    item.description ? h('p', null, text(item.description)) : null)
}

function homeContent(home) {
  if (!home?.eventLibrary) return null
  const events = pickHomeHighlights(home.eventLibrary.events)
  const rows = new Map(home.news.map(report => [report.uid, report]))
  const recent = ids => ids.flatMap(id => rows.has(id) ? [reportLead(rows.get(id))] : [])
  const [first, ...fallback] = events.length ? [] : recent(home.cardIds.slice(0, fallbackCount))
  const lead = events[0] ? headline(events[0]) : first
  if (!lead) return null
  const related = new Set(events[0]?.incidentNewsIDs?.some(id => rows.has(id)) ? events[0].relatedReportIds?.flat() : [])
  const latest = recent(home.cardIds.slice(events.length ? 0 : fallbackCount).filter(id =>
    !(home.sourceIds[id] ?? [id]).some(member => related.has(member))).slice(0, 4))
  const focus = events.length ? events.slice(1, 4).map(headline) : fallback.slice(0, 3)
  return h('div', { className: 'startup-home-grid' },
    h('section', null, h('h2', null, '头条'), leadCard(lead)),
    focus.length ? h('section', null, h('h2', null, '焦点'), links(focus)) : null,
    latest.length ? h('section', null, h('h2', null, '即时'), links(latest)) : null)
}

function readingContent(scope, data) {
  if (!data) return null
  const events = data.eventLibrary?.events ?? []
  if (Object.hasOwn(categories, scope.slice(1)) && events.length) {
    return h('section', null, h('h2', null, '焦点'),
      h('div', { className: 'startup-section-grid' }, events.slice(0, 2).map(event =>
        h('div', { key: event.eventId }, leadCard(headline(event))))))
  }
  if (scope.startsWith('/events/') && scope !== '/events/history' && events[0]) {
    const event = events[0]
    if (event.status === 'archived') return null
    const byId = new Map(data.news.map(report => [report.uid, report]))
    const reports = (data.eventDetail?.incidentIds ?? []).flatMap(id => byId.has(id) ? [reportLead(byId.get(id))] : [])
    return h('div', { className: 'startup-detail' },
      h('a', { href: '/events', className: 'startup-back' }, '新闻焦点'),
      leadCard({ ...headline(event), href: undefined }, 'h1'),
      reports.length ? links(reports) : null)
  }
  if (scope.startsWith('/news/') && data.news[0]) {
    const report = data.news[0]
    const url = originalReportUrl(report.url)
    return h('div', { className: 'startup-detail' },
      leadCard({ ...reportLead(report), href: undefined }, 'h1'),
      url ? h('a', { className: 'btn btn-primary', href: url, target: '_blank', rel: 'noopener noreferrer' }, `前往${report.media}`) : null)
  }
  const eventList = scope === '/events' || scope.startsWith('/events?')
  if (eventList && events.length) {
    return h('section', { className: 'startup-detail' }, h('h2', null, '新闻焦点'), links(events.slice(0, 4).map(headline)))
  }
  return null
}

export function renderReadingPreview(session, scope) {
  if (!session.user || !scope || (scope !== 'home' && session.reading?.scope !== scope)) return ''
  const content = scope === 'home' ? homeContent(session.home) : readingContent(scope, session.reading.data)
  if (!content) return ''
  const navigation = [{ path: '/', name: '首页' }, ...Object.entries(categories).map(([id, name]) => ({ path: `/${id}`, name }))]
  return renderToStaticMarkup(h('div', { id: 'newsspy-reading-preview', className: 'workspace' },
    h('header', { className: 'topbar' }, h('div', { className: 'topbar-inner' },
      h('a', { href: '/', className: 'topbar-brand', 'aria-label': 'NewsSPY 首页' },
        h('img', { src: '/newsspy-logo.svg', alt: '', width: 156, height: 32, loading: 'lazy' })),
      h('nav', { className: 'startup-reading-nav', 'aria-label': '顶部导航' }, navigation.map(({ path, name }) =>
        h('a', { key: path, href: path, 'aria-current': scope === (path === '/' ? 'home' : path) ? 'page' : undefined }, name))))),
    h('main', null, content)))
}
