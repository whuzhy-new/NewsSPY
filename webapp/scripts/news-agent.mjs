import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'

function options() {
  const { values } = parseArgs({ options: {
    origin: { type: 'string', default: 'https://newsspy.octoai.cc' },
    client: { type: 'string', default: 'newsspy-agent-demo' },
    callback: { type: 'string', default: 'http://127.0.0.1:48579/callback' },
    resource: { type: 'string', default: 'events' },
    category: { type: 'string' }, query: { type: 'string' }, media: { type: 'string' },
    days: { type: 'string', default: '3' }, limit: { type: 'string', default: '30' },
  } })
  const origin = new URL(values.origin)
  if (origin.origin !== values.origin || (origin.protocol !== 'https:' &&
    !(origin.protocol === 'http:' && origin.hostname === '127.0.0.1'))) throw new Error('请使用 HTTPS 站点或本机测试地址。')
  const callback = new URL(values.callback)
  if (callback.protocol !== 'http:' || callback.hostname !== '127.0.0.1' ||
      !callback.port || callback.username || callback.password || callback.search || callback.hash) {
    throw new Error('回调须为已登记的 127.0.0.1 HTTP 地址，包含端口和路径。')
  }
  const days = Number(values.days)
  const limit = Number(values.limit)
  if (!['news', 'events'].includes(values.resource) || !Number.isInteger(days) || days < 1 || days > 7 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('资源须为 news 或 events，days 须为 1–7，limit 须为 1–100。')
  }
  return { ...values, origin: origin.origin, callback, days, limit }
}

async function authorize(config, verifier) {
  const state = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const authorization = new URL('/oauth/authorize', config.origin)
  authorization.search = new URLSearchParams({
    response_type: 'code', client_id: config.client, redirect_uri: config.callback.href,
    scope: config.resource === 'news' ? 'news:read' : 'events:read', state,
    code_challenge: challenge, code_challenge_method: 'S256',
  }).toString()
  let server, timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('授权已超时，请重新运行。')), 180_000)
      server = createServer((req, res) => {
        const url = new URL(req.url, config.callback.origin)
        if (req.method !== 'GET' || url.pathname !== config.callback.pathname) { res.writeHead(404).end(); return }
        const returned = Buffer.from(url.searchParams.get('state') ?? '')
        const expected = Buffer.from(state)
        if (returned.length !== expected.length || !timingSafeEqual(returned, expected)) { res.writeHead(400).end(); return }
        const code = url.searchParams.get('code')
        const declined = url.searchParams.get('error')
        res.writeHead(code && !declined ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          .end(code && !declined ? '授权完成，可以返回 Agent。' : '授权未完成，可以关闭此页面。')
        if (code && !declined) resolve(code)
        else reject(new Error('用户未授权。'))
      })
      server.once('error', reject)
      server.listen(Number(config.callback.port), '127.0.0.1', () => console.error(authorization.href))
    })
  } finally {
    clearTimeout(timer)
    server?.close()
  }
}

async function json(url, init) {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`NewsSPY 返回 HTTP ${response.status}。`)
  return response.json()
}

async function main() {
  const config = options()
  const verifier = randomBytes(32).toString('base64url')
  const code = await authorize(config, verifier)
  const tokens = await json(new URL('/oauth/token', config.origin), {
    method: 'POST', body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: config.client, code,
      redirect_uri: config.callback.href, code_verifier: verifier,
    }),
  })
  const url = new URL(`/api/v1/${config.resource}`, config.origin)
  url.searchParams.set('from', new Date(Date.now() - config.days * 86_400_000).toISOString())
  url.searchParams.set('limit', String(config.limit))
  if (config.category) url.searchParams.set('category', config.category)
  if (config.query) url.searchParams.set('q', config.query)
  if (config.media) url.searchParams.set('media', config.media)
  const items = []
  const seen = new Set()
  for (;;) {
    const page = await json(url, { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    items.push(...page.items)
    if (!page.nextCursor) break
    if (seen.has(page.nextCursor)) throw new Error('服务返回了重复的分页游标。')
    seen.add(page.nextCursor)
    url.searchParams.set('cursor', page.nextCursor)
  }
  console.log(JSON.stringify({ items }, null, 2))
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
