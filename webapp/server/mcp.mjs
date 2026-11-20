import express from 'express'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { openData } from './open-data.mjs'

const listFields = {
  q: z.string().max(200).optional().describe('关键词，空格分隔时全部匹配'),
  category: z.enum(['global', 'china', 'taiwan', 'finance', 'ai']).optional(),
  from: z.string().max(40).optional().describe('起始时间，ISO 8601'),
  to: z.string().max(40).optional().describe('结束时间，ISO 8601'),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().max(2500).optional(),
}
const idField = { id: z.string().min(1).max(128) }

function content(value, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError } : { structuredContent: value }) }
}

function makeServer({ origin, req, access, secret }) {
  const server = new McpServer({ name: 'newsspy', version: '1.0.0' })
  const resource = origin + '/mcp'
  function add(name, description, kind, inputSchema, detail = false) {
    const scope = kind + ':read'
    server.registerTool(name, {
      description, inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async input => {
      const grant = access(req, resource)
      if (!grant) return content({ error: 'invalid_token', message: '授权已失效，请重新连接 NewsSPY。' }, true)
      if (!grant.scopes.includes(scope)) return content({ error: 'insufficient_scope', scope }, true)
      const params = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, String(value)]))
      try {
        const result = await openData({ kind, id: detail ? input.id : undefined, params, origin, now: Date.now(), secret, grantId: grant.id })
        if (!access(req, resource)) return content({ error: 'invalid_token', message: '授权已失效，请重新连接 NewsSPY。' }, true)
        return result ? content(result) : content({ error: 'not_found', message: '这条记录不在当前七天窗口内或不存在。' }, true)
      } catch (error) {
        if (error.status === 400) return content({ error: 'invalid_request', message: error.message }, true)
        console.error('NewsSPY MCP 查询失败', error.message)
        return content({ error: 'server_error', message: '查询暂时不可用，请稍后重试。' }, true)
      }
    })
  }
  add('search_news', '检索最近七天的新闻，返回标题、摘要、来源、发布时间及原文链接。', 'news', {
    ...listFields, media: z.string().max(120).optional(),
  })
  add('get_news', '按 ID 查询最近七天的新闻详情。', 'news', idField, true)
  add('search_events', '检索最近七天有进展的事件，返回最新进展和关联报道。', 'events', listFields)
  add('get_event', '按 ID 查询事件进展和近七天的关联报道。', 'events', idField, true)
  return server
}

export function installMcpRoutes(app, { originFor, access, secret, scopes }) {
  const metadataPath = '/.well-known/oauth-protected-resource/mcp'
  app.get([metadataPath, '/.well-known/oauth-protected-resource'], (req, res) => {
    const origin = originFor(req)
    if (!origin) return res.sendStatus(400)
    return res.json({ resource: origin + '/mcp', authorization_servers: [origin],
      scopes_supported: scopes, bearer_methods_supported: ['header'], resource_name: 'NewsSPY' })
  })

  const requireGrant = (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const origin = originFor(req)
    const browserOrigin = req.get('Origin')
    if (!origin || (browserOrigin && browserOrigin !== origin)) return res.sendStatus(403)
    if (!access(req, origin + '/mcp')) {
      const error = req.get('Authorization') ? ', error="invalid_token"' : ''
      return res.set('WWW-Authenticate', `Bearer resource_metadata="${origin}${metadataPath}", scope="${scopes.join(' ')}"${error}`)
        .status(401).json({ error: 'invalid_token' })
    }
    res.locals.mcpOrigin = origin
    return next()
  }

  app.post('/mcp', requireGrant, express.json({ limit: '64kb' }), async (req, res) => {
    const server = makeServer({ origin: res.locals.mcpOrigin, req, access, secret })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.once('close', () => { void server.close().catch(() => {}) })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  })
  app.all('/mcp', requireGrant, (_req, res) => res.set('Allow', 'POST').status(405)
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null }))
}
