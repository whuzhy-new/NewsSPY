import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import test, { after, mock } from 'node:test'
import { fileURLToPath } from 'node:url'
import { credentials, eventIds, newsId, startFixture } from './fixtures/open-platform.mjs'

const now = Math.floor(Date.now() / 60_000) * 60_000
const hour = 3_600_000
const day = 24 * hour
const time = milliseconds => new Date(milliseconds).toISOString()
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const callback = `http://127.0.0.1:${socket.address().port}/callback`
await new Promise(resolve => socket.close(resolve))
const clientId = 'test-client'
mock.timers.enable({ apis: ['Date'], now })
const fixture = await startFixture({ now, redirectUris: [callback] })
const base = fixture.origin
after(async () => {
  mock.timers.reset()
  await fixture.close()
})

function request(route, { method = 'GET', cookie, token, json, form } = {}) {
  const headers = { Accept: 'application/json' }
  if (cookie) headers.Cookie = cookie
  if (token) headers.Authorization = `Bearer ${token}`
  if (method !== 'GET') headers.Origin = base
  if (json !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(new URL(route, base), {
    method, headers, redirect: 'manual',
    body: json === undefined ? form === undefined ? undefined : new URLSearchParams(form) : JSON.stringify(json),
  })
}

async function expect(response, status) {
  assert.equal(response.status, status, new URL(response.url).pathname)
  if (status !== 204) return response.json()
}

async function login(account) {
  const response = await request('/api/auth/login', { method: 'POST', json: account })
  await expect(response, 200)
  return response.headers.get('Set-Cookie').split(';', 1)[0]
}

const reader = await login(credentials.reader)
const other = await login(credentials.other)

function authorization(scope, overrides = {}) {
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(24).toString('base64url')
  const params = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: callback, scope, state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...overrides,
  })
  return { route: `/api/oauth/authorize?${params}`, verifier, state }
}

async function consent(scope, options = {}) {
  const { route, state, verifier } = authorization(scope)
  const cookie = options.cookie ?? reader
  const preview = await expect(await request(route, { cookie }), 200)
  assert.deepEqual(preview.client, { id: clientId, name: '测试 Agent' })
  assert.deepEqual([...preview.scopes].sort(), scope.split(' ').sort())
  assert.ok(preview.transaction)
  const response = await expect(await request('/api/oauth/authorize', {
    method: 'POST', cookie,
    json: { transaction: preview.transaction, approve: options.approve ?? true, scopes: options.scopes },
  }), 200)
  const url = new URL(response.redirectTo)
  assert.equal(url.origin + url.pathname, callback)
  assert.equal(url.searchParams.get('state'), state)
  return { code: url.searchParams.get('code'), error: url.searchParams.get('error'), verifier }
}

function exchange(code, verifier) {
  return request('/oauth/token', {
    method: 'POST',
    form: { grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: callback, code_verifier: verifier },
  })
}

function refresh(token) {
  return request('/oauth/token', {
    method: 'POST',
    form: { grant_type: 'refresh_token', client_id: clientId, refresh_token: token },
  })
}

async function authorize(scope, options) {
  const { code, verifier } = await consent(scope, options)
  assert.ok(code)
  const response = await exchange(code, verifier)
  assert.match(response.headers.get('Cache-Control') ?? '', /no-store/i)
  const tokens = await expect(response, 200)
  assert.equal(tokens.token_type, 'Bearer')
  assert.ok(tokens.access_token && tokens.refresh_token && tokens.expires_in > 0)
  assert.deepEqual(tokens.scope.split(' ').sort(), [...(options?.scopes ?? scope.split(' '))].sort())
  return tokens
}

test('OAuth consent requires login, enforces PKCE and honors denial and scope selection', async () => {
  const metadata = await expect(await request('/.well-known/oauth-authorization-server'), 200)
  assert.equal(metadata.issuer, base)
  assert.equal(metadata.authorization_endpoint, `${base}/oauth/authorize`)
  assert.equal(metadata.token_endpoint, `${base}/oauth/token`)
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256'])

  const { route } = authorization('news:read')
  await expect(await request(route), 401)
  await expect(await request(authorization('news:read', { code_challenge_method: 'plain' }).route, { cookie: reader }), 400)
  await expect(await request(authorization('news:read', { redirect_uri: new URL('/alternate', callback).href }).route, { cookie: reader }), 400)
  await expect(await request(authorization('admin:write').route, { cookie: reader }), 400)

  const preview = await expect(await request(route, { cookie: reader }), 200)
  await expect(await request('/api/oauth/authorize', {
    method: 'POST', cookie: other, json: { transaction: preview.transaction, approve: true, scopes: ['news:read'] },
  }), 400)
  await expect(await request('/api/oauth/authorize', {
    method: 'POST', cookie: reader, json: { transaction: preview.transaction, approve: true, scopes: ['events:read'] },
  }), 400)

  const denied = await consent('news:read', { approve: false })
  assert.equal(denied.error, 'access_denied')
  assert.equal(denied.code, null)

  const { code } = await consent('news:read')
  const rejected = await expect(await exchange(code, randomBytes(32).toString('base64url')), 400)
  assert.equal(rejected.error, 'invalid_grant')
  const valid = await consent('news:read')
  await expect(await exchange(valid.code, valid.verifier), 200)
  await expect(await exchange(valid.code, valid.verifier), 400)

  const selection = await authorize('news:read events:read', { scopes: ['events:read'] })
  await expect(await request('/api/v1/events', { token: selection.access_token }), 200)
  await expect(await request('/api/v1/news', { token: selection.access_token }), 403)
})

test('news listing applies filters and stable pagination, and enforces the exact seven-day boundary', async () => {
  await expect(await request('/api/v1/news'), 401)
  await expect(await request('/api/v1/news', { cookie: reader }), 401)
  const { access_token: token } = await authorize('news:read')
  await expect(await request('/api/v1/events', { token }), 403)
  await expect(await request('/api/bootstrap', { token }), 401)

  const query = new URLSearchParams({ q: '九合一选举', category: 'taiwan', media: '中央社', limit: '2' })
  const first = await expect(await request(`/api/v1/news?${query}`, { token }), 200)
  assert.equal(first.items.length, 2)
  assert.ok(first.nextCursor)
  query.set('cursor', first.nextCursor)
  const second = await expect(await request(`/api/v1/news?${query}`, { token }), 200)
  assert.equal(first.asOf, second.asOf)
  assert.equal(second.nextCursor, null)
  const items = [...first.items, ...second.items]
  assert.deepEqual(items.map(item => item.id), [newsId('lead'), ...[newsId('tie-a'), newsId('tie-b')].sort(), newsId('boundary')])
  assert.ok(items.every(item => item.media === '中央社' && item.categories.includes('taiwan') && item.title.includes('九合一选举')))
  assert.ok(items.every(item => Date.parse(item.publishedAt) >= now - 7 * day && Date.parse(item.publishedAt) <= now))

  mock.timers.setTime(now + 1000)
  try {
    const later = await expect(await request(`/api/v1/news?${query}`, { token }), 200)
    assert.equal(first.asOf, later.asOf)
    assert.deepEqual(later.items, second.items.filter(item => item.id !== newsId('boundary')))
  } finally {
    mock.timers.setTime(now)
  }
  const changedFilter = new URLSearchParams(query)
  changedFilter.set('media', '联合报')
  await expect(await request(`/api/v1/news?${changedFilter}`, { token }), 400)

  const interval = new URLSearchParams({ from: time(now - 2 * hour), to: time(now - 2 * hour) })
  const narrowed = await expect(await request(`/api/v1/news?${interval}`, { token }), 200)
  assert.deepEqual(narrowed.items.map(item => item.id), [newsId('tie-a'), newsId('tie-b')].sort())
  const detail = await expect(await request(`/api/v1/news/${newsId('lead')}`, { token }), 200)
  assert.equal(detail.title, '九合一选举举行辩论')
  assert.ok(detail.summary.includes(detail.title))
  assert.equal(detail.originalUrl, 'https://example.org/reports/lead')
  assert.equal(new URL(detail.url, base).pathname, `/news/${newsId('lead')}`)
  await expect(await request(`/api/v1/news/${newsId('boundary')}`, { token }), 200)
  await expect(await request(`/api/v1/news/${newsId('expired')}`, { token }), 404)
  await expect(await request(`/api/v1/news/${newsId('future')}`, { token }), 404)
  const empty = await expect(await request(`/api/v1/news?q=${encodeURIComponent('不存在的报道')}`, { token }), 200)
  assert.deepEqual(empty.items, [])
  assert.equal(empty.nextCursor, null)
  await expect(await request('/api/v1/news?category=unknown', { token }), 400)
  const reversed = new URLSearchParams({ from: time(now - hour), to: time(now - 2 * hour) })
  await expect(await request(`/api/v1/news?${reversed}`, { token }), 400)
})

test('events-only access can search recent developments and cite eligible reports', async () => {
  const { access_token: token } = await authorize('events:read')
  const query = new URLSearchParams({ q: '九合一选举', category: 'taiwan', from: time(now - 3 * day), limit: '2' })
  const first = await expect(await request(`/api/v1/events?${query}`, { token }), 200)
  assert.ok(first.nextCursor)
  query.set('cursor', first.nextCursor)
  const second = await expect(await request(`/api/v1/events?${query}`, { token }), 200)
  assert.equal(first.asOf, second.asOf)
  assert.equal(second.nextCursor, null)
  assert.deepEqual([...first.items, ...second.items].map(item => item.id), [eventIds.headline, eventIds.briefing, eventIds.fallback])
  const event = await expect(await request(`/api/v1/events/${eventIds.headline}`, { token }), 200)
  assert.equal(event.title, '新北市长选举辩论结束')
  assert.ok(event.summary.includes(event.title))
  assert.equal(new URL(event.url, base).pathname, `/events/${eventIds.headline}`)
  assert.deepEqual(event.reports.map(report => report.id), [newsId('lead')])
  assert.equal(event.reports[0].media, '中央社')
  assert.equal(event.reports[0].originalUrl, 'https://example.org/reports/lead')
  assert.equal(new URL(event.reports[0].url, base).pathname, `/news/${newsId('lead')}`)
  assert.ok(!Object.hasOwn(event.reports[0], 'summary'))
  await expect(await request(`/api/v1/news/${newsId('lead')}`, { token }), 403)
  await expect(await request(`/api/v1/events/${eventIds.boundary}`, { token }), 200)
  await expect(await request(`/api/v1/events/${eventIds.expired}`, { token }), 404)
})

test('grant management revokes access and refresh tokens immediately', async () => {
  const tokens = await authorize('news:read events:read', { cookie: other })
  const rotated = await expect(await refresh(tokens.refresh_token), 200)
  assert.notEqual(rotated.refresh_token, tokens.refresh_token)
  assert.deepEqual(rotated.scope.split(' ').sort(), ['events:read', 'news:read'])
  await expect(await request('/api/v1/news', { token: rotated.access_token }), 200)
  const { grants } = await expect(await request('/api/oauth/grants', { cookie: other }), 200)
  assert.equal(grants.length, 1)
  assert.equal(grants[0].clientId, clientId)
  assert.equal(grants[0].clientName, '测试 Agent')
  assert.deepEqual([...grants[0].scopes].sort(), ['events:read', 'news:read'])
  const target = `/api/oauth/grants/${grants[0].id}`
  await expect(await request(target, { method: 'DELETE', cookie: reader }), 404)
  await expect(await request('/api/v1/news', { token: rotated.access_token }), 200)
  await expect(await request(target, { method: 'DELETE', cookie: other }), 204)
  await expect(await request('/api/v1/news', { token: tokens.access_token }), 401)
  await expect(await request('/api/v1/events', { token: rotated.access_token }), 401)
  await expect(await refresh(rotated.refresh_token), 400)
  await expect(await refresh(tokens.refresh_token), 400)
  assert.deepEqual(await expect(await request('/api/oauth/grants', { cookie: other }), 200), { grants: [] })
  const again = await authorize('events:read', { cookie: other })
  await expect(await request('/api/v1/events', { token: again.access_token }), 200)
  await expect(await request('/api/v1/news', { token: again.access_token }), 403)
})

test('expired access token stops working and refresh issues a new one', async () => {
  const tokens = await authorize('news:read')
  mock.timers.setTime(now + tokens.expires_in * 1000 + 1)
  try {
    await expect(await request('/api/v1/news', { token: tokens.access_token }), 401)
    const next = await expect(await refresh(tokens.refresh_token), 200)
    await expect(await request('/api/v1/news', { token: next.access_token }), 200)
  } finally {
    mock.timers.setTime(now)
  }
})

test('the example Agent authorizes on loopback and reads multiple pages with source links', { timeout: 10_000 }, async t => {
  const script = fileURLToPath(new URL('../scripts/news-agent.mjs', import.meta.url))
  const agent = spawn(process.execPath, [
    script, '--origin', base, '--client', clientId, '--callback', callback,
    '--resource', 'events', '--category', 'taiwan', '--query', '九合一', '--days', '3', '--limit', '2',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const lines = createInterface({ input: agent.stderr })
  const stopped = once(agent, 'close')
  t.after(() => {
    lines.close()
    if (agent.exitCode === null) agent.kill()
  })
  let stdout = ''
  agent.stdout.setEncoding('utf8').on('data', data => { stdout += data })
  const address = await Promise.race([
    once(lines, 'line').then(([line]) => line),
    stopped.then(() => { throw new Error('示例 Agent 未启动授权。') }),
  ])
  const authorizationPage = new URL(address)
  assert.equal(authorizationPage.origin, base)
  assert.equal(authorizationPage.pathname, '/oauth/authorize')
  const preview = await expect(await request(`/api/oauth/authorize${authorizationPage.search}`, { cookie: reader }), 200)
  const approval = await expect(await request('/api/oauth/authorize', {
    method: 'POST', cookie: reader,
    json: { transaction: preview.transaction, approve: true, scopes: ['events:read'] },
  }), 200)
  const returnUrl = new URL(approval.redirectTo)
  assert.equal(returnUrl.origin + returnUrl.pathname, callback)
  const returned = await fetch(returnUrl, { redirect: 'error' })
  assert.equal(returned.status, 200)
  assert.match(await returned.text(), /授权完成/)
  const [exitCode] = await stopped
  assert.equal(exitCode, 0)
  const result = JSON.parse(stdout)
  assert.deepEqual(result.items.map(event => event.id), [eventIds.headline, eventIds.briefing, eventIds.fallback])
  assert.ok(result.items.every(event => event.reports.length && event.reports.every(report => report.originalUrl.startsWith('https://example.org/'))))
})

test('Streamable HTTP client discovers, registers, authorizes and queries scoped tools', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const { UnauthorizedError } = await import('@modelcontextprotocol/sdk/client/auth.js')
  const endpoint = new URL('/mcp', base)
  const initial = await fetch(endpoint)
  assert.equal(initial.status, 401)
  assert.match(initial.headers.get('www-authenticate'), /oauth-protected-resource\/mcp/)
  const legacy = await authorize('news:read')
  assert.equal((await fetch(endpoint, { headers: { Authorization: `Bearer ${legacy.access_token}` } })).status, 401)

  let credentials, tokens, authorizeUrl, verifier
  const state = randomBytes(24).toString('base64url')
  const provider = {
    redirectUrl: callback,
    clientMetadata: { redirect_uris: [callback], token_endpoint_auth_method: 'none', client_name: 'NewsSPY MCP test' },
    clientInformation: () => credentials,
    saveClientInformation: value => { credentials = value },
    tokens: () => tokens,
    saveTokens: value => { tokens = value },
    redirectToAuthorization: value => { authorizeUrl = value },
    saveCodeVerifier: value => { verifier = value },
    codeVerifier: () => verifier,
    state: () => state,
  }
  const transport = new StreamableHTTPClientTransport(endpoint, { authProvider: provider })
  const client = new Client({ name: 'news-tool-test', version: '1.0.0' })
  try {
    await assert.rejects(client.connect(transport), UnauthorizedError)
    assert.ok(credentials.client_id.startsWith('mcp-'))
    assert.equal(authorizeUrl.searchParams.get('resource'), endpoint.href)
    const preview = await expect(await request(`/api/oauth/authorize${authorizeUrl.search}`, { cookie: reader }), 200)
    assert.equal(preview.client.redirectOrigin, new URL(callback).origin)
    const approval = await expect(await request('/api/oauth/authorize', { method: 'POST', cookie: reader,
      json: { transaction: preview.transaction, approve: true, scopes: ['events:read'] },
    }), 200)
    const resultUrl = new URL(approval.redirectTo)
    assert.equal(resultUrl.searchParams.get('state'), state)
    await transport.finishAuth(resultUrl.searchParams.get('code'))
    const authenticated = new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } })
    await client.connect(authenticated)
    const listed = await client.listTools()
    assert.deepEqual(listed.tools.map(tool => tool.name).sort(), ['get_event', 'get_news', 'search_events', 'search_news'])
    const first = await client.callTool({ name: 'search_events', arguments: { q: '九合一选举', category: 'taiwan', limit: 2 } })
    assert.equal(first.structuredContent.items.length, 2)
    assert.ok(first.structuredContent.nextCursor)
    const second = await client.callTool({ name: 'search_events', arguments: {
      q: '九合一选举', category: 'taiwan', limit: 2, cursor: first.structuredContent.nextCursor,
    } })
    assert.ok(second.structuredContent.items.every(item => !first.structuredContent.items.some(prior => prior.id === item.id)))
    const detail = await client.callTool({ name: 'get_event', arguments: { id: eventIds.headline } })
    assert.equal(detail.structuredContent.reports[0].originalUrl, 'https://example.org/reports/lead')
    const blocked = await client.callTool({ name: 'search_news' })
    assert.equal(blocked.isError, true)
    assert.equal(JSON.parse(blocked.content[0].text).error, 'insufficient_scope')
    await expect(await request('/api/v1/events', { token: tokens.access_token }), 401)
    const { grants } = await expect(await request('/api/oauth/grants', { cookie: reader }), 200)
    const grant = grants.find(item => item.clientId === credentials.client_id)
    await expect(await request(`/api/oauth/grants/${grant.id}`, { method: 'DELETE', cookie: reader }), 204)
    await assert.rejects(client.listTools(), /invalid_token/)
    const rotated = await request('/oauth/token', { method: 'POST', form: {
      grant_type: 'refresh_token', client_id: credentials.client_id, refresh_token: tokens.refresh_token, resource: endpoint.href,
    } })
    assert.equal(rotated.status, 400)
  } finally { await client.close() }
})

test('a news-only MCP grant can query news, follows the seven-day boundary, and refreshes for the same resource', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const resource = base + '/mcp'
  const { route, verifier } = authorization('news:read', { resource })
  const preview = await expect(await request(route, { cookie: reader }), 200)
  const approval = await expect(await request('/api/oauth/authorize', {
    method: 'POST', cookie: reader, json: { transaction: preview.transaction, approve: true },
  }), 200)
  const form = { grant_type: 'authorization_code', client_id: clientId,
    code: new URL(approval.redirectTo).searchParams.get('code'), redirect_uri: callback, code_verifier: verifier }
  await expect(await request('/oauth/token', { method: 'POST', form }), 400)
  const tokens = await expect(await request('/oauth/token', { method: 'POST', form: { ...form, resource } }), 200)
  const refreshForm = { grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token }
  await expect(await request('/oauth/token', { method: 'POST', form: refreshForm }), 400)
  const renewed = await expect(await request('/oauth/token', { method: 'POST', form: { ...refreshForm, resource } }), 200)
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${renewed.access_token}` } },
  })
  const client = new Client({ name: 'news-only-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const results = await client.callTool({ name: 'search_news', arguments: { category: 'taiwan', media: '中央社', q: '九合一' } })
    assert.ok(results.structuredContent.items.some(item => item.id === newsId('boundary')))
    assert.ok(!results.structuredContent.items.some(item => item.id === newsId('expired')))
    const article = await client.callTool({ name: 'get_news', arguments: { id: newsId('lead') } })
    assert.equal(article.structuredContent.originalUrl, 'https://example.org/reports/lead')
    const blocked = await client.callTool({ name: 'get_event', arguments: { id: eventIds.headline } })
    assert.equal(blocked.isError, true)
  } finally { await client.close() }
})
