import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import express from 'express'
import { serveBrotliAssets } from '../server/asset-encoding.mjs'

test('serve a negotiated Brotli sidecar and preserve uncompressed and legacy asset URLs', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'newsspy-assets-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const source = 'body { color: black; }'.repeat(200)
  await Promise.all([
    writeFile(join(directory, 'main-hashed.css'), source),
    writeFile(join(directory, 'main-hashed.css.br'), brotliCompressSync(source)),
    writeFile(join(directory, 'legacy-hashed.js'), 'export default true'),
  ])
  const app = express()
  app.use('/assets', serveBrotliAssets(directory), express.static(directory))
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))

  function request(file, encoding, method = 'GET') {
    return new Promise((resolve, reject) => {
      get(`http://127.0.0.1:${server.address().port}/assets/${file}`, {
        method, headers: { 'Accept-Encoding': encoding },
      }, response => {
        const buffers = []
        response.on('data', chunk => buffers.push(chunk))
        response.on('error', reject)
        response.on('end', () => resolve({ statusCode: response.statusCode, headers: response.headers, body: Buffer.concat(buffers) }))
      }).on('error', reject)
    })
  }

  const compressed = await request('main-hashed.css', 'br, gzip')
  assert.equal(compressed.statusCode, 200)
  assert.equal(compressed.headers['content-encoding'], 'br')
  assert.match(compressed.headers['content-type'], /^text\/css/)
  assert.match(compressed.headers.vary, /Accept-Encoding/i)
  assert.match(compressed.headers['cache-control'], /immutable/)
  assert.equal(brotliDecompressSync(compressed.body).toString(), source)
  const head = await request('main-hashed.css', 'br', 'HEAD')
  assert.equal(head.headers['content-length'], compressed.headers['content-length'])
  assert.equal(head.body.length, 0)
  const identity = await request('main-hashed.css', 'gzip, br;q=0')
  assert.equal(identity.headers['content-encoding'], undefined)
  assert.match(identity.headers.vary, /Accept-Encoding/i)
  assert.notEqual(identity.headers.etag, compressed.headers.etag)
  assert.equal(identity.body.toString(), source)
  const legacy = await request('legacy-hashed.js', 'br')
  assert.equal(legacy.statusCode, 200)
  assert.equal(legacy.headers['content-encoding'], undefined)
  assert.equal(legacy.body.toString(), 'export default true')
})
