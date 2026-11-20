import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { parse } from 'csv-parse/sync'
import { stringify } from 'csv-stringify/sync'
import { aiStatus } from './ai.mjs'
import { withFileLock } from './file-lock.mjs'
import { normalizeEventIcon } from '../shared/event-icons.mjs'
import { POOL_PATH, readPool, getPoolResource, savePoolResource } from './pool.mjs'
import { EVENT_WINDOW_HOURS, eventProgressAt, eventViews, readEventLibrary } from './event-library.mjs'
import categoryLabels from '../shared/categories.json' with { type: 'json' }

export const ROOT = process.env.NEWSSPY_DATA_ROOT || fileURLToPath(new URL('../../', import.meta.url))
export const RUNTIME = path.join(ROOT, 'webapp', '.runtime')
export const EVENT_LIBRARY_PATH = path.join(ROOT, 'newslist/events.sqlite')
const historicalSummaries = {
  global: 'chat_result.txt',
  taiwan: 'chat_result_2.txt',
  finance: 'chat_result_finance.txt',
  ai: 'chat_result_ai.txt',
}
export const CATEGORIES = Object.fromEntries(Object.entries(categoryLabels).map(([key, label]) => [
  key, { label, summary: historicalSummaries[key] },
]))
export const RESOURCES = {
  pool: { label: '统一新闻池' },
  replacements: { label: '译名替换', file: 'resources/replacement.csv' },
  translations: { label: '翻译修订', file: 'resources/replacement_for_translation.csv' },
  logos: { label: '媒体 Logo', file: 'resources/news_logos.csv' },
  svg: { label: 'SVG 资源', file: 'resources/svg_codes.csv' },
  prompts: { label: 'AI 提示词', file: 'resources/ai_task.csv' },
}
const hash = text => createHash('sha256').update(text).digest('hex')
export async function readCSV(relative) {
  const text = await fs.readFile(path.join(ROOT, relative), 'utf8')
  let columns = []
  const rows = parse(text, { columns: headers => { columns = headers; return headers }, bom: true, skip_empty_lines: true, relax_column_count: true })
  return { rows, columns, version: hash(text) }
}
export function validTime(value) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value || '')) return false
  const date = new Date(`${value.replace(' ', 'T')}:00+08:00`)
  return Number.isFinite(date.getTime()) && new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date) === value
}
export const stripEmoji = text => String(text || '').replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u20E3]/gu, '').trim()
function textReplacement(rows) {
  const pairs = rows.filter(row => row.Traditional && row.Simplified !== undefined).sort((a, b) => b.Traditional.length - a.Traditional.length)
  if (!pairs.length) return text => text
  const map = new Map(pairs.map(row => [row.Traditional, row.Simplified || '']))
  const escaped = pairs.map(row => row.Traditional.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const pattern = new RegExp(escaped.join('|'), 'g')
  return text => String(text || '').replace(pattern, match => map.get(match))
}
export function replaceText(text, rows) {
  return textReplacement(rows)(text)
}
async function sourceVersion(files) {
  return (await Promise.all(files.map(async file => {
    try {
      const stat = await fs.stat(file, { bigint: true })
      return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
    } catch (error) {
      if (error.code === 'ENOENT') return '-'
      throw error
    }
  }))).join('|')
}

function withSnapshotCache(files, read) {
  let current
  return async () => {
    const version = await sourceVersion(files)
    if (current?.version === version) return current.promise
    const promise = Promise.resolve().then(() => read(version))
    current = { version, promise }
    try { return await promise }
    catch (error) {
      if (current?.promise === promise) current = undefined
      throw error
    }
  }
}

const newsFiles = [POOL_PATH, `${POOL_PATH}-wal`, path.join(ROOT, RESOURCES.translations.file)]
const newsRevisions = new WeakMap()
export const newsRevision = news => newsRevisions.get(news)
export const loadNews = withSnapshotCache(newsFiles, async version => {
  const corrections = (await readCSV(RESOURCES.translations.file)).rows
  const replace = textReplacement(corrections)
  const result = await readPool()
  result.news = result.news.map(row => {
    let title = replace(row.translated_title || row.title)
    let body = replace(row.translated_body || row.body)
    if (row.media === '财联社') {
      title = title.replace(/财联社\d+月\d+日电，/g, '')
      body = body.replace(/财联社\d+月\d+日电，/g, '')
      if (body === title || body === `${title}。`) body = ''
    }
    return { ...row, translated_title: title, translated_body: body }
  })
  newsRevisions.set(result.news, version)
  return result
})
export async function readEvents(category, articles) {
  const file = CATEGORIES[category]?.summary
  if (!file) return { events: [], generatedAt: null }
  try {
    const text = await fs.readFile(path.join(ROOT, file), 'utf8')
    const events = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1))
    const news = articles || (await readPool()).news
    const uids = new Set(news.map(row => row.uid))
    const aliases = new Map(news.flatMap(row => row.aliases.map(alias => [alias, row.uid])))
    return {
      generatedAt: text.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)?.[0] || null,
      events: events.filter(event => typeof event.incident === 'string' && Array.isArray(event.newsID))
        .map(event => ({ ...event, lucide: normalizeEventIcon(event.lucide), incident: stripEmoji(event.incident), newsID: [...new Set(event.newsID.map(String).map(id => uids.has(id) ? id : aliases.get(`legacy:${category}:${id}`)).filter(Boolean))] })),
    }
  } catch { return { events: [], generatedAt: null } }
}
export async function readNewsSnapshot() {
  const [data, logoData] = await Promise.all([loadNews(), readCSV(RESOURCES.logos.file)])
  const eventLibrary = readEventLibrary(EVENT_LIBRARY_PATH)
  if (eventLibrary) {
    const publishedAt = new Map(data.news.map(item => [item.uid, item.publish_time]))
    for (const event of eventLibrary.events) event.progressAt = eventProgressAt(event, publishedAt)
  }
  const categoryStats = Object.fromEntries(Object.keys(CATEGORIES).map(key => {
    const items = data.news.filter(n => n.categories.includes(key))
    return [key, { count: items.length, media: [...new Set(items.map(n => n.media))], updatedAt: items.reduce((latest, n) => n.updated_at > latest ? n.updated_at : latest, '') || null }]
  }))
  return { ...data, logos: Object.fromEntries(logoData.rows.map(r => [r.Source, r.LogoURL])),
    eventLibrary, categories: categoryStats,
    latest: data.news[0]?.publish_time, earliest: data.news.at(-1)?.publish_time,
    mediaCount: new Set(data.news.map(n => n.media)).size }
}
export function readLegacyEvents(news) {
  return Promise.all(Object.keys(CATEGORIES).map(async category => [category, await readEvents(category, news)])).then(Object.fromEntries)
}
const crawlerLogFile = 'logging/crawler_log.csv'
export const readCrawlerLogs = withSnapshotCache([path.join(ROOT, crawlerLogFile)], async () => {
  try { return (await readCSV(crawlerLogFile)).rows }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
})
const bootstrapFiles = [
  ...newsFiles, EVENT_LIBRARY_PATH, `${EVENT_LIBRARY_PATH}-wal`, path.join(ROOT, RESOURCES.logos.file),
  ...Object.values(CATEGORIES).flatMap(category => category.summary ? [path.join(ROOT, category.summary)] : []),
]
export const bootstrap = withSnapshotCache(bootstrapFiles, async () => {
  const data = await readNewsSnapshot()
  const events = data.eventLibrary ? eventViews(data.eventLibrary, CATEGORIES) : await readLegacyEvents(data.news)
  return { ...data, logs: [], events,
    capabilities: { ...aiStatus(), aiWindowHours: EVENT_WINDOW_HOURS } }
})
function resourceConfig(key) {
  const config = RESOURCES[key]
  if (!config) throw Object.assign(new Error('找不到该数据表'), { status: 404 })
  return config
}
export async function getResource(key) {
  const config = resourceConfig(key)
  if (key === 'pool') return getPoolResource()
  return { ...await readCSV(config.file), label: config.label }
}
export async function saveResource(key, rows, expectedVersion) {
  const config = resourceConfig(key)
  if (key === 'pool') return savePoolResource(rows, expectedVersion, validTime)
  const target = path.join(ROOT, config.file)
  return withFileLock(target, async () => {
    const original = await readCSV(config.file)
    if (!expectedVersion || original.version !== expectedVersion) throw Object.assign(new Error('文件已被其他操作更新，请重新加载后再保存。'), { status: 409 })
    if (!Array.isArray(rows) || rows.length > 100000 || rows.some(row => !row || Array.isArray(row) || typeof row !== 'object')) {
      throw Object.assign(new Error('无效的表格数据'), { status: 400 })
    }
    for (const row of rows) for (const column of original.columns) {
      if (typeof row[column] !== 'string') throw Object.assign(new Error(`字段 ${column} 必须为文本`), { status: 400 })
    }
    const backupName = `${key}-${Date.now()}-${randomUUID().slice(0, 8)}.csv`
    await fs.mkdir(path.join(RUNTIME, 'backups'), { recursive: true })
    await fs.copyFile(target, path.join(RUNTIME, 'backups', backupName))
    const temporary = `${target}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(temporary, stringify(rows, { header: true, columns: original.columns, bom: true }))
      await fs.rename(temporary, target)
      return { ...await getResource(key), backup: backupName }
    } finally {
      await fs.rm(temporary, { force: true })
    }
  })
}
export async function listBackups(key) {
  resourceConfig(key)
  try {
    const files = await fs.readdir(path.join(RUNTIME, 'backups'))
    return files.filter(file => file.startsWith(`${key}-`) && file.endsWith('.csv')).sort().reverse()
  } catch { return [] }
}
export async function restoreResource(key, filename, version) {
  const backups = await listBackups(key)
  if (!backups.includes(filename)) throw Object.assign(new Error('未找到备份'), { status: 404 })
  const text = await fs.readFile(path.join(RUNTIME, 'backups', filename), 'utf8')
  if (key === 'pool') return savePoolResource(parse(text, { columns: true, bom: true }), version, validTime, { restore: true })
  return saveResource(key, parse(text, { columns: true, bom: true, relax_column_count: true }), version)
}
