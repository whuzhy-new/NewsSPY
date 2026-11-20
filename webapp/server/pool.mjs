import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { stringify } from 'csv-stringify/sync'
import categoryLabels from '../shared/categories.json' with { type: 'json' }
import { withFileLock } from './file-lock.mjs'

const APP = fileURLToPath(new URL('../', import.meta.url))
const ROOT = process.env.NEWSSPY_DATA_ROOT || fileURLToPath(new URL('../../', import.meta.url))
export const POOL_PATH = path.join(ROOT, 'newslist/news.sqlite')
const FIELDS = ['newsID','title','translated_title','media','publish_time','body','translated_body','news_img','url']
export const POOL_COLUMNS = ['uid', ...FIELDS, 'categories']
const KEYS = Object.keys(categoryLabels)
const hash = value => createHash('sha256').update(value).digest('hex')
let initialized
export function ensurePool() {
  if (!initialized) initialized = (async () => {
    if (existsSync(POOL_PATH)) {
      const db = new DatabaseSync(POOL_PATH, { readOnly: true })
      try {
        if (db.prepare("SELECT 1 FROM pool_meta WHERE key='category_schema' AND value='2'").get()) return
      } catch { /* An empty database still needs initialization. */ } finally { db.close() }
    }
    const local = path.join(APP, '.venv/bin/python')
    const python = process.env.CRAWLER_PYTHON ? (process.env.CRAWLER_PYTHON.includes('/') ? path.resolve(APP, process.env.CRAWLER_PYTHON) : process.env.CRAWLER_PYTHON) : existsSync(local) ? local : 'python3'
    try { await promisify(execFile)(python, [path.join(APP, 'server/crawler.py'), '--init-db'], { env: { ...process.env, NEWSSPY_DATA_ROOT: ROOT, PYTHONDONTWRITEBYTECODE: '1' }, timeout: 60000 }) }
    catch { throw new Error('统一新闻池初始化未完成，请运行 python server/crawler.py --init-db 检查。') }
  })().catch(error => { initialized = null; throw error })
  return initialized
}
function open() {
  const db = new DatabaseSync(POOL_PATH)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=20000;')
  return db
}
function entries(db) {
  const categories = new Map(), aliases = new Map()
  for (const { uid, category } of db.prepare('SELECT * FROM news_categories').all()) {
    if (!categories.has(uid)) categories.set(uid, [])
    categories.get(uid).push(category)
  }
  for (const { uid, alias } of db.prepare('SELECT * FROM news_aliases').all()) {
    if (!aliases.has(uid)) aliases.set(uid, [])
    aliases.get(uid).push(alias)
  }
  return db.prepare('SELECT * FROM news ORDER BY publish_time DESC, uid').all().map(row => ({ ...row,
    categories: (categories.get(row.uid) || []).sort((a,b) => KEYS.indexOf(a)-KEYS.indexOf(b)), aliases: aliases.get(row.uid) || [] }))
}
function resource(db) {
  const rows = entries(db).map(row => Object.fromEntries(POOL_COLUMNS.map(key => [key, key === 'categories' ? row.categories.join('|') : row[key]])))
  return { rows, columns: POOL_COLUMNS, version: hash(JSON.stringify(rows)), label: '统一新闻池' }
}
export async function readPool() {
  await ensurePool()
  const db = open()
  try {
    db.exec('BEGIN')
    const news = entries(db)
    const invalid = db.prepare('SELECT COUNT(*) AS count FROM invalid_news').get().count
    const pending = news.filter(row => row.classification_status === 'pending').length
    const result = { news, invalid, rawTotal: news.length + invalid,
      pool: { total: news.length, pending, classified: news.filter(row => row.classification_status === 'classified').length,
        manual: news.filter(row => row.classification_status === 'manual').length,
        multiCategory: news.filter(row => row.categories.length > 1).length,
        unassigned: news.filter(row => !row.categories.length && row.classification_status !== 'pending').length } }
    db.exec('COMMIT')
    return result
  } finally { db.close() }
}
export async function getPoolResource() {
  await ensurePool()
  const db = open()
  try { db.exec('BEGIN'); const result = resource(db); db.exec('COMMIT'); return result } finally { db.close() }
}
export function canonicalURL(value) {
  try {
    const url = new URL(value.trim())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
    const raw = value.trim().match(/^(https?):\/\/([^/?#]+)([^?#]*)(?:\?[^#]*)?(?:#.*)?$/i)
    if (!raw) return ''
    const pairs = [...url.searchParams].filter(([key]) => !key.toLowerCase().startsWith('utm_') && !['fbclid','gclid','spm','ref_src'].includes(key.toLowerCase())).sort(([a,b],[c,d]) => a<c?-1:a>c?1:b<d?-1:b>d?1:0)
    const query = new URLSearchParams(pairs).toString().replace(/%7E/g,'~')
    return `${raw[1].toLowerCase()}://${raw[2].toLowerCase()}${raw[3].replace(/\/+$/, '') || '/'}${query ? '?' + query : ''}`
  } catch { return '' }
}
const bad = message => Object.assign(new Error(message), { status: 400 })
export async function savePoolResource(rows, version, validTime, { restore = false } = {}) {
  await ensurePool()
  return withFileLock(POOL_PATH, async () => {
    const db = open()
    try {
      db.exec('BEGIN IMMEDIATE')
      const original = resource(db)
      if (!version || version !== original.version) throw Object.assign(new Error('新闻池已被其他操作更新，请重新加载后再保存。'), { status: 409 })
      if (!Array.isArray(rows) || rows.length > 100000) throw bad('无效的新闻数据')
      const existing = new Map(entries(db).map(row => [row.uid, row])), seen = new Set(), publisherIds = new Set()
      const stamp = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai', dateStyle:'short',timeStyle:'medium'}).format(new Date())
      const normalized = rows.map(row => {
        if (!row || POOL_COLUMNS.some(key => typeof row[key] !== 'string')) throw bad('新闻字段必须为文本')
        const canonical = canonicalURL(row.url)
        if (!validTime(row.publish_time) || !canonical || !row.title.trim()) throw bad('新闻需要有效的标题、地址和发布时间')
        const uid = row.uid || hash(canonical).slice(0,24)
        if (row.uid && !existing.has(uid) && !(restore && /^[a-f0-9]{24}$/.test(uid))) throw bad('新闻 UID 不可修改；新增新闻请留空')
        if (seen.has(uid)) throw bad('新闻 UID 重复')
        seen.add(uid)
        const publisherId = JSON.stringify([row.media.trim().toLowerCase(), row.newsID])
        if (row.newsID && publisherIds.has(publisherId)) throw bad('同一媒体的来源 ID 重复')
        if (row.newsID) publisherIds.add(publisherId)
        const categories = row.categories ? row.categories.split('|').map(value => value.trim()) : []
        if (categories.some(key => !KEYS.includes(key)) || new Set(categories).size !== categories.length) throw bad(`栏目须为 ${KEYS.join('、')}，以 | 分隔`)
        return { ...row, uid, canonical, categories }
      })
      const backup = `pool-${Date.now()}-${hash(Math.random().toString()).slice(0,8)}.csv`
      const directory = path.join(ROOT, 'webapp/.runtime/backups')
      await fs.mkdir(directory, { recursive:true })
      const backupRows = original.rows.map(row => ({...row,_aliases:JSON.stringify(existing.get(row.uid).aliases)}))
      await fs.writeFile(path.join(directory, backup), stringify(backupRows, {header:true,columns:[...POOL_COLUMNS,'_aliases'],bom:true}))
      for (const row of normalized) {
        const old = existing.get(row.uid)
        const changedCategories = !old || [...old.categories].sort().join('|') !== [...row.categories].sort().join('|')
        const contentChanged = !old || ['title','body','translated_title','translated_body'].some(key => old[key] !== row[key])
        const changed = !old || changedCategories || FIELDS.some(key => old[key] !== row[key])
        if (!changed) continue
        const status = changedCategories ? (row.categories.length ? 'manual' : 'pending') : contentChanged ? 'pending' : old.classification_status
        if (old) db.prepare(`UPDATE news SET ${FIELDS.map(key => `${key}=?`).join(',')},canonical_url=?,classification_status=?,classification_error='',updated_at=?,revision=revision+1 WHERE uid=?`).run(...FIELDS.map(key => row[key]),row.canonical,status,stamp,row.uid)
        else db.prepare(`INSERT INTO news (uid,${FIELDS.join(',')},canonical_url,classification_status,created_at,updated_at) VALUES (${Array(14).fill('?').join(',')})`).run(row.uid,...FIELDS.map(key => row[key]),row.canonical,status,stamp,stamp)
        db.prepare('DELETE FROM news_categories WHERE uid=?').run(row.uid)
        for (const category of row.categories) db.prepare('INSERT INTO news_categories VALUES (?,?)').run(row.uid,category)
        if (row.newsID) db.prepare('INSERT OR IGNORE INTO news_aliases VALUES (?,?)').run('source:'+JSON.stringify([row.media.trim().toLowerCase(),row.newsID]),row.uid)
        if (restore && row._aliases) {
          const aliases = JSON.parse(row._aliases)
          if (!Array.isArray(aliases) || aliases.some(alias => typeof alias !== 'string')) throw bad('备份身份信息无效')
          for (const alias of aliases) db.prepare('INSERT OR IGNORE INTO news_aliases VALUES (?,?)').run(alias,row.uid)
        }
      }
      for (const uid of existing.keys()) if (!seen.has(uid)) db.prepare('DELETE FROM news WHERE uid=?').run(uid)
      const result = resource(db)
      db.exec('COMMIT')
      return { ...result, backup }
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* transaction already ended */ }
      if (error.code?.startsWith('ERR_SQLITE') || /UNIQUE constraint/.test(error.message)) throw bad('新闻地址或来源 ID 重复，修改未保存')
      throw error
    } finally { db.close() }
  })
}
