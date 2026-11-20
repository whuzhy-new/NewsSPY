import express from 'express'
import { openAccounts } from './accounts.mjs'
import { createOpenPlatform } from './open-platform.mjs'

const cookie = 'newsspy_session'
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])
const attemptWindow = 10 * 60 * 1000

export function installAuth(app, root, publicOrigin, { getHomeSnapshot, getRouteSnapshot } = {}) {
  let origin
  if (publicOrigin) {
    const parsed = new URL(publicOrigin)
    if (parsed.protocol !== 'https:' || parsed.origin !== publicOrigin) throw new Error('NEWSSPY_PUBLIC_ORIGIN 必须是 HTTPS 站点地址，且不含路径或末尾斜杠。')
    origin = parsed.origin
  }
  const accounts = openAccounts(root)
  const platform = createOpenPlatform(accounts.oauth, origin)
  platform.publicRoutes(app)
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: Boolean(origin), path: '/' }
  const token = req => req.headers.cookie?.match(/(?:^|;\s*)newsspy_session=([a-f0-9]{64})(?=;|$)/)?.[1]
  let attempts = new Map()
  let expiresAt = 0
  let total = 0
  let hashing = 0
  async function withPasswordCheck(callback) {
    if (hashing >= 2) throw Object.assign(new Error('账号服务繁忙，请稍后重试。'), { status: 429 })
    hashing++
    try { return await callback() } finally { hashing-- }
  }

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!safeMethods.has(req.method)) {
      const host = req.get('Host') ?? ''
      const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
      const expected = origin ?? (local ? `http://${host.toLowerCase()}` : null)
      if (!expected || req.get('Origin') !== expected) return res.status(403).json({ error: '请求来源不受支持。' })
    }
    res.locals.user = accounts.session(token(req))
    next()
  })
  async function readSession(req, query, user = accounts.session(token(req))) {
    const session = { user, initialized: user ? true : accounts.hasUsers() }
    const view = query.view
    if (getHomeSnapshot && user && view === 'home') session.home = await getHomeSnapshot(query.home, query.homeVersion)
    if (getRouteSnapshot && user && typeof view === 'string' && view.startsWith('/')) {
      const data = await getRouteSnapshot(view, user.role, {
        pagedArchive: query.archive === 'paged', pagedReading: query.reading === 'paged',
        projected: ['preview', 'compact'].includes(query.cards), compact: query.cards === 'compact',
        analysisUserId: ['indexed', 'summary', 'preview'].includes(query.analysis) ? user.id : undefined,
        analysisFormat: query.analysis, separateNavigation: query.nav === 'separate',
      })
      if (data) session.reading = { scope: view, data }
    }
    return session
  }
  app.get('/api/auth/session', async (req, res) => {
    res.json(await readSession(req, req.query, res.locals.user))
  })
  app.post('/api/auth/login', express.json({ limit: '4kb' }), async (req, res) => {
    const { username, password } = req.body ?? {}
    if (typeof username !== 'string' || typeof password !== 'string' || username.length > 32) {
      return res.status(400).json({ error: '请输入用户名和密码。' })
    }
    if (Date.now() >= expiresAt) {
      attempts = new Map()
      expiresAt = Date.now() + attemptWindow
      total = 0
    }
    const name = username.trim().toLowerCase()
    const count = attempts.get(name) ?? 0
    if (count >= 8 || total >= 60) {
      return res.set('Retry-After', String(Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000))))
        .status(429).json({ error: '登录尝试过多，请稍后重试。' })
    }
    total++
    attempts.set(name, count + 1)
    const session = await withPasswordCheck(() => accounts.login(name, password))
    if (!session) return res.status(401).json({ error: '用户名或密码不正确。' })
    attempts.delete(name)
    accounts.logout(token(req))
    res.cookie(cookie, session.token, { ...cookieOptions, maxAge: session.maxAge }).json({ user: session.user })
  })
  app.post('/api/auth/logout', (req, res) => {
    accounts.logout(token(req))
    res.clearCookie(cookie, cookieOptions).json({ ok: true })
  })

  app.use('/api', (_req, res, next) => {
    if (!res.locals.user) return res.status(401).json({ error: '请登录后继续。' })
    next()
  })
  app.use('/api', express.json({ limit: '20mb' }))
  platform.sessionRoutes(app, token)
  app.put('/api/auth/password', async (req, res) => {
    const { currentPassword, password } = req.body ?? {}
    if (typeof currentPassword !== 'string') return res.status(400).json({ error: '请输入当前密码。' })
    await withPasswordCheck(() => accounts.changePassword(res.locals.user.username, password, currentPassword))
    res.clearCookie(cookie, cookieOptions).json({ ok: true })
  })

  app.use(['/api/admin', '/api/crawler', '/api/events/generate'], (_req, res, next) => {
    if (res.locals.user.role !== 'admin') return res.status(403).json({ error: '需要管理员权限。' })
    next()
  })
  app.get('/api/admin/accounts', (_req, res) => res.json(accounts.list()))
  app.post('/api/admin/accounts', async (req, res) => {
    const { username, password, role } = req.body ?? {}
    const user = await withPasswordCheck(() => accounts.create(username, password, role, res.locals.user.id))
    res.status(201).json(user)
  })
  app.patch('/api/admin/accounts/:id', (req, res) => {
    const id = Number(req.params.id)
    const enabled = req.body?.enabled
    if (!Number.isSafeInteger(id) || id < 1 || typeof enabled !== 'boolean') {
      return res.status(400).json({ error: '账号或状态无效。' })
    }
    res.json(accounts.setEnabled(res.locals.user.id, id, enabled))
  })
  return async function readNavigationSession(req, query) {
    const user = accounts.session(token(req))
    const session = await readSession(req, query, user)
    if (user) {
      const current = accounts.session(token(req))
      if (current?.id !== user.id || current.role !== user.role) return readSession(req, {}, current)
    }
    return session
  }
}
