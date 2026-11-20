import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream'
import { constants, createGzip } from 'node:zlib'
import { navigationQuery, readingScope } from '../shared/reading-scope.mjs'
import { isReadingPreviewScope, renderReadingPreview } from './reading-preview.mjs'

const flag = '/* navigation-session */ false'
const fragmentedMarker = '<!-- newsspy-navigation:fragmented -->'
const criticalMarker = '<!-- newsspy-navigation:critical -->'
const readableMarker = '<!-- newsspy-navigation:readable -->'
const compactMarker = '<!-- newsspy-navigation:compact -->'
const previewMarker = '<!-- newsspy-navigation:preview -->'
const summaryMarker = '<!-- newsspy-navigation:summary -->'
const legacyMarker = '<!-- newsspy-navigation -->'

function applyCriticalStyles(head) {
  if (!head.includes('id="newsspy-critical-style"')) return head
  return head.replace(/<link rel="stylesheet" crossorigin href="(\/assets\/[\w.-]+\.css)">/, (_tag, href) => `
    <link rel="preload" as="style" crossorigin href="${href}">
    <script>
      window.__newsspyStyles = new Promise(resolve => {
        const load = (url, retry) => {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.crossOrigin = 'anonymous'
          link.media = 'print'
          link.href = url
          link.onload = () => { link.media = 'all'; resolve(true) }
          link.onerror = () => {
            link.remove()
            if (retry) load(url + '?retry=1', false)
            else resolve(false)
          }
          document.head.append(link)
        }
        load(${JSON.stringify(href)}, true)
      })
    </script>`).replace('id="newsspy-critical-style" media="not all"', 'id="newsspy-critical-style"')
}

export function createNavigationHandler(file, readSession) {
  return async (req, res) => {
    res.vary('Sec-Fetch-Mode')
    res.vary('Sec-Fetch-Dest')
    res.vary('Accept')
    if (req.method !== 'GET' || req.get('Sec-Fetch-Mode') !== 'navigate' ||
        req.get('Sec-Fetch-Dest') !== 'document' || !req.accepts('html')) {
      return res.set('Cache-Control', 'no-cache').sendFile(file)
    }
    const html = await readFile(file, 'utf8')
    const marker = [fragmentedMarker, criticalMarker, readableMarker, compactMarker, previewMarker, summaryMarker, legacyMarker].find(name => html.includes(name))
    if (!html.includes(flag) || !marker) {
      return res.set('Cache-Control', 'no-cache').type('html').send(html)
    }
    const query = req.originalUrl.slice(req.path.length)
    const scope = readingScope(req.path, query)
    let head = html.slice(0, html.indexOf(marker)).replace(flag, 'true')
    const hasSessionCookie = /(?:^|;\s*)newsspy_session=[a-f0-9]{64}(?:;|$)/.test(req.headers.cookie ?? '')
    const homeVersion = marker === fragmentedMarker && scope === 'home' && hasSessionCookie ? randomUUID() : undefined
    if (homeVersion) head = head.replace('/* home-version */ null', JSON.stringify(homeVersion))
    if (marker === criticalMarker || marker === fragmentedMarker) {
      const candidate = isReadingPreviewScope(scope) && hasSessionCookie
      head = candidate ? applyCriticalStyles(head) : head.replace(/<style id="newsspy-critical-style" media="not all">[\s\S]*?<\/style>/, '')
    }
    const tail = html.slice(html.indexOf(marker) + marker.length)
    res.vary('Cookie').vary('Accept-Encoding').set('Cache-Control', 'private, no-store').type('html')
    const gzip = req.acceptsEncodings('gzip', 'identity') === 'gzip'
      ? createGzip({ level: constants.Z_BEST_SPEED })
      : null
    if (gzip) {
      res.set('Content-Encoding', 'gzip')
      pipeline(gzip, res, error => {
        if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.warn('首屏响应压缩失败。', error.code)
      })
    }
    const stream = gzip ?? res
    // Start resource discovery before looking up the authorized data for this route.
    stream.write(head)
    if (gzip) await new Promise(resolve => gzip.flush(constants.Z_SYNC_FLUSH, resolve))
    if (res.destroyed) return
    try {
      const options = navigationQuery(scope, marker === fragmentedMarker)
      if (homeVersion) options.set('homeVersion', homeVersion)
      if (marker === legacyMarker) options.set('analysis', 'indexed')
      if ([previewMarker, compactMarker, readableMarker, criticalMarker, fragmentedMarker].includes(marker)) options.set('analysis', 'preview')
      if ([compactMarker, readableMarker, criticalMarker, fragmentedMarker].includes(marker)) options.set('cards', 'compact')
      const session = await readSession(req, Object.fromEntries(options))
      if (res.destroyed) return
      const json = JSON.stringify(session).replaceAll('<', '\\u003c')
      if ([readableMarker, criticalMarker, fragmentedMarker].includes(marker)) {
        const preview = renderReadingPreview(session, scope)
        if (preview) {
          stream.write(preview)
          if (gzip) await new Promise(resolve => gzip.flush(constants.Z_SYNC_FLUSH, resolve))
        }
      }
      stream.write(`<script id="newsspy-navigation" type="application/json">${json}</script>`)
    } catch (error) {
      console.warn('首屏会话读取失败，将通过会话接口重试。', error.code ?? error.status ?? error.name)
    }
    if (!res.destroyed) stream.end(tail)
  }
}
