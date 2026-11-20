import categories from './categories.json' with { type: 'json' }
import { searchFiltersFromURL, searchFiltersToURL } from './news-search.mjs'

export function readingScope(pathname, search) {
  if (pathname === '/') return 'home'
  const params = new URLSearchParams(search)
  if (pathname === '/events') {
    const base = params.get('view') === 'history' ? '/events/history' : pathname
    const category = params.get('category')
    const filters = new URLSearchParams()
    if (category && Object.hasOwn(categories, category)) filters.set('category', category)
    if (base === '/events/history') for (const key of ['q', 'from', 'to']) {
      if (params.get(key)) filters.set(key, params.get(key))
    }
    return filters.size ? `${base}?${filters}` : base
  }
  if (Object.hasOwn(categories, pathname.slice(1))) {
    const filters = searchFiltersToURL(new URLSearchParams(), searchFiltersFromURL(params, false))
    const tab = params.get('tab')
    if (tab === 'ai') return pathname + '?tab=ai'
    if (tab === 'latest') filters.set('tab', tab)
    else if ((pathname === '/taiwan' || pathname === '/ai') && params.get('topic')) filters.set('topic', params.get('topic'))
    return filters.size ? `${pathname}?${filters}` : pathname
  }
  if (pathname === '/archive' || pathname === '/analytics') {
    const filters = searchFiltersToURL(new URLSearchParams(), searchFiltersFromURL(params))
    if (pathname === '/archive' && params.get('view') === 'analysis') filters.set('view', 'analysis')
    return filters.size ? `${pathname}?${filters}` : pathname
  }
  if (pathname === '/admin' || /^\/(?:news|events)\/[^/]+$/.test(pathname)) return pathname
  return null
}

export function navigationQuery(view, fragmented = true) {
  const query = new URLSearchParams({ archive: 'paged', reading: 'paged', analysis: 'summary', cards: 'preview' })
  if (fragmented) query.set('nav', 'separate')
  if (view) query.set('view', view)
  if (view === 'home') query.set('home', fragmented ? 'desk' : 'compact')
  return query
}
