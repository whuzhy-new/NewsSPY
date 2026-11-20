import { lazy, type ComponentType } from 'react'

function once<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined
  return () => pending ??= load().catch(error => {
    pending = undefined
    throw error
  })
}

function page<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  const request = once(load)
  const Deferred = lazy(request)
  let initial: ComponentType<P> | undefined
  return {
    request,
    async prepare() { initial = (await request()).default },
    View(props: P) {
      const Loaded = initial ?? Deferred
      return <Loaded {...props} />
    },
  }
}

const platform = once(() => import('./pages/OpenPlatform'))
const account = once(() => import('./pages/Account'))
const oauth = once(() => import('./pages/OAuthConsent'))
export const routePages = {
  home: page(() => import('./pages/Home')),
  account: page(account),
  accounts: page(async () => ({ default: (await account()).AccountManagement })),
  consent: page(async () => ({ default: (await oauth()).OAuthConsent })),
  event: page(() => import('./pages/EventDetail')),
  events: page(() => import('./pages/Events')),
  archive: page(() => import('./pages/Archive')),
  analytics: page(() => import('./pages/Analytics')),
  analysisPanel: page(() => import('./components/AnalysisPanel')),
  news: page(() => import('./pages/Detail')),
  admin: page(() => import('./pages/Admin')),
  platform: page(platform),
  overview: page(async () => ({ default: (await platform()).PlatformOverview })),
  grants: page(async () => ({ default: (await oauth()).PlatformGrants })),
  docs: page(() => import('./pages/OpenPlatformDocs')),
}

function pagesFor(pathname: string, canManage: boolean, search: string) {
  const path = pathname.toLowerCase().replace(/\/+$/, '')
  const pages = routePages
  if (!path) return [pages.home]
  if (path === '/account') return [pages.account]
  if (path === '/admin/accounts' && canManage) return [pages.accounts]
  if (path === '/oauth/authorize') return [pages.consent]
  if (/^\/events\/[^/]+$/.test(path)) return [pages.event]
  if (/^\/news\/[^/]+$/.test(path)) return [pages.news]
  if (path === '/events') return [pages.events]
  if (path === '/archive') return new URLSearchParams(search).get('view') === 'analysis'
    ? [pages.archive, pages.analysisPanel] : [pages.archive]
  if (path === '/analytics') return [pages.analytics]
  if (path === '/admin' && canManage) return [pages.admin]
  if (path === '/open-platform/grants') return [pages.platform, pages.grants]
  if (path === '/open-platform/docs') return [pages.platform, pages.docs]
  if (path === '/open-platform') return [pages.platform, pages.overview]
  return []
}

export function preloadRoute(path: string, canManage: boolean, search: string) {
  for (const page of pagesFor(path, canManage, search)) void page.request().catch(() => {})
}

export async function prepareFirstRoute(path: string, canManage: boolean, search: string) {
  const pages = pagesFor(path, canManage, search)
  if (pages.length) await Promise.allSettled(pages.map(page => page.prepare()))
}
