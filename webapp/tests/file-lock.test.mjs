import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { withFileLock } from '../server/file-lock.mjs'

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'newsspy-lock-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const target = path.join(directory, 'news.csv')
  await fs.writeFile(target, 'original')
  return { directory, target, lock: `${target}.lock` }
}

async function deadPid() {
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' })
  await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
  return child.pid
}

test('lock has private permissions, writes the agreed owner and releases after success', async t => {
  const { target, lock } = await fixture(t)
  const result = await withFileLock(target, async () => {
    assert.equal((await fs.stat(lock)).mode & 0o777, 0o700)
    assert.deepEqual(JSON.parse(await fs.readFile(`${lock}/owner.json`, 'utf8')), { pid: process.pid })
    await fs.writeFile(target, 'updated')
    return 42
  })
  assert.equal(result, 42)
  assert.equal(await fs.readFile(target, 'utf8'), 'updated')
  await assert.rejects(fs.stat(lock), { code: 'ENOENT' })
})

test('same path is mutually exclusive while unrelated paths remain usable', async t => {
  const { directory, target } = await fixture(t)
  let release, entered
  const started = new Promise(resolve => { entered = resolve })
  const waiting = new Promise(resolve => { release = resolve })
  const first = withFileLock(target, async () => { entered(); await waiting })
  await started
  try {
    let ran = false
    await assert.rejects(withFileLock(target, () => { ran = true }), { status: 409 })
    assert.equal(ran, false)
    assert.equal(await withFileLock(path.join(directory, 'other.csv'), () => 'allowed'), 'allowed')
  } finally { release(); await first }
  assert.equal(await withFileLock(target, () => 'released'), 'released')
})

test('callback failure still releases the lock and preserves its error', async t => {
  const { target, lock } = await fixture(t)
  const failure = new Error('save failed')
  await assert.rejects(withFileLock(target, async () => { throw failure }), error => error === failure)
  await assert.rejects(fs.stat(lock), { code: 'ENOENT' })
  assert.equal(await withFileLock(target, () => 'retry'), 'retry')
})

test('a proven dead process lock is reclaimed', async t => {
  const { target, lock } = await fixture(t)
  await fs.mkdir(lock, { mode: 0o700 })
  await fs.writeFile(`${lock}/owner.json`, JSON.stringify({ pid: await deadPid() }))
  assert.equal(await withFileLock(target, () => 'reclaimed'), 'reclaimed')
  await assert.rejects(fs.stat(lock), { code: 'ENOENT' })
})

test('live process owners are never stolen', async t => {
  const { target, lock } = await fixture(t)
  await fs.mkdir(lock, { mode: 0o700 })
  const owner = JSON.stringify({ pid: process.pid })
  await fs.writeFile(`${lock}/owner.json`, owner)
  await assert.rejects(withFileLock(target, () => assert.fail('stolen')), { status: 409 })
  assert.equal(await fs.readFile(`${lock}/owner.json`, 'utf8'), owner)
})

test('an unfinished owner file is treated as busy', async t => {
  const { target, lock } = await fixture(t)
  await fs.mkdir(lock, { mode: 0o700 })
  await assert.rejects(withFileLock(target, () => assert.fail('stolen')), { status: 409 })
  await fs.writeFile(`${lock}/owner.json`, '{"pid":')
  await assert.rejects(withFileLock(target, () => assert.fail('stolen')), { status: 409 })
  assert.equal(await fs.readFile(`${lock}/owner.json`, 'utf8'), '{"pid":')
})

test('parallel stale-lock reclaimers never enter together', async t => {
  const { target, lock } = await fixture(t)
  await fs.mkdir(lock, { mode: 0o700 })
  await fs.writeFile(`${lock}/owner.json`, JSON.stringify({ pid: await deadPid() }))
  let entered = 0
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => withFileLock(target, async () => {
    entered++
    await new Promise(resolve => setTimeout(resolve, 20))
  })))
  assert.equal(entered, 1)
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  for (const result of results) if (result.status === 'rejected') assert.equal(result.reason.status, 409)
})

test('resource saves lock their version check and clean temporary files after a failed rename', async t => {
  const { directory } = await fixture(t)
  const previousRoot = process.env.NEWSSPY_DATA_ROOT
  process.env.NEWSSPY_DATA_ROOT = directory
  t.after(() => { if (previousRoot === undefined) delete process.env.NEWSSPY_DATA_ROOT; else process.env.NEWSSPY_DATA_ROOT = previousRoot })
  await fs.mkdir(path.join(directory, 'resources'))
  const target = path.join(directory, 'resources/replacement.csv')
  await fs.writeFile(target, 'Traditional,Simplified\nA,B\n')
  const { getResource, saveResource } = await import('../server/data.mjs')
  const original = await getResource('replacements')
  await withFileLock(target, async () => {
    await assert.rejects(saveResource('replacements', original.rows, original.version), { status: 409 })
  })
  const failure = new Error('simulated rename failure')
  const rename = t.mock.method(fs, 'rename', async () => { throw failure })
  await assert.rejects(saveResource('replacements', [{ Traditional: 'A', Simplified: 'C' }], original.version), error => error === failure)
  rename.mock.restore()
  assert.equal((await getResource('replacements')).version, original.version)
  assert.deepEqual(await fs.readdir(path.dirname(target)), ['replacement.csv'])
  const saved = await saveResource('replacements', [{ Traditional: 'A', Simplified: 'C' }], original.version)
  assert.equal(saved.rows[0].Simplified, 'C')
})
