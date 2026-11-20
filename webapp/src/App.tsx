import { Component, Suspense, useEffect, useLayoutEffect, type ReactNode } from 'react'
import { Link, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { LoaderCircle } from 'lucide-react'
import { DataProvider, useData } from './context'
import { useAuth } from './auth'
import { categoryLabels } from './lib'
import { readingScope } from './reading-scope'
import { removeReadingPreview } from './reading-preview'
import { preloadRoute, routePages } from './route-pages'
import type { Category } from './types'
import Layout from './components/Layout'
import { Empty, ErrorMessage, Loading } from './components/Shared'
import Login from './pages/Login'
import Feed from './pages/Feed'
function ReadingReady() {
  useLayoutEffect(removeReadingPreview, [])
  return <Outlet />
}
function Ready() {
  const { data, home, error, refresh } = useData()
  const { pathname, search } = useLocation()
  const scope = readingScope(pathname, search)
  const ready = scope === 'home' ? home : !scope || data
  if (error && !ready) return <><ErrorMessage>{error}</ErrorMessage><button className="btn" onClick={() => void refresh()}>重新连接</button></>
  return ready ? <ErrorBoundary key={pathname}><Suspense fallback={<Loading />}><ReadingReady /></Suspense></ErrorBoundary> : <Loading />
}
function SessionCheck() {
  const { error, reload } = useAuth()
  if (error) return <>
    <ErrorMessage>{error}</ErrorMessage>
    <button type="button" className="btn" onClick={reload}>重新连接</button>
  </>
  return <div className="session-check" role="status" aria-label="正在连接">
    <LoaderCircle size={24} className="spin" aria-hidden="true" />
  </div>
}
class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() { return { error: true } }
  componentDidCatch() { removeReadingPreview() }
  componentDidUpdate(previous: Readonly<{ resetKey?: string }>) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: false })
  }
  render() { return this.state.error ? <Empty title="页面暂时无法显示" description="请重新载入，或返回首页。">
    <button className="btn btn-primary" onClick={() => window.location.reload()}>重新载入</button>
    <Link className="btn" to="/">返回首页</Link>
  </Empty> : this.props.children }
}
export default function App() {
  const { session } = useAuth()
  const user = session?.user
  const { pathname, search } = useLocation()
  const canManage = user?.role === 'admin'
  useEffect(() => {
    if (!session || user) preloadRoute(pathname, canManage, search)
  }, [pathname, search, session, user, canManage])
  if (user && pathname === '/oauth/authorize') return <ErrorBoundary>
    <Suspense fallback={<Loading label="正在读取授权请求" />}><routePages.consent.View /></Suspense>
  </ErrorBoundary>
  const forbidden = <Empty title="需要管理员权限" description="请使用管理员账号访问。"><Link to="/" className="btn btn-primary">返回工作台</Link></Empty>
  return <ErrorBoundary resetKey={pathname}><a className="skip-link" href="#main-content">跳到正文</a>
    {!session ? <Layout><SessionCheck /></Layout> : user ? <DataProvider key={user.id}><Routes><Route element={<Layout />}>
      <Route path="open-platform" element={<Suspense fallback={<Loading />}><routePages.platform.View /></Suspense>}>
        <Route index element={<routePages.overview.View />} />
        <Route path="docs" element={<routePages.docs.View />} />
        <Route path="grants" element={<routePages.grants.View />} />
      </Route>
      <Route element={<Ready />}>
        <Route index element={<routePages.home.View />} />
        {(Object.keys(categoryLabels) as Category[]).map(category => <Route key={category} path={category} element={<Feed key={category} category={category} />} />)}
        <Route path="events" element={<routePages.events.View />} />
        <Route path="events/:eventId" element={<routePages.event.View />} />
        <Route path="archive" element={<routePages.archive.View />} />
        <Route path="analytics" element={<routePages.analytics.View />} />
        <Route path="news/:uid" element={<routePages.news.View />} />
        <Route path="account" element={<routePages.account.View />} />
        <Route path="admin/accounts" element={canManage ? <routePages.accounts.View /> : forbidden} />
        <Route path="admin" element={canManage ? <routePages.admin.View /> : forbidden} />
        <Route path="*" element={<Empty title="没有找到这个页面" description="请检查地址，或返回工作台。"><Link to="/" className="btn btn-primary">返回工作台</Link></Empty>} />
      </Route>
    </Route></Routes></DataProvider> : <Login />}
  </ErrorBoundary>
}
