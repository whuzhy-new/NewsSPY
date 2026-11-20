import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom'
import { Globe2, Landmark, Building2, ChartNoAxesCombined, Sparkles, RefreshCw, CircleUserRound } from 'lucide-react'
import { useData } from '../context'
import { useAuth } from '../auth'
import { categoryLabels, formatDate } from '../lib'
import type { Category } from '../types'
import RelativeTime from './RelativeTime'
import PullToRefresh from './PullToRefresh'
import NavigationSearch from './NavigationSearch'
import TopNavigation, { destinations, isCurrentDestination } from './TopNavigation'
import { restoreReadingPosition } from '../reading-position'

const categoryIcons = { global: Globe2, china: Building2, taiwan: Landmark, finance: ChartNoAxesCombined, ai: Sparkles }

export default function Layout({ children }: { children?: ReactNode }) {
  const { presentation: data, loading, refresh } = useData()
  const { session } = useAuth()
  const user = session?.user
  const { pathname, search: searchParams, key } = useLocation()
  const navigationType = useNavigationType()
  const scrollIdentity = useRef('')
  const [refreshNotice, setRefreshNotice] = useState('')
  const active = destinations.find(item => isCurrentDestination(item, pathname))
  const newsDetail = pathname.startsWith('/news/')
  const eventHistory = active?.path === '/events' && !/^\/events\/[^/]/.test(pathname)
    && new URLSearchParams(searchParams).get('view') === 'history'
  const currentLabel = eventHistory ? '历史事件' : active?.label ?? (pathname === '/account' ? '我的账号' : newsDetail ? '新闻详情' : 'NewsSPY')
  const hasPageHeading = newsDetail || eventHistory || /^\/events\/[^/]/.test(pathname) || (active?.path === '/admin' && user?.role === 'admin')
  const scrollParams = new URLSearchParams(searchParams)
  if (active?.category) scrollParams.delete('topic')
  const scrollQuery = scrollParams.toString()
  useEffect(() => {
    const identity = `${pathname}?${scrollQuery}`
    const changed = scrollIdentity.current !== identity
    scrollIdentity.current = identity
    if (!changed) return
    if (navigationType === 'POP') {
      const cleanup = restoreReadingPosition(key)
      if (cleanup) return cleanup
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [pathname, scrollQuery, key, navigationType])
  useEffect(() => {
    document.title = `${currentLabel} · NewsSPY`
  }, [currentLabel])
  useEffect(() => { setRefreshNotice('') }, [pathname, searchParams])
  useEffect(() => {
    const root = document.documentElement
    if (!session || loading || root.hasAttribute('data-use-webfont')) return
    // Render and request the route first while the browser can use an installed font.
    const timer = window.setTimeout(() => root.setAttribute('data-use-webfont', ''), 900)
    return () => window.clearTimeout(timer)
  }, [session, loading])

  return <div className="workspace">
    <header className="topbar">
      <div className="topbar-inner">
        <NavLink to="/" className="topbar-brand" aria-label="NewsSPY 首页">
          <img src="/newsspy-logo.svg" alt="" width="156" height="32" />
        </NavLink>
        <TopNavigation key={user?.id ?? 'guest'} userId={user?.id} admin={user?.role === 'admin'} />
        <NavigationSearch />
        <div className="topbar-actions">
          <button className="icon-button" title={data?.latest ? `刷新新闻数据 · ${formatDate(data.latest)}` : '刷新新闻数据'}
            aria-label="刷新新闻数据" disabled={loading} onClick={() => {
              setRefreshNotice('正在刷新')
              void refresh().then(ok => setRefreshNotice(ok ? '已刷新' : '刷新失败，保留现有内容，请重试。'))
            }}><RefreshCw size={17} className={loading ? 'spin' : ''} /></button>
          <NavLink to="/account" className="icon-button" title="我的账号" aria-label="我的账号"><CircleUserRound size={18} /></NavLink>
        </div>
      </div>
    </header>
    <main id="main-content" tabIndex={-1}>
      {refreshNotice && <p role="status" className="refresh-notice">{refreshNotice}</p>}
      {!hasPageHeading && <h1 className="visually-hidden">{currentLabel}</h1>}
      {children ?? <PullToRefresh routeKey={`${pathname}${searchParams}`}>
        <div key={pathname} className="route-content"><Outlet /></div>
      </PullToRefresh>}
    </main>
    <footer className="footer"><img className="footer-brand" src="/newsspy-logo.svg" alt="NewsSPY" width="98" height="20" /><span>{data?.latest && <>更新于 <RelativeTime value={data.latest} /></>}</span></footer>
  </div>
}

export function CategoryIcon({ category, size = 18 }: { category: Category; size?: number }) {
  const Icon = categoryIcons[category]
  return <Icon size={size} aria-label={categoryLabels[category]} />
}
