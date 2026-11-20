import { stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { CATEGORIES, EVENT_LIBRARY_PATH, RESOURCES, ROOT, readLegacyEvents, readNewsSnapshot } from './data.mjs'
import { POOL_PATH } from './pool.mjs'
import { foldReprints, indexReprints, originalReportUrl, selectRelatedReports } from '../shared/reprints.mjs'
import { allocateHomeEvents, categoryLatestLimit, fallbackCount, briefCount, featureCount, pickHomeHighlights } from '../shared/home-layout.mjs'
import { normalizeQuotes, parseNewsDate } from '../shared/news-text.mjs'
import focus from '../shared/event-focus.json' with { type: 'json' }

// Allow for all top-of-page reports and up to ten related reports excluded by each section.
const categoryCandidates = 72
const windowMs = focus.windowHours * 3600000
const cacheLifetime = 15_000
const files = [
  POOL_PATH, `${POOL_PATH}-wal`, EVENT_LIBRARY_PATH, `${EVENT_LIBRARY_PATH}-wal`,
  ...[RESOURCES.translations.file, RESOURCES.logos.file,
    ...Object.values(CATEGORIES).map(category => category.summary).filter(Boolean)].map(file => path.join(ROOT, file)),
]

async function fileVersion(file) {
  try {
    const { ino, size, mtimeNs, ctimeNs } = await stat(file, { bigint: true })
    return `${ino}:${size}:${mtimeNs}:${ctimeNs}`
  } catch (error) {
    if (error.code === 'ENOENT') return '-'
    throw error
  }
}

export function selectFocus(eventLibrary, now) {
  if (!eventLibrary) return null
  const events = eventLibrary.events.filter(event => {
    if (event.status === 'archived') return false
    const progress = parseNewsDate(event.progressAt ?? '').getTime()
    return progress <= now && progress > now - windowMs
  }).sort((a, b) => (a.globalRank ?? Infinity) - (b.globalRank ?? Infinity) ||
    (b.progressAt ?? '').localeCompare(a.progressAt ?? '') || a.eventId.localeCompare(b.eventId)).slice(0, focus.limit)
  return { ...eventLibrary, events }
}

const preparedNews = new WeakMap()
function prepareNews(news) {
  const previous = preparedNews.get(news)
  if (previous) return previous
  const normalized = news.map(report => ({
    ...report,
    title: normalizeQuotes(report.title), body: normalizeQuotes(report.body),
    translated_title: normalizeQuotes(report.translated_title), translated_body: normalizeQuotes(report.translated_body),
  }))
  const byId = new Map(normalized.map(report => [report.uid, report]))
  const { cards, sources } = foldReprints(normalized)
  const prepared = { byId, cards, sources, reprintIndex: indexReprints(sources) }
  preparedNews.set(news, prepared)
  return prepared
}

export async function buildHomeSnapshot(now = Date.now()) {
  const snapshot = await readNewsSnapshot()
  const library = selectFocus(snapshot.eventLibrary, now)
  const events = library ? null : await readLegacyEvents(snapshot.news)
  const eventReports = new Set((library?.events ?? Object.values(events).flatMap(category => category.events))
    .flatMap(event => [...event.newsID, ...(event.incidentNewsIDs ?? [])]))
  const { byId, cards, sources, reprintIndex } = prepareNews(snapshot.news)
  const resolve = ids => ids.map(id => byId.get(id)).filter(Boolean)
  // Compare full summaries before projecting the compact homepage payload.
  const withRelatedReports = event => ({
    ...event,
    relatedReportIds: selectRelatedReports(resolve(event.newsID), resolve(event.incidentNewsIDs ?? []), reprintIndex)
      .map(({ sources }) => sources.map(report => report.uid)),
  })
  const latestCards = new Set(cards.slice(0, fallbackCount + briefCount))
  const selected = new Set(latestCards)
  const counts = new Map(Object.keys(CATEGORIES).map(category => [category, 0]))
  for (const card of cards) {
    const reports = sources.get(card.uid) ?? [card]
    if (reports.some(report => eventReports.has(report.uid))) selected.add(card)
    for (const category of new Set(reports.flatMap(report => report.categories))) {
      const count = counts.get(category)
      if (count === undefined || count >= categoryCandidates) continue
      counts.set(category, count + 1)
      selected.add(card)
    }
  }
  const cardIds = []
  const sourceIds = {}
  const news = []
  for (const card of cards) {
    if (!selected.has(card)) continue
    cardIds.push(card.uid)
    const reports = sources.get(card.uid)
    if (reports) sourceIds[card.uid] = reports.map(report => report.uid)
    for (const { uid, media, categories, publish_time, title, translated_title, body, translated_body, news_img, url } of reports ?? [card]) {
      news.push({ uid, media, categories, publish_time, title, translated_title, news_img, url,
        body: '', translated_body: uid === card.uid && latestCards.has(card) ? (translated_body || body) : '' })
    }
  }

  const eventLibrary = library && { ...library, events: library.events.map(withRelatedReports) }
  const legacyEvents = events && Object.fromEntries(Object.entries(events).map(([key, value]) => [
    key, { ...value, events: value.events.map(withRelatedReports) },
  ]))
  return { news, cardIds, sourceIds, eventLibrary, events: legacyEvents,
    logos: snapshot.logos, categories: snapshot.categories, latest: snapshot.latest ?? '' }
}

function compactReports(data) {
  const originalLinks = new Set(Object.values(data.sourceIds).flat())
  for (const event of data.eventLibrary?.events ?? Object.values(data.events ?? {}).flatMap(category => category.events)) {
    for (const ids of event.relatedReportIds) {
      if (ids.length > 1) for (const id of ids) originalLinks.add(id)
    }
  }
  const news = data.news.map(({ uid, media, categories, publish_time, title, translated_title, translated_body, news_img, url }) => ({
    uid, media, categories, publish_time, title: translated_title || title,
    ...(translated_body ? { translated_body } : {}),
    ...(news_img ? { news_img } : {}),
    ...(url && (originalLinks.has(uid) || (news_img && originalReportUrl(news_img))) ? { url } : {}),
  }))
  return { ...data, news }
}

function firstScreen(data) {
  if (!data.eventLibrary) return data
  const events = pickHomeHighlights(data.eventLibrary.events)
  const byId = new Map(data.news.map(report => [report.uid, report]))
  const groups = new Map(Object.entries(data.sourceIds).flatMap(([group, ids]) => ids.map(id => [id, group])))
  const lead = events[0]
  const excluded = new Set(lead?.incidentNewsIDs.some(id => byId.has(id))
    ? lead.relatedReportIds.flat().map(id => groups.get(id) ?? id) : [])
  const cardIds = []
  let latest = 0
  const required = briefCount + (lead ? 0 : fallbackCount)
  for (const id of data.cardIds) {
    cardIds.push(id)
    if (!excluded.has(id) && ++latest === required) break
  }
  const displayIds = new Set([...cardIds, ...events.flatMap(event => [
    ...event.incidentNewsIDs, ...event.relatedReportIds.flat(),
  ])])
  const sourceIds = {}
  for (const [group, ids] of Object.entries(data.sourceIds)) {
    if (!displayIds.has(group) && !ids.some(id => displayIds.has(id))) continue
    sourceIds[group] = ids
    displayIds.add(group)
    ids.forEach(id => displayIds.add(id))
  }
  const previewIds = new Set()
  const highlights = events.map(event => {
    const reports = event.newsID.flatMap(id => byId.has(id) ? [byId.get(id)] : [])
      .sort((a, b) => b.publish_time.localeCompare(a.publish_time))
    const media = new Set(), selected = new Set()
    for (const report of reports) {
      const name = report.media.trim()
      const firstForMedia = name && !media.has(name)
      if (firstForMedia) media.add(name)
      // Keep every usable image in case a source goes offline or the lead changes.
      if (firstForMedia || originalReportUrl(report.news_img)) {
        selected.add(report.uid)
        previewIds.add(report.uid)
      }
    }
    return { ...event, newsID: event.newsID.filter(id => selected.has(id)) }
  })
  return {
    ...data, partial: true, cardIds, sourceIds,
    eventLibrary: { ...data.eventLibrary, events: highlights },
    recommendations: data.eventLibrary.events.map(({ eventId, name, incident, progressAt }) => ({
      eventId, name: name?.trim() || incident, progressAt,
    })),
    news: data.news.flatMap(report => {
      if (displayIds.has(report.uid)) return [report]
      if (!previewIds.has(report.uid)) return []
      const { uid, media, publish_time, news_img, url } = report
      return [{ uid, media, publish_time, news_img, url, categories: [], title: '' }]
    }),
  }
}

const projections = new WeakMap()
const desks = new WeakMap()
const publishedDesks = new Map()

export function validHomeVersion(version) {
  return typeof version === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(version)
}

function rememberDesk(version, data) {
  publishedDesks.set(version, data)
  if (publishedDesks.size > 128) publishedDesks.delete(publishedDesks.keys().next().value)
  return data
}

function startDesk(version) {
  const existing = publishedDesks.get(version)
  if (existing) return existing
  const pending = getFullHomeSnapshot().catch(error => {
    if (publishedDesks.get(version) === pending) publishedDesks.delete(version)
    throw error
  })
  return rememberDesk(version, pending)
}

function publishDesk(data) {
  const existing = desks.get(data)
  if (existing && publishedDesks.has(existing.sectionVersion)) return existing
  const { recommendations: _, ...desk } = projectHomeSnapshot(data, 'compact')
  if (!desk.partial) return desk
  const version = randomUUID()
  const result = { ...desk, sectionVersion: version }
  desks.set(data, result)
  rememberDesk(version, Promise.resolve(data))
  return result
}

const sectionPlans = new WeakMap()

function getSectionPlan(data, progressCount, latestCount) {
  let plans = sectionPlans.get(data)
  if (!plans) sectionPlans.set(data, plans = new Map())
  const key = `${progressCount}:${latestCount}`
  if (plans.has(key)) return plans.get(key)
  const highlights = pickHomeHighlights(data.eventLibrary.events)
  const lead = highlights[0]
  const groups = new Map(Object.entries(data.sourceIds).flatMap(([id, members]) => members.map(member => [member, id])))
  const group = id => groups.get(id) ?? id
  const byId = new Map(data.news.map(report => [report.uid, report]))
  const related = lead?.incidentNewsIDs.some(id => byId.has(id)) ? lead.relatedReportIds.flat().map(group) : []
  const fallback = lead ? [] : data.cardIds.slice(0, fallbackCount)
  const excluded = new Set([...related, ...fallback])
  const latest = data.cardIds.filter(id => !excluded.has(id)).slice(0, latestCount)
  const used = new Set([...related, ...fallback.slice(0, progressCount + 1), ...latest])
  const assigned = new Map(allocateHomeEvents(Object.keys(CATEGORIES), data.eventLibrary.events,
    highlights.slice(0, progressCount + 1)))
  const plan = { byId, group, used, assigned }
  plans.set(key, plan)
  if (plans.size > 8) plans.delete(plans.keys().next().value)
  return plan
}

export function projectHomeSection(data, category, progressCount, latestCount) {
  const { byId, group, used, assigned } = getSectionPlan(data, progressCount, latestCount)
  const selected = assigned.get(category) ?? []
  const relatedGroups = new Set(selected.flatMap(event => event.relatedReportIds.flat().map(group)))
  const cardIds = data.cardIds.filter(id => !used.has(id) && !relatedGroups.has(id) &&
    (data.sourceIds[id] ?? [id]).some(uid => byId.get(uid)?.categories.includes(category))).slice(0, categoryLatestLimit)
  const sourceIds = Object.fromEntries(cardIds.flatMap(id => data.sourceIds[id] ? [[id, data.sourceIds[id]]] : []))
  const ids = new Set([...cardIds, ...Object.values(sourceIds).flat(), ...selected.flatMap(event =>
    [...event.newsID, ...event.relatedReportIds.flat()])])
  const fragment = compactReports({ news: data.news.filter(report => ids.has(report.uid)), cardIds, sourceIds,
    eventLibrary: { ...data.eventLibrary, events: selected } })
  return { category, news: fragment.news, cardIds, sourceIds, events: selected }
}

export async function getHomeSection(version, category, start = false) {
  const data = await (start ? startDesk(version) : publishedDesks.get(version))
  if (!data) throw Object.assign(new Error('首页已更新，请重试。'), { status: 409 })
  if (!data.eventLibrary) return { category, news: [], cardIds: [], sourceIds: {}, events: [] }
  return projectHomeSection(data, category, featureCount - 1, briefCount)
}

export function projectHomeSnapshot(data, mode) {
  if (mode === 'desk') return publishDesk(data)
  if (mode !== 'compact' && mode !== 'sections') return data
  let modes = projections.get(data)
  if (!modes) projections.set(data, modes = new Map())
  if (!modes.has(mode)) modes.set(mode, compactReports(mode === 'compact' ? firstScreen(data) : data))
  return modes.get(mode)
}

let cached
let pending
async function getFullHomeSnapshot() {
  const version = (await Promise.all(files.map(fileVersion))).join('|')
  if (cached?.version === version && cached.expires > Date.now()) return cached.data
  if (pending?.version === version) return pending.request
  const started = Date.now()
  const request = buildHomeSnapshot(started)
  pending = { version, request }
  try {
    const data = await request
    if (pending?.request === request) cached = { version, data, expires: started + cacheLifetime }
    return data
  } finally {
    if (pending?.request === request) pending = null
  }
}

export async function getHomeSnapshot(mode, version) {
  if (mode === 'desk' && validHomeVersion(version)) {
    const data = await startDesk(version)
    const { recommendations: _, ...desk } = projectHomeSnapshot(data, 'compact')
    return desk.partial ? { ...desk, sectionVersion: version } : desk
  }
  return projectHomeSnapshot(await getFullHomeSnapshot(), mode)
}
