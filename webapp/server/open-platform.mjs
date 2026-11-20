import { createHash, timingSafeEqual } from 'node:crypto'
import express from 'express'
import { openData } from './open-data.mjs'
import { installMcpRoutes } from './mcp.mjs'

const scopes = ['news:read', 'events:read']
const opaquePattern = /^[A-Za-z0-9_-]{43}$/
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/
const clientIdPattern = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,99}$/
const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i
const noStore = res => res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache', 'Referrer-Policy': 'no-referrer' })
const oauthError = (res, status, error) => res.status(status).json({ error })
const same = (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b))
const unique = values => [...new Set(values)]

function redirectValid(value) {
  if (typeof value !== 'string' || value.length > 1000) return false
  try {
    const url = new URL(value)
    return !url.username && !url.password && !value.includes('#') &&
      (url.protocol === 'https:' || loopback.test(url.origin))
  } catch { return false }
}

function configuredClients(config) {
  const clients = new Map()
  if (!config) return clients
  try {
    const rows = JSON.parse(config)
    if (!Array.isArray(rows)) throw new Error()
    for (const row of rows) {
      const { id, name, redirectUris, scopes: allowed = scopes } = row
      if (typeof id !== 'string' || !clientIdPattern.test(id) || clients.has(id) ||
        typeof name !== 'string' || !name.trim() || name.length > 100 ||
        !Array.isArray(redirectUris) || !redirectUris.length || !redirectUris.every(redirectValid) ||
        !Array.isArray(allowed) || !allowed.length || !allowed.every(scope => scopes.includes(scope))) throw new Error()
      clients.set(id, { id, name: name.trim(), redirectUris: unique(redirectUris), scopes: unique(allowed) })
    }
    return clients
  } catch {
    throw new Error('NEWSSPY_OAUTH_CLIENTS 必须是包含 id、name、redirectUris 和可选 scopes 的 JSON 数组。')
  }
}

function requestOrigin(req, configured) {
  if (configured) return configured
  const candidate = 'http://' + (req.get('Host') ?? '').toLowerCase()
  return loopback.test(candidate) ? candidate : null
}

function authorizationRequest(input, findClient, origin) {
  const client = findClient(input.client_id)
  if (!client || !client.redirectUris.includes(input.redirect_uri)) return null
  if (input.response_type !== 'code' || input.code_challenge_method !== 'S256' ||
      typeof input.code_challenge !== 'string' || !opaquePattern.test(input.code_challenge) ||
      typeof input.state !== 'string' || !input.state || input.state.length > 512 ||
      typeof input.scope !== 'string' || input.scope.length > 100) return null
  const resource = input.resource ?? null
  if ((resource !== null && resource !== origin + '/mcp') || (client.mcpOnly && !resource)) return null
  const requested = unique(input.scope.trim().split(/\s+/))
  if (!requested.every(scope => client.scopes.includes(scope))) return null
  return {
    clientId: client.id, redirectUri: input.redirect_uri, state: input.state,
    challenge: input.code_challenge, scopes: requested, resource,
  }
}

export function createOpenPlatform(oauth, publicOrigin, config = process.env.NEWSSPY_OAUTH_CLIENTS) {
  const clients = configuredClients(config)
  const findClient = id => {
    if (typeof id !== 'string' || !clientIdPattern.test(id)) return null
    if (clients.has(id)) return clients.get(id)
    const client = oauth.mcpClient(id)
    return client && { ...client, scopes }
  }
  const form = express.urlencoded({ extended: false, limit: '8kb', parameterLimit: 12 })
  const invalidGrant = res => oauthError(res, 400, 'invalid_grant')
  const allowed = (grant, client) => grant.scopes.every(scope => client.scopes.includes(scope))
  function access(req, resource) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.get('Authorization') ?? '')?.[1]
    const grant = token && oauth.access(token, Date.now())
    const client = grant && findClient(grant.clientId)
    return client && grant.resource === resource && allowed(grant, client) ? grant : null
  }

  function publicRoutes(app) {
    app.get('/oauth/authorize', (_req, res, next) => { noStore(res); next() })
    installMcpRoutes(app, { originFor: req => requestOrigin(req, publicOrigin), access, secret: oauth.cursorSecret, scopes })
    app.get('/.well-known/oauth-authorization-server', (req, res) => {
      const origin = requestOrigin(req, publicOrigin)
      if (!origin) return oauthError(res, 400, 'invalid_request')
      res.json({
        issuer: origin, authorization_endpoint: origin + '/oauth/authorize', token_endpoint: origin + '/oauth/token',
        registration_endpoint: origin + '/oauth/register',
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
        scopes_supported: scopes, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
      })
    })
    app.post('/oauth/register', (_req, res, next) => { noStore(res); next() }, express.json({ limit: '8kb' }), (req, res) => {
      if (!requestOrigin(req, publicOrigin) || !req.is('application/json')) return oauthError(res, 400, 'invalid_client_metadata')
      const { client_name, redirect_uris, token_endpoint_auth_method = 'none', grant_types, response_types, scope } = req.body ?? {}
      if (typeof client_name !== 'string' || !client_name.trim() || client_name.length > 100 ||
          !Array.isArray(redirect_uris) || !redirect_uris.length || redirect_uris.length > 5 ||
          !redirect_uris.every(redirectValid) || token_endpoint_auth_method !== 'none' ||
          (grant_types !== undefined && (!Array.isArray(grant_types) || !grant_types.includes('authorization_code') ||
            !grant_types.every(type => ['authorization_code', 'refresh_token'].includes(type)))) ||
          (response_types !== undefined && (!Array.isArray(response_types) || response_types.length !== 1 || response_types[0] !== 'code')) ||
          (scope !== undefined && (typeof scope !== 'string' || !scope.trim().split(/\s+/).every(value => scopes.includes(value))))) {
        return oauthError(res, 400, 'invalid_client_metadata')
      }
      const redirects = unique(redirect_uris).sort()
      const client = oauth.registerMcpClient(client_name.trim(), redirects, Date.now())
      if (!client) return oauthError(res.set('Retry-After', '60'), 429, 'registration_limit')
      return res.status(201).json({
        client_id: client.id, client_id_issued_at: Math.floor(client.created_at / 1000), client_name: client_name.trim(),
        redirect_uris: redirects, token_endpoint_auth_method: 'none', scope: scopes.join(' '),
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      })
    }, (error, _req, res, next) => error.status && error.status < 500
      ? oauthError(res, error.status, 'invalid_client_metadata') : next(error))
    app.post('/oauth/token', (_req, res, next) => { noStore(res); next() }, form, (req, res) => {
      if (!req.is('application/x-www-form-urlencoded') || !requestOrigin(req, publicOrigin)) return oauthError(res, 400, 'invalid_request')
      const { grant_type, client_id, code, code_verifier, redirect_uri, refresh_token, scope, resource = null } = req.body ?? {}
      if (grant_type !== 'authorization_code' && grant_type !== 'refresh_token') return oauthError(res, 400, 'unsupported_grant_type')
      const client = findClient(client_id)
      if (!client) return oauthError(res, 400, 'invalid_client')
      if ((resource !== null && resource !== requestOrigin(req, publicOrigin) + '/mcp') || (client.mcpOnly && !resource)) {
        return oauthError(res, 400, 'invalid_target')
      }
      const now = Date.now()
      if (grant_type === 'refresh_token') {
        if (typeof refresh_token !== 'string' || !opaquePattern.test(refresh_token)) return invalidGrant(res)
        if (scope !== undefined && (typeof scope !== 'string' || !scope.trim() || scope.length > 100)) {
          return oauthError(res, 400, 'invalid_scope')
        }
        const requested = scope === undefined ? null : unique(scope.trim().split(/\s+/))
        const result = oauth.refresh(refresh_token, client.id, client.scopes, requested, resource, now)
        if (result?.error) return oauthError(res, 400, result.error)
        return result ? res.json(result) : invalidGrant(res)
      }
      if (typeof code !== 'string' || !opaquePattern.test(code) || typeof code_verifier !== 'string' ||
          !verifierPattern.test(code_verifier) || !client.redirectUris.includes(redirect_uri)) return invalidGrant(res)
      const challenge = createHash('sha256').update(code_verifier).digest('base64url')
      const result = oauth.exchange(code, request => request.clientId === client.id && request.redirectUri === redirect_uri &&
        (request.resource ?? null) === resource && allowed(request, client) && same(challenge, request.challenge), now)
      return result ? res.json(result) : invalidGrant(res)
    }, (error, _req, res, next) => {
      if (!error.status || error.status >= 500) return next(error)
      return oauthError(res, error.status, 'invalid_request')
    })

    app.get(['/api/v1/news{/:id}', '/api/v1/events{/:id}'], async (req, res) => {
      noStore(res)
      const origin = requestOrigin(req, publicOrigin)
      if (!origin) return oauthError(res, 400, 'invalid_request')
      const kind = req.path.split('/')[3]
      const scope = kind + ':read'
      const now = Date.now()
      const activeGrant = () => access(req, null)
      const unauthorized = () => oauthError(res.set('WWW-Authenticate', 'Bearer realm="NewsSPY", error="invalid_token"'), 401, 'invalid_token')
      const grant = activeGrant()
      if (!grant) return unauthorized()
      if (!grant.scopes.includes(scope)) return oauthError(res.set('WWW-Authenticate', `Bearer realm="NewsSPY", error="insufficient_scope", scope="${scope}"`), 403, 'insufficient_scope')
      const data = await openData({ kind, id: req.params.id, params: req.query, origin, now, secret: oauth.cursorSecret, grantId: grant.id })
      if (!activeGrant()) return unauthorized()
      return data === null ? oauthError(res, 404, 'not_found') : res.json(data)
    })
  }

  function sessionRoutes(app, sessionToken) {
    app.get('/api/oauth/authorize', (req, res) => {
      noStore(res)
      const origin = requestOrigin(req, publicOrigin)
      const request = origin && authorizationRequest(req.query, findClient, origin)
      if (!request) return oauthError(res, 400, '授权参数无效或应用未登记。')
      const { id, name, mcpOnly } = findClient(request.clientId)
      const transaction = oauth.request(res.locals.user.id, sessionToken(req), request, Date.now())
      const client = mcpOnly ? { id, name, redirectOrigin: new URL(request.redirectUri).origin } : { id, name }
      return res.json({ client, scopes: request.scopes, transaction })
    })
    app.post('/api/oauth/authorize', (req, res) => {
      noStore(res)
      const { transaction, approve, scopes: selected } = req.body ?? {}
      if (typeof transaction !== 'string' || !opaquePattern.test(transaction) || typeof approve !== 'boolean') {
        return oauthError(res, 400, '授权请求无效。')
      }
      const resolve = request => {
        const client = findClient(request.clientId)
        if (!client || !client.redirectUris.includes(request.redirectUri) || !allowed(request, client)) {
          throw Object.assign(new Error('应用登记已变更，请重新发起授权。'), { status: 400 })
        }
        if (!approve) return null
        const approvedScopes = selected === undefined ? request.scopes : selected
        if (!Array.isArray(approvedScopes) || !approvedScopes.length ||
            !approvedScopes.every(scope => request.scopes.includes(scope))) {
          throw Object.assign(new Error('请选择当前应用申请的权限。'), { status: 400 })
        }
        return unique(approvedScopes)
      }
      const result = oauth.consent(transaction, res.locals.user.id, sessionToken(req), resolve, Date.now())
      if (!result) return oauthError(res, 400, '授权请求已过期，请重新发起。')
      const destination = new URL(result.request.redirectUri)
      destination.searchParams.delete('code')
      destination.searchParams.delete('error')
      destination.searchParams.set('state', result.request.state)
      if (result.code) destination.searchParams.set('code', result.code)
      else destination.searchParams.set('error', 'access_denied')
      return res.json({ redirectTo: destination.href })
    })
    app.get('/api/oauth/grants', (_req, res) => {
      const grants = oauth.grants(res.locals.user.id, Date.now()).map(row => ({
        id: row.id, clientId: row.client_id, clientName: findClient(row.client_id)?.name ?? row.client_id,
        scopes: row.scopes.split(' '), createdAt: new Date(row.created_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(),
      }))
      res.json({ grants })
    })
    app.delete('/api/oauth/grants/:id', (req, res) => {
      const id = req.params.id
      if (!opaquePattern.test(id) || !oauth.revoke(res.locals.user.id, id)) return oauthError(res, 404, '授权不存在。')
      return res.sendStatus(204)
    })
  }

  return { publicRoutes, sessionRoutes }
}
