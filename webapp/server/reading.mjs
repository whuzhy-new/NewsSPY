import { createHash, randomUUID } from 'node:crypto'
import { eventHistoryFilters, filterEventHistory } from '../shared/event-history.mjs'
import { bootstrap, CATEGORIES, loadNews, ROOT } from './data.mjs'
import { selectFocus } from './home.mjs'
import { eventReportPreviewSize, foldEventReprints, foldReprints, groupEventCardReports, indexReprints, originalReportUrl, selectRelatedReports } from '../shared/reprints.mjs'
import { normalizeQuotes } from '../shared/news-text.mjs'
import { analysisDateRange, analysisPopulationFilters, blankFilters, filterNews, hasFilters, searchFiltersFromURL } from '../shared/news-search.mjs'
import { computeAnalytics } from './analytics-executor.mjs'
import { readPreparedAnalysis } from './analytics-prepared.mjs'
import { packAnalysisDetail, summarizeAnalysis } from '../shared/analysis-wire.mjs'
import { pilotSections, readSectionTopics } from './section-topics.mjs'
import focusConfig from '../shared/event-focus.json' with { type: 'json' }

const reprintIndexes = new WeakMap()
const defaultAnalytics = new WeakMap()
const archiveIndexes = new WeakMap()
const analysisSelections = new WeakMap()
const archivePageSize = 24
const eventVersions = new WeakMap()
const eventCardIndexes = new WeakMap()
const eventDetails = new WeakMap()
const reportSelections = new WeakMap()
const analysisSamples = new WeakMap()
const summarySamples = new Map()
const summarySamplesByResult = new WeakMap()
const reportPageSize = 20
const analysisCacheMs = 60000
const initialAnalysisBudgetMs = 500

function archiveIndex(data, filters, folded, section) {
  let cache = archiveIndexes.get(data.news)
  if (!cache) {
    cache = { version: randomUUID(), queries: new Map() }
    archiveIndexes.set(data.news, cache)
  }
  const key = JSON.stringify([filters, section?.category, section?.revision])
  let query = cache.queries.get(key)
  if (!query) {
    const population = section ? data.news.filter(report => report.categories.includes(section.category) &&
      (!section.memberIds || section.memberIds.has(report.uid))) : data.news
    query = { news: filterNews(population, filters) }
  }
  cache.queries.delete(key)
  cache.queries.set(key, query)
  if (cache.queries.size > 12) cache.queries.delete(cache.queries.keys().next().value)
  if (folded && !query.folded) query.folded = foldReprints(query.news)
  const version = section ? createHash('sha256').update(JSON.stringify([cache.version, key])).digest('hex') : cache.version
  return { version, cards: folded ? query.folded.cards : query.news,
    sourceGroups: folded ? query.folded.sources : null, originalTotal: query.news.length }
}

function archivePage(data, filters, folded, offset, expectedVersion, section, brief = false) {
  const index = archiveIndex(data, filters, folded, section)
  if (expectedVersion && index.version !== expectedVersion) {
    throw Object.assign(new Error('新闻库已更新，请刷新结果后继续。'), { status: 409 })
  }
  const cards = index.cards.slice(offset, offset + archivePageSize)
  const rows = new Map()
  const sourceIds = {}
  for (const card of cards) {
    rows.set(card.uid, card)
    const group = index.sourceGroups?.get(card.uid)
    if (!group) continue
    sourceIds[card.uid] = group.map(report => report.uid)
    for (const report of group) rows.set(report.uid, report)
  }
  return {
    news: [...rows.values()].map(report => brief
      ? { ...displayRow(report, true), categories: [], translated_body: '' }
      : compactArchiveReport(report)),
    cardIds: cards.map(card => card.uid), sourceIds, total: index.cards.length,
    originalTotal: index.originalTotal, version: index.version,
    nextOffset: offset + cards.length < index.cards.length ? offset + cards.length : null,
  }
}

export async function getArchivePage(query, folded, offset, version) {
  return archivePage(await bootstrap(), searchFiltersFromURL(new URLSearchParams(query)), folded, offset, version)
}

async function sectionSelection(category, params, news) {
  const latest = params.get('tab') === 'latest'
  const topic = !latest && pilotSections.includes(category) ? params.get('topic') || '' : ''
  const catalogue = pilotSections.includes(category) && !latest
    ? await readSectionTopics(ROOT, category, topic, news) : null
  const ids = topic ? catalogue.selected?.newsIds ?? [] : null
  const metadata = ({ newsIds: _newsIds, ...details }) => details
  return {
    category, memberIds: ids && new Set(ids),
    revision: ids ? createHash('sha256').update(JSON.stringify([topic, ids])).digest('hex') : '',
    topics: catalogue && { topics: catalogue.topics.map(metadata), selected: catalogue.selected && metadata(catalogue.selected) },
  }
}

export async function getSectionPage(category, query, offset, version) {
  const data = await bootstrap()
  const params = new URLSearchParams(query)
  const section = await sectionSelection(category, params, data.news)
  return archivePage(data, searchFiltersFromURL(params, false), true, offset, version, section)
}

function attachSummarySample(userId, result, format) {
  let users = summarySamplesByResult.get(result)
  if (!users) summarySamplesByResult.set(result, users = new Map())
  const sample = users.get(userId) ?? randomUUID()
  users.set(userId, sample)
  summarySamples.delete(sample)
  summarySamples.set(sample, { userId, result })
  if (summarySamples.size > 32) {
    const [oldId, entry] = summarySamples.entries().next().value
    summarySamples.delete(oldId)
    summarySamplesByResult.get(entry.result)?.delete(entry.userId)
  }
  const preview = format === 'preview'
  const field = preview ? 'preview' : 'summary'
  if (!result[field]) {
    const packet = JSON.parse(result.json)
    result.references ??= { reportIds: packet.reportIds, groups: packet.groups }
    result[field] = JSON.stringify(summarizeAnalysis(packet, preview))
  }
  return `{"sample":"${sample}",${result[field].slice(1)}`
}

function attachAnalysisSample(news, userId, result, format) {
  const { json } = result
  if (!userId) return json
  if (format === 'summary' || format === 'preview') return attachSummarySample(userId, result, format)
  let samples = analysisSamples.get(news)
  if (!samples) {
    samples = new Map()
    analysisSamples.set(news, samples)
  }
  const sample = randomUUID()
  samples.set(sample, { userId, result })
  if (samples.size > 32) samples.delete(samples.keys().next().value)
  return `{"sample":"${sample}",${json.slice(1)}`
}

export async function getAnalyticsSelection(query, options, userId, format) {
  const { news } = await loadNews()
  const filters = searchFiltersFromURL(new URLSearchParams(query))
  const result = await analysisResult(news, filters, options, Boolean(userId), Date.now())
  return attachAnalysisSample(news, userId, result, format)
}

function analysisResult(news, filters, options, indexed, now) {
  const populationFilters = analysisPopulationFilters(filters)
  const filtered = hasFilters(populationFilters)
  if (indexed && !filtered && ['24h', 'all'].includes(options.period) &&
      options.minCount === 2 && options.maxWords === 80) {
    return readPreparedAnalysis(news, options.period, now)
  }
  if (!filtered && options.period === '24h' && options.minCount === 2 && options.maxWords === 80) {
    return recentAnalysis(news, now)
  }
  let cache = analysisSelections.get(news)
  if (!cache) { cache = new Map(); analysisSelections.set(news, cache) }
  const key = JSON.stringify([populationFilters, options.period, options.start, options.end, options.minCount, options.maxWords, indexed])
  const previous = cache.get(key)
  if (previous && (!previous.at || now < previous.expiresAt)) return previous.result
  const expiresAt = now + analysisCacheMs
  const entry = { at: 0, expiresAt }
  entry.result = computeAnalytics(news, { ...options, now }, filtered ? populationFilters : undefined, indexed)
    .then(result => {
      entry.at = Date.now()
      const completed = [...cache].filter(([, item]) => item.at)
      for (const [oldKey] of completed.slice(0, Math.max(0, completed.length - 4))) cache.delete(oldKey)
      return { json: result, expiresAt }
    }, error => {
      if (cache.get(key) === entry) cache.delete(key)
      throw error
    })
  cache.delete(key)
  cache.set(key, entry)
  return entry.result
}

async function readInitialAnalysis(news, filters, scope, userId, format, now) {
  const range = analysisDateRange(filters)
  const options = { minCount: 2, maxWords: 80, period: range ? 'custom' : scope === '/analytics' ? '24h' : 'all', ...range }
  let timeout
  try {
    // A slow analysis keeps running for the follow-up request without holding the route open.
    const result = await Promise.race([
      new Promise(resolve => { timeout = setTimeout(resolve, initialAnalysisBudgetMs) }),
      analysisResult(news, filters, options, true, now),
    ])
    if (!result || result.expiresAt <= Date.now()) return {}
    return {
      initialAnalysis: JSON.parse(attachAnalysisSample(news, userId, result, format)),
      initialAnalysisExpiresAt: Math.min(result.expiresAt, Date.now() + analysisCacheMs),
    }
  } catch (error) {
    if (error.status !== 400 && error.status !== 503) throw error
    return {}
  } finally {
    clearTimeout(timeout)
  }
}

function recentAnalysis(news, now) {
  const cached = defaultAnalytics.get(news)
  if (cached && (!cached.at || now - cached.at < 60000)) return cached.result
  const entry = { at: 0 }
  entry.result = computeAnalytics(news, { period: '24h', now }).then(result => {
    entry.at = Date.now()
    return { json: result }
  }, error => {
    if (defaultAnalytics.get(news) === entry) defaultAnalytics.delete(news)
    throw error
  })
  defaultAnalytics.set(news, entry)
  return entry.result
}

function reprintIndex(data) {
  let index = reprintIndexes.get(data.news)
  if (!index) {
    index = indexReprints(foldReprints(data.news).sources)
    reprintIndexes.set(data.news, index)
  }
  return index
}

function relatedIds(data, events) {
  if (!events.length) return new Set()
  const index = reprintIndex(data)
  const ids = new Set(events.flatMap(event => [...event.newsID, ...(event.incidentNewsIDs ?? [])]))
  for (const id of ids) for (const report of index.get(id) ?? []) ids.add(report.uid)
  return ids
}

function eventReports(data, events) {
  const ids = relatedIds(data, events)
  const reports = data.news.filter(report => ids.has(report.uid))
  const index = reprintIndexes.get(data.news)
  const groups = new Set(reports.map(report => index?.get(report.uid)).filter(Boolean))
  return { reports, reprintGroups: [...groups].map(group => group.map(report => report.uid)) }
}

function eventVersion(data) {
  let version = eventVersions.get(data)
  if (!version) {
    version = randomUUID()
    eventVersions.set(data, version)
  }
  return version
}

function eventCardData(data) {
  let index = eventCardIndexes.get(data)
  if (index) return index
  const reports = new Map(data.news.map((report, order) => [report.uid, { report, order }]))
  const formats = new Map()
  const asReadingReport = report => {
    if (!formats.has(report.uid)) formats.set(report.uid, {
      ...report, title: normalizeQuotes(report.title), translated_title: normalizeQuotes(report.translated_title),
      body: normalizeQuotes(report.body), translated_body: normalizeQuotes(report.translated_body),
    })
    return formats.get(report.uid)
  }
  const originalGroups = new Map()
  const reprints = {
    get(id) {
      const group = reprintIndex(data).get(id)
      if (!group) return
      if (!originalGroups.has(group)) originalGroups.set(group, group.map(asReadingReport))
      return originalGroups.get(group)
    },
  }
  index = {
    reports, reprints,
    resolve: ids => ids.flatMap(id => reports.has(id) ? [asReadingReport(reports.get(id).report)] : []),
    previews: new Map(),
  }
  eventCardIndexes.set(data, index)
  return index
}

function displayRow(report, link) {
  return { uid: report.uid, media: report.media, publish_time: report.publish_time,
    title: report.translated_title || report.title, url: link ? report.url : '' }
}

function projectEventDetail(data, event) {
  let cache = eventDetails.get(data)
  if (!cache) eventDetails.set(data, cache = new Map())
  const cached = cache.get(event.eventId)
  if (cached) return cached

  const { reports: byId, resolve } = eventCardData(data)
  const ids = [...relatedIds(data, [event])].filter(id => byId.has(id))
    .sort((a, b) => byId.get(a).order - byId.get(b).order)
  const news = resolve(ids)
  const owned = new Set(event.newsID)
  const related = news.filter(report => owned.has(report.uid))
    .sort((a, b) => b.publish_time.localeCompare(a.publish_time))
  const { cards, sources, representatives } = foldEventReprints(related, indexReprints(foldReprints(news).sources))
  const incident = [...new Set((event.incidentNewsIDs ?? []).flatMap(id => {
    const card = representatives.get(id)
    return card ? [card.uid] : []
  }))]
  const used = new Set([...related, ...cards, ...[...sources.values()].flat()].map(report => report.uid))
  const result = {
    news: news.filter(report => used.has(report.uid)).map(report => ({
      ...displayRow(report, true), news_img: report.news_img, categories: [], translated_body: '',
    })),
    eventDetail: { cardIds: cards.map(report => report.uid), incidentIds: incident,
      photoIds: related.map(report => report.uid),
      sourceIds: Object.fromEntries([...sources].map(([id, group]) => [id, group.map(report => report.uid)])),
    },
  }
  cache.set(event.eventId, result)
  if (cache.size > 24) cache.delete(cache.keys().next().value)
  return result
}

function eventCardGroups(data, event) {
  const index = eventCardData(data)
  if (!index.previews.has(event.eventId)) {
    const ownIds = new Set(event.newsID)
    const pinned = (event.incidentNewsIDs ?? []).filter(id => ownIds.has(id))
    const pinnedSet = new Set(pinned)
    const rest = [...ownIds].filter(id => !pinnedSet.has(id) && index.reports.has(id))
      .sort((a, b) => index.reports.get(a).order - index.reports.get(b).order)
    const groups = groupEventCardReports(index.resolve([...pinned, ...rest]), ownIds, index.reprints)
      .map(({ report, sources }) => ({ report: displayRow(report, false),
        ...(sources.length > 1 ? { sources: sources.map(source => displayRow(source, true)) } : {}) }))
    index.previews.set(event.eventId, groups)
  }
  return index.previews.get(event.eventId)
}

function eventCardPreviews(data, events) {
  const version = eventVersion(data)
  return events.map(event => {
    const groups = eventCardGroups(data, event)
    return { ...event, reportPreview: { groups: groups.slice(0, eventReportPreviewSize), total: groups.length, version } }
  })
}

export async function getEventCardRemainder(eventId, version) {
  const data = await bootstrap()
  if (eventVersion(data) !== version) throw Object.assign(new Error('事件列表已更新，请刷新后继续。'), { status: 409 })
  const event = data.eventLibrary?.events.find(event => event.eventId === eventId)
  if (!event) throw Object.assign(new Error('没有找到这条事件'), { status: 404 })
  return eventCardGroups(data, event).slice(eventReportPreviewSize)
}

function sectionFocusReports(data, events, compact) {
  if (!events.length) return { events, reports: [] }
  const { resolve, reprints } = eventCardData(data)
  const candidates = new Map()
  const relatedIds = new Set()
  const enriched = events.map(event => {
    const pinned = resolve(event.incidentNewsIDs ?? [])
    const latest = resolve(event.newsID).sort((a, b) => b.publish_time.localeCompare(a.publish_time))
    const ordered = [...new Map([...pinned, ...resolve(event.newsID)].map(report => [report.uid, report])).values()]
      .sort((a, b) => b.publish_time.localeCompare(a.publish_time))
    const media = new Set()
    for (const report of ordered) {
      const name = report.media.trim()
      if ((!media.has(name) && name) || (report.news_img && originalReportUrl(report.news_img))) candidates.set(report.uid, report)
      media.add(name)
    }
    const groups = selectRelatedReports(latest, pinned, reprints)
    const relatedReportIds = groups.map(({ sources }) => sources.map(report => report.uid))
    for (const { sources } of groups) for (const report of sources) {
      candidates.set(report.uid, report)
      relatedIds.add(report.uid)
    }
    return { ...event, relatedReportIds }
  })
  const reports = [...candidates.values()].map(report => {
    const related = relatedIds.has(report.uid)
    return {
      ...displayRow(report, related || Boolean(report.news_img)),
      title: related ? report.translated_title || report.title : '',
      translated_body: '', categories: report.categories,
      ...(report.news_img ? { news_img: report.news_img } : {}),
    }
  })
  const entries = compact ? enriched.map(event => ({
    ...event, newsID: event.newsID.filter(id => candidates.has(id)),
  })) : enriched
  return { events: entries, reports }
}

function eventPage(data, currentFocus, history, category, offset, expectedVersion, projected = false, filters = eventHistoryFilters(new URLSearchParams())) {
  let events = currentFocus
  if (history) {
    const visible = new Set(currentFocus.map(event => event.eventId))
    events = (data.eventLibrary?.events ?? []).filter(event => !visible.has(event.eventId))
      .sort((a, b) => (b.progressAt || b.lastSeen).localeCompare(a.progressAt || a.lastSeen))
  }
  if (Object.hasOwn(CATEGORIES, category ?? '')) {
    events = events.filter(event => Object.hasOwn(event.ranks, category))
    if (!history) events.sort((a, b) => a.ranks[category] - b.ranks[category])
  }
  if (history) events = filterEventHistory(events, filters)
  const version = createHash('sha256').update(JSON.stringify([
    eventVersion(data), history, category, filters, events.map(event => event.eventId),
  ])).digest('hex')
  if (expectedVersion && expectedVersion !== version) {
    throw Object.assign(new Error('事件列表已更新，请刷新结果后继续。'), { status: 409 })
  }
  const entries = events.slice(offset, offset + focusConfig.pageSize)
  const page = { version, total: events.length, nextOffset: offset + entries.length < events.length ? offset + entries.length : null }
  if (projected) return { ...page, projected: true, events: eventCardPreviews(data, entries), news: [], reprintGroups: [] }
  const { reports, reprintGroups } = eventReports(data, entries)
  return { ...page, events: entries, news: reports.map(compactReport), reprintGroups }
}

export async function getEventPage(history, category, offset, version, projected, filters = '') {
  const data = await bootstrap()
  return eventPage(data, selectFocus(data.eventLibrary, Date.now())?.events ?? [], history, category, offset, version, projected,
    eventHistoryFilters(new URLSearchParams(filters)))
}

export async function getDraftReports() {
  const data = await bootstrap()
  const cutoff = generationCutoff(data, Date.now())
  return data.news.filter(report => report.publish_time >= cutoff).map(compactReport)
}

function generationCutoff(data, now) {
  return new Date(now + 8 * 3600000 - data.capabilities.aiWindowHours * 3600000).toISOString().replace('T', ' ').slice(0, 16)
}

function compactReport(report) {
  const { uid, newsID, categories, aliases, classification_status, media, publish_time,
    title, translated_title, body, translated_body, news_img, url } = report
  return { uid, newsID, categories, aliases, classification_status, media, publish_time,
    title, translated_title: title === translated_title ? undefined : translated_title,
    body: body === translated_body ? undefined : body, translated_body, news_img, url }
}

function compactArchiveReport(report, analysis = false) {
  return compactReport({
    ...report, body: analysis ? '' : report.body.slice(0, 280),
    translated_body: report.translated_body.slice(0, analysis ? 64 : 280), aliases: [],
  })
}

function identifier(path) {
  try { return decodeURIComponent(path.split('/')[2]) }
  catch { return '' }
}

export async function getArchiveExport(query) {
  const data = await bootstrap()
  return filterNews(data.news, searchFiltersFromURL(new URLSearchParams(query)))
}

export async function readSelectedReports(ids, sample, group, userId) {
  const { news } = await loadNews()
  const selected = new Set(sample ? analysisGroup(news, sample, group, userId) : ids)
  return news.filter(report => selected.has(report.uid))
}

function getReportSelection(selections, version, userId) {
  const entry = selections?.get(version)
  if (!entry || entry.userId !== userId) {
    throw Object.assign(new Error('报道样本已更新，请重新读取。'), { status: 409 })
  }
  selections.delete(version)
  selections.set(version, entry)
  return entry
}

function analysisSample(samples, sample, userId) {
  const entry = samples?.get(sample)
  if (!entry || entry.userId !== userId) {
    throw Object.assign(new Error('分析样本已更新，请重新读取。'), { status: 409 })
  }
  samples.delete(sample)
  samples.set(sample, entry)
  return entry.result
}

export function getAnalysisSample(sample, userId, view) {
  const result = analysisSample(summarySamples, sample, userId)
  if (!view) return result.json
  result.details ??= {}
  result.details[view] ??= JSON.stringify(packAnalysisDetail(JSON.parse(result.json), view))
  return result.details[view]
}

function analysisGroup(news, sample, group, userId) {
  const result = analysisSample(summarySamples.has(sample) ? summarySamples : analysisSamples.get(news), sample, userId)
  if (!result.references) {
    const { reportIds, groups } = JSON.parse(result.json)
    result.references = { reportIds, groups }
  }
  const packet = result.references
  const indexes = packet.groups[group]
  if (!indexes) throw Object.assign(new Error('无效的分析样本。'), { status: 400 })
  return indexes.map(index => packet.reportIds[index])
}

export async function readReportPage({ ids, sample, group, chronological, version, offset = 0 }, userId) {
  const { news } = await loadNews()
  let selections = reportSelections.get(news)
  let entry
  if (version) {
    entry = getReportSelection(selections, version, userId)
  } else {
    if (!selections) {
      selections = new Map()
      reportSelections.set(news, selections)
    }
    const selected = new Set(sample ? analysisGroup(news, sample, group, userId) : ids)
    const reports = news.filter(report => selected.has(report.uid)).sort((a, b) => chronological
      ? a.publish_time.localeCompare(b.publish_time) : b.publish_time.localeCompare(a.publish_time))
    version = randomUUID()
    entry = { userId, reports, mediaCount: new Set(reports.map(report => report.media)).size }
    selections.set(version, entry)
    if (selections.size > 16) selections.delete(selections.keys().next().value)
  }
  const rows = entry.reports.slice(offset, offset + reportPageSize)
  return { version, total: entry.reports.length, mediaCount: entry.mediaCount,
    nextOffset: offset + rows.length < entry.reports.length ? offset + rows.length : null,
    news: rows.map(report => compactReport({ ...report, body: report.translated_body, aliases: [], news_img: '' })),
  }
}

export async function exportReportSelection(version, userId) {
  const { news } = await loadNews()
  return getReportSelection(reportSelections.get(news), version, userId).reports
}

export async function getRouteSnapshot(rawScope, role, { pagedArchive = false, pagedReading = false, projected = false, compact = false, analysisUserId, analysisFormat, separateNavigation = false } = {}) {
  if (typeof rawScope !== 'string' || rawScope.length > 4096) return null
  const queryIndex = rawScope.indexOf('?')
  const scope = queryIndex < 0 ? rawScope : rawScope.slice(0, queryIndex)
  const params = new URLSearchParams(queryIndex < 0 ? '' : rawScope.slice(queryIndex + 1))
  const category = scope.slice(1)
  const validCategory = Object.hasOwn(CATEGORIES, category)
  const newsDetail = /^\/news\/[^/]+$/.test(scope)
  const eventDetail = /^\/events\/[^/]+$/.test(scope)
  const eventFeed = scope === '/events' || scope === '/events/history'
  if (!validCategory && !newsDetail && !eventDetail && !eventFeed && !['/archive', '/analytics', '/admin'].includes(scope)) return null
  const data = await bootstrap()
  const now = Date.now()
  const focus = selectFocus(data.eventLibrary, now)?.events ?? []
  const recommendations = separateNavigation ? undefined : focus.map(({ eventId, name, incident }) => compact
    ? { eventId, name: name?.trim() || incident } : { eventId, name, incident })
  const logs = scope === '/admin' && role === 'admin' ? data.logs : []
  const isLibrary = Boolean(data.eventLibrary)
  const legacy = Object.fromEntries(Object.entries(data.events).map(([key, value]) =>
    [key, { generatedAt: value.generatedAt, events: isLibrary ? [] : value.events }]))
  const libraryEvents = data.eventLibrary?.events ?? []
  let events = []
  let news = []
  let archive
  let initialAnalysis
  let initialAnalysisExpiresAt
  let slimAnalysis = false
  let archiveReports
  let sectionPreview
  let reprintGroups
  let detailPreview
  let eventPreview
  if (validCategory) {
    events = focus.filter(event => Object.hasOwn(event.ranks, category))
    if (!pagedReading || !isLibrary) {
      const linked = relatedIds(data, isLibrary ? events : data.events[category]?.events ?? [])
      news = data.news.filter(report => report.categories.includes(category) || linked.has(report.uid))
    } else if (params.get('tab') === 'ai') {
      if (projected) events = eventCardPreviews(data, events)
      else {
        const linked = relatedIds(data, events)
        news = data.news.filter(report => linked.has(report.uid))
      }
    } else {
      const filters = searchFiltersFromURL(params, false)
      const section = await sectionSelection(category, params, data.news)
      const spotlight = params.get('tab') !== 'latest' && !section.memberIds && !hasFilters(filters)
      events = spotlight ? events.sort((a, b) => a.ranks[category] - b.ranks[category]).slice(0, 10) : []
      const { news: latest, ...page } = archivePage(data, filters, true, 0, undefined, section, compact && events.length > 4)
      if (projected) {
        const focus = sectionFocusReports(data, events, compact)
        events = focus.events
        archiveReports = focus.reports
        reprintGroups = []
      } else {
        const related = eventReports(data, events)
        news = related.reports
        reprintGroups = related.reprintGroups
      }
      sectionPreview = { page: { ...page, news: latest }, topics: section.topics, publishers: data.categories[category].media }
    }
  } else if (eventDetail && !eventFeed) {
    events = libraryEvents.filter(event => event.eventId === identifier(scope))
    if (compact && events.length) {
      const detail = projectEventDetail(data, events[0])
      archiveReports = detail.news
      detailPreview = detail.eventDetail
      reprintGroups = []
    } else {
      const ids = relatedIds(data, events)
      news = data.news.filter(report => ids.has(report.uid))
    }
  } else if (newsDetail) {
    const id = identifier(scope)
    const target = data.news.find(report => report.uid === id || report.aliases.includes(id))
    if (target) {
      events = libraryEvents.filter(event => event.newsID.includes(target.uid))
      news = [target, ...data.news.filter(report => report.uid !== target.uid &&
        report.categories.some(category => target.categories.includes(category))).slice(0, 3)]
    }
  } else if (eventFeed && pagedReading && isLibrary) {
    const { events: entries, news: rows, reprintGroups: groups, ...page } = eventPage(data, focus,
      scope === '/events/history', params.get('category'), 0, undefined, projected, eventHistoryFilters(params))
    events = entries
    archiveReports = rows
    reprintGroups = groups
    eventPreview = page
  } else if (eventFeed) {
    const visible = new Set(focus.map(event => event.eventId))
    events = scope === '/events' ? focus : libraryEvents.filter(event => !visible.has(event.eventId))
    if (scope === '/events/history') events = filterEventHistory(events, eventHistoryFilters(params))
    const ids = relatedIds(data, events)
    // Live event drafts can reference unbound news from the generation window.
    const cutoff = generationCutoff(data, now)
    news = data.news.filter(report => ids.has(report.uid) || (role === 'admin' && scope === '/events' && report.publish_time >= cutoff))
  } else if (scope === '/archive' || scope === '/analytics') {
    const filters = searchFiltersFromURL(params)
    const analysis = scope === '/analytics' || params.get('view') === 'analysis'
    slimAnalysis = analysis
    archive = { publishers: [...new Set(data.news.map(report => report.media).filter(Boolean))] }
    if (analysis && pagedArchive) {
      archive.analytics = true
    } else if (!analysis && pagedArchive) {
      const { news: reports, cardIds, sourceIds, ...page } = archivePage(data, filters, true, 0)
      archiveReports = reports
      Object.assign(archive, { cardIds, sourceIds, page })
    } else {
      const usedFilters = analysis ? { ...blankFilters, query: filters.query, legacyKeywords: filters.legacyKeywords } : filters
      news = filterNews(data.news, usedFilters)
      if (!analysis) {
        const { cards, sources } = foldReprints(news)
        archive.cardIds = cards.map(report => report.uid)
        archive.sourceIds = Object.fromEntries([...sources].map(([id, reports]) => [id, reports.map(report => report.uid)]))
      }
    }
    if (analysis && archive.analytics && analysisUserId && ['summary', 'preview'].includes(analysisFormat)) {
      ({ initialAnalysis, initialAnalysisExpiresAt } = await readInitialAnalysis(data.news, filters, scope, analysisUserId, analysisFormat, now))
    } else if (scope === '/analytics' && !hasFilters(filters)) {
      try {
        const result = analysisUserId ? await readPreparedAnalysis(data.news, '24h', now) : await recentAnalysis(data.news, now)
        initialAnalysis = JSON.parse(attachAnalysisSample(data.news, analysisUserId, result, analysisFormat))
      }
      catch (error) { if (error.status !== 503) throw error }
    }
  }
  const reports = archiveReports ?? (archive ? news.map(report => compactArchiveReport(report, slimAnalysis)) : news.map(compactReport))
  return { ...data, news: reports, logs, events: legacy, recommendations, archive, initialAnalysis, initialAnalysisExpiresAt, section: sectionPreview, reprintGroups,
    eventPage: eventPreview, eventDetail: detailPreview,
    eventLibrary: data.eventLibrary && { ...data.eventLibrary, events } }
}
