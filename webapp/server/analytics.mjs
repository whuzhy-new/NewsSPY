import { createHash } from 'node:crypto'
import { tokenize } from './nlp.mjs'
import { entities, phrases, generic } from './analysis-dictionary.mjs'
import categoryLabels from '../shared/categories.json' with { type: 'json' }

const HOUR = 3600000, DAY = HOUR * 24
const featureCache = new Map()
const collator = new Intl.Collator('zh-CN')
const stamp = value => new Date(value).toISOString()
const key = (prefix, value) => `${prefix}:${createHash('sha256').update(value).digest('hex').slice(0, 12)}`
const unique = values => [...new Set(values)]
const sorted = values => [...values].sort((a, b) => b.value - a.value || collator.compare(a.name, b.name))
export function newsTime(value) {
  let text = String(value || '').trim().replace(' ', 'T')
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text)
  if (!parts) return NaN
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = parts
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  if (calendar.getUTCFullYear() !== Number(year) || calendar.getUTCMonth() + 1 !== Number(month) || calendar.getUTCDate() !== Number(day) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return NaN
  if (!text.includes('T')) text += 'T00:00:00'
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}+08:00`)
}
function aliasMatcher(alias) {
  if (/^[a-z0-9 .-]+$/i.test(alias)) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const expression = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i')
    return text => expression.test(text)
  }
  return text => text.includes(alias)
}
const searchableEntities = entities.map(entity => ({ ...entity, matchers: entity.aliases.map(aliasMatcher) }))
function features(row) {
  const title = row.translated_title || row.title || ''
  const body = (row.translated_body || row.body || '').slice(0, 600)
  const signature = `${title}\0${body}`
  const cached = featureCache.get(signature)
  if (cached) return cached
  const text = `${title} ${body}`.toLowerCase()
  const loweredTitle = title.toLowerCase()
  const matches = searchableEntities.filter(entity => entity.matchers.some(matches => matches(text)))
  const titleMatches = matches.filter(entity => entity.matchers.some(matches => matches(loweredTitle)))
  const canonical = new Map()
  for (const entity of matches) for (const alias of entity.aliases) canonical.set(alias, entity.name)
  const normalize = tokens => unique(tokens.map(word => /^(ai|人工智慧)$/i.test(word) ? '人工智能' : canonical.get(word) || word).filter(word => !generic.has(word)))
  const terms = normalize(tokenize(text))
  const titleTerms = normalize(tokenize(title))
  for (const phrase of phrases) {
    if (text.includes(phrase)) terms.push(phrase)
    if (title.includes(phrase)) titleTerms.push(phrase)
  }
  for (const entity of matches) if (entity.type !== 'place') terms.push(entity.name)
  for (const entity of titleMatches) titleTerms.push(entity.name)
  const result = { terms: unique(terms), titleTerms: unique(titleTerms), entities: matches.map(entity => `${entity.type}:${entity.name}`) }
  if (featureCache.size >= 12000) featureCache.delete(featureCache.keys().next().value)
  featureCache.set(signature, result)
  return result
}
export function resolveWindow(news, options = {}) {
  const now = options.now ?? Date.now()
  let first = Infinity, last = -Infinity
  for (const row of news) {
    const time = newsTime(row.publish_time)
    if (Number.isFinite(time) && time <= now) {
      first = Math.min(first, time)
      last = Math.max(last, time)
    }
  }
  return windowForBounds(options, now, first, last)
}
function windowForBounds(options, now, first, last) {
  const hasReports = first !== Infinity
  const period = options.period || 'all'
  if (!['24h', '7d', '30d', 'all', 'custom'].includes(period)) throw Object.assign(new Error('无效的分析时段'), { status: 400 })
  let end = now + 1, start
  if (period === 'custom') {
    start = options.start ? newsTime(options.start) : hasReports ? first : now - DAY
    end = options.end ? newsTime(options.end) : now + 1
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > DAY * 365 * 30) throw Object.assign(new Error('请选择有效的起止时间'), { status: 400 })
    end = Math.min(end, now + 1)
    if (start >= end) throw Object.assign(new Error('分析时段不能完全位于未来'), { status: 400 })
  } else if (period === 'all') {
    start = hasReports ? first : now - DAY
    // Full-history windows end at the last observed minute, not months of empty future bins.
    end = hasReports ? last + 60000 : now + 1
  } else start = end - ({ '24h': DAY, '7d': DAY * 7, '30d': DAY * 30 }[period])
  if (end <= start) end = start + 60000
  const duration = end - start
  const unit = duration <= DAY * 3 ? HOUR : duration <= DAY * 180 ? DAY : DAY * 7
  return { period, start, end, previousStart: start - duration, previousEnd: start, unit, bucketCount: Math.ceil(duration / unit) }
}
function change(current, previous) {
  return { current, previous, delta: current - previous, percent: previous >= 3 ? Math.round((current - previous) / previous * 1000) / 10 : null,
    state: !previous && current >= 3 ? 'new' : previous < 3 ? 'small' : current > previous ? 'up' : current < previous ? 'down' : 'stable' }
}
function wordIndex(rows) {
  const index = new Map()
  rows.forEach(row => row.feature.terms.forEach(term => {
    if (!index.has(term)) index.set(term, [])
    index.get(term).push(row)
  }))
  return index
}
function serial(rows) { return rows.map(row => row.id) }
function miniSeries(rows, window, count = 12) {
  const bins = Array(count).fill(0)
  rows.forEach(row => { const index = Math.min(count - 1, Math.floor((row.time - window.start) / (window.end - window.start) * count)); if (index >= 0) bins[index]++ })
  return bins
}
function topicRows(current, previous, window) {
  const index = wordIndex(current), baseline = wordIndex(previous)
  const vocabulary = new Set([...phrases, ...entities.filter(entity => entity.type !== 'place').map(entity => entity.name)])
  const places = new Set(entities.filter(entity => entity.type === 'place').map(entity => entity.name))
  const publisherTerms = new Set(['新华社','路透社','法新社','通讯社','中新网','中央社','财联社','联合早报','界面新闻','华尔街见闻','同花顺','星期日','星期六','星期天','新闻社','分析师','消息人士'])
  const candidates = [...index].filter(([name, rows]) => rows.length >= 2 && !places.has(name) && !publisherTerms.has(name) && (vocabulary.has(name) || name.length >= 3)).map(([name, rows]) => {
    const before = baseline.get(name) || []
    const mediaCount = new Set(rows.map(row => row.media)).size
    const growth = Math.log2((rows.length + 2) / (before.length + 2))
    const specificity = name.length > 3 || phrases.includes(name) ? 1.2 : 1
    return { name, rows, mediaCount, score: Math.log1p(rows.length) * (1 + Math.min(mediaCount, 8) * .1) * (1 + Math.max(-.5, Math.min(growth, 3)) * .35) * specificity }
  }).sort((a, b) => b.score - a.score || collator.compare(a.name, b.name))
  const groups = []
  const used = new Set()
  for (const candidate of candidates) {
    if (used.has(candidate.name)) continue
    used.add(candidate.name)
    const ids = new Set(serial(candidate.rows))
    const aliases = [candidate.name]
    // Strong overlap only; do not chain weakly related words into a giant topic.
    for (const other of candidates) {
      if (used.has(other.name)) continue
      if (Math.min(ids.size, other.rows.length) / Math.max(ids.size, other.rows.length) < .75) continue
      let overlap = 0
      for (const row of other.rows) if (ids.has(row.id)) overlap++
      if (overlap >= 2 && overlap / (ids.size + other.rows.length - overlap) >= .75) {
        aliases.push(other.name); used.add(other.name)
        other.rows.forEach(row => ids.add(row.id))
      }
      if (aliases.length >= 4) break
    }
    const rows = current.filter(row => ids.has(row.id))
    const before = previous.filter(row => aliases.some(term => row.feature.terms.includes(term)))
    groups.push({ id: key('topic', [...aliases].sort().join('|')), name: aliases.slice(0, 2).join(' · '), terms: aliases, value: rows.length,
      mediaCount: new Set(rows.map(row => row.media)).size, ids: serial(rows), change: change(rows.length, before.length), series: miniSeries(rows, window), score: candidate.score })
    if (groups.length >= 16) break
  }
  return { topics: groups, index, baseline }
}
function similarityGroups(rows) {
  const df = new Map()
  rows.forEach(row => row.feature.titleTerms.forEach(term => df.set(term, (df.get(term) || 0) + 1)))
  const weights = new Map([...df].map(([term, count]) => [term, Math.log(1 + rows.length / count)]))
  const squares = new Map([...weights].map(([term, weight]) => [term, weight ** 2]))
  const groups = [], postings = new Map()
  for (const row of [...rows].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id))) {
    const terms = row.feature.titleTerms
    const headline = row.title.replace(/[\s\p{P}]/gu, '')
    const norm = Math.sqrt(terms.reduce((sum, term) => sum + squares.get(term), 0))
    const candidateIds = new Set()
    for (const term of terms) {
      const candidates = postings.get(term)
      if (!candidates) continue
      for (let i = Math.max(0, candidates.length - 60); i < candidates.length; i++) candidateIds.add(candidates[i])
    }
    let best = null, bestScore = .66
    for (const index of candidateIds) {
      const group = groups[index]
      if (Math.abs(row.time - group.anchor.time) > DAY * 3) continue
      let score = 1
      if (headline !== group.headline) {
        let common = 0, dot = 0
        for (const term of terms) if (group.terms.has(term)) { common++; dot += squares.get(term) }
        if (common < 3) continue
        score = dot / (norm * group.norm || 1)
      }
      if (score > bestScore) { best = index; bestScore = score }
    }
    if (best !== null) groups[best].rows.push(row)
    else {
      const index = groups.length
      groups.push({ anchor: row, headline, rows: [row], terms: new Set(terms), norm })
      terms.forEach(term => { if (!postings.has(term)) postings.set(term, []); postings.get(term).push(index) })
    }
  }
  return groups.filter(group => group.rows.length > 1).map(group => ({ id: key('group', serial(group.rows).sort().join('|')), title: group.anchor.title,
    ids: serial(group.rows), count: group.rows.length, mediaCount: new Set(group.rows.map(row => row.media)).size,
    firstAt: stamp(group.rows[0].time), lastAt: stamp(group.rows.at(-1).time), terms: [...group.terms].slice(0, 5) }))
    .sort((a, b) => b.mediaCount - a.mediaCount || b.count - a.count || b.lastAt.localeCompare(a.lastAt))
}

export function analyzeNews(news, options = {}) {
  const now = options.now ?? Date.now()
  const seen = new Set(), uniqueRows = []
  let invalidTime = 0, future = 0, first = Infinity, last = -Infinity
  for (const row of news) {
    const id = row.uid || row.newsID || row.url
    if (!id || seen.has(id)) continue
    seen.add(id)
    const time = newsTime(row.publish_time)
    if (!Number.isFinite(time)) { invalidTime++; continue }
    if (time > now) { future++; continue }
    first = Math.min(first, time)
    last = Math.max(last, time)
    uniqueRows.push({ ...row, id, time, title: row.translated_title || row.title || '' })
  }
  const window = windowForBounds(options, now, first, last)
  const current = uniqueRows.filter(row => row.time >= window.start && row.time < window.end).sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
  const previous = uniqueRows.filter(row => row.time >= window.previousStart && row.time < window.previousEnd)
  for (const row of [...current, ...previous]) row.feature = features(row)
  const { topics, index, baseline } = topicRows(current, previous, window)
  if (!previous.length) topics.sort((a, b) => b.value - a.value || b.mediaCount - a.mediaCount)
  const minCount = Math.max(1, Math.min(200, Number(options.minCount) || 2))
  const maxWords = Math.max(10, Math.min(500, Number(options.maxWords) || 80))
  const words = sorted([...index].map(([name, rows]) => ({ name, value: rows.length }))).slice(0, maxWords)
    .map(({ name, value }) => ({ name, value, ids: serial(index.get(name)), previous: baseline.get(name)?.length ?? 0 }))
  const eligible = words.filter(word => word.value >= minCount).slice(0, 45)
  const eligibleSet = new Set(eligible.map(word => word.name))
  const edges = new Map()
  for (const row of current) {
    const tokens = row.feature.terms.filter(term => eligibleSet.has(term))
    for (let i = 0; i < tokens.length; i++) for (let j = i + 1; j < tokens.length; j++) {
      const pair = [tokens[i], tokens[j]].sort().join('\0')
      if (!edges.has(pair)) edges.set(pair, [])
      edges.get(pair).push(row.id)
    }
  }
  const frequency = new Map(words.map(word => [word.name, word.value]))
  const links = [...edges].filter(([, ids]) => ids.length >= minCount).map(([pair, ids]) => {
    const [source, target] = pair.split('\0')
    return { source, target, value: ids.length, strength: ids.length / (frequency.get(source) + frequency.get(target) - ids.length), ids }
  }).sort((a, b) => b.strength - a.strength || b.value - a.value).slice(0, 140)
  const buckets = Array.from({ length: window.bucketCount }, (_, i) => ({ start: window.start + i * window.unit, end: Math.min(window.end, window.start + (i + 1) * window.unit), count: 0, previous: 0, ids: [], previousIds: [] }))
  current.forEach(row => { const bucket = buckets[Math.floor((row.time - window.start) / window.unit)]; if (bucket) { bucket.count++; bucket.ids.push(row.id) } })
  previous.forEach(row => { const bucket = buckets[Math.floor((row.time - window.previousStart) / window.unit)]; if (bucket) { bucket.previous++; bucket.previousIds.push(row.id) } })
  const mediaMap = new Map()
  current.forEach(row => { if (!mediaMap.has(row.media)) mediaMap.set(row.media, []); mediaMap.get(row.media).push(row) })
  const previousMedia = new Map()
  for (const row of previous) previousMedia.set(row.media, (previousMedia.get(row.media) ?? 0) + 1)
  const topicIdSets = topics.map(topic => new Set(topic.ids))
  const media = sorted([...mediaMap].map(([name, rows]) => ({ name, value: rows.length, share: current.length ? rows.length / current.length : 0, ids: serial(rows),
    change: change(rows.length, previousMedia.get(name) ?? 0), topicCount: topicIdSets.filter(ids => rows.some(row => ids.has(row.id))).length })))
  const matrixTopics = topics.slice(0, 8), matrixMedia = media.slice(0, 12)
  const cells = matrixMedia.flatMap((medium, y) => {
    const ids = new Set(medium.ids)
    return matrixTopics.map((topic, x) => { const matches = topic.ids.filter(id => ids.has(id)); return { x, y, count: matches.length, share: matches.length / medium.value, ids: matches } })
  })
  const entityMap = new Map()
  current.forEach(row => row.feature.entities.forEach(id => { if (!entityMap.has(id)) entityMap.set(id, []); entityMap.get(id).push(row) }))
  const previousEntities = new Map()
  for (const row of previous) for (const id of row.feature.entities) previousEntities.set(id, (previousEntities.get(id) ?? 0) + 1)
  const entityRows = [...entityMap].map(([id, rows]) => ({ id, type: id.split(':')[0], name: id.slice(id.indexOf(':') + 1), value: rows.length, ids: serial(rows),
    mediaCount: new Set(rows.map(row => row.media)).size, series: miniSeries(rows, window), change: change(rows.length, previousEntities.get(id) ?? 0) }))
    .sort((a, b) => b.value - a.value || collator.compare(a.name, b.name))
  const groups = similarityGroups(current)
  const categories = Object.keys(categoryLabels).map(name => { const rows = current.filter(row => row.categories?.includes(name)); return { name, value: rows.length, ids: serial(rows) } })
  return {
    version: 2, generatedAt: stamp(now), analyzedCount: current.length, ids: serial(current),
    window: { period: window.period, start: stamp(window.start), end: stamp(window.end), previousStart: stamp(window.previousStart), previousEnd: stamp(window.previousEnd), unit: window.unit === HOUR ? 'hour' : window.unit === DAY ? 'day' : 'week' },
    summary: { reports: change(current.length, previous.length), media: change(media.length, new Set(previous.map(row => row.media)).size), topicCount: topics.length, groupCount: groups.length,
      groupedReports: unique(groups.flatMap(group => group.ids)).length, entities: entityRows.length },
    timeline: buckets.map(bucket => ({ start: stamp(bucket.start), end: stamp(bucket.end), count: bucket.count, previous: bucket.previous, status: bucket.count ? 'observed' : 'unobserved', ids: bucket.ids, previousIds: bucket.previousIds })),
    topics, media, categories, matrix: { topics: matrixTopics.map(({ id, name }) => ({ id, name })), media: matrixMedia.map(({ name, value }) => ({ name, value })), cells },
    groups, entities: entityRows, words, nodes: eligible, links,
    quality: { scopeCount: uniqueRows.length, invalidTime, future, withSummary: current.filter(row => row.translated_body || row.body).length,
      emptyBuckets: buckets.filter(bucket => !bucket.count).length, coverage: 'unverified', comparisonHasRecords: previous.length > 0,
      textScope: '标题与摘要前600字；每词每篇计一次', categoryCounting: '同一新闻可属于多个栏目，全局按新闻ID去重' },
  }
}
