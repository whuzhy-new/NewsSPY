import { parseNewsDate } from './news-text.mjs'

const WINDOW_MS = 6 * 60 * 60 * 1000
const MIN_SUMMARY_LENGTH = 40
const MIN_SIMILARITY = 0.85
const MIN_LEAD_SIMILARITY = 0.78
const SHARED_LEAD_LENGTH = 150
const SHARED_LEAD_WINDOW_MS = 30 * 60 * 1000
const SHARED_LEAD_SIMILARITY = 0.83

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function reprintTitle(text) {
  return text.normalize('NFKC').replace(/[「」『』“”‘’]/gu, '').trim().replace(/\s+/g, ' ').toLowerCase()
    .replace(/(?<=\p{Script=Han}) +| +(?=\p{Script=Han})/gu, '')
    .replace(/(?<=\p{Script=Han}),(?=\p{Script=Han})/gu, '')
    .replace(/(?<!\.)[。.]$/u, '')
}

function summary(chars) {
  const pairs = new Map()
  for (let i = 1; i < chars.length; i++) {
    const pair = chars[i - 1] + chars[i]
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
  }
  return { chars, pairs }
}

function similar(a, b, minimum = MIN_SIMILARITY) {
  const size = a.chars.length + b.chars.length - 2
  if (2 * (Math.min(a.chars.length, b.chars.length) - 1) < minimum * size) return false
  let overlap = 0
  for (const [pair, count] of a.pairs) overlap += Math.min(count, b.pairs.get(pair) ?? 0)
  return 2 * overlap >= minimum * size
}

function summariesMatch(a, b) {
  const [shorter, longer] = a.chars.length <= b.chars.length ? [a, b] : [b, a]
  const length = shorter.chars.length
  if (length < MIN_SUMMARY_LENGTH) return false
  if (similar(shorter, longer)) return true
  // For a clipped summary, compare only as much of the lead as we have.
  return length <= longer.chars.length * 0.8
    && similar(shorter, summary(longer.chars.slice(0, length)), MIN_LEAD_SIMILARITY)
}

export function originalReportUrl(value) {
  try {
    const url = new URL(value)
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) return url.href
  } catch { /* Keep records with unusable original links visible on their own. */ }
}

function reportText(news) {
  return news.translated_body?.trim() || news.body?.trim() || ''
}

function candidateSummary(item) {
  return item.text ??= summary(Array.from(normalize(reportText(item.news))))
}

function sharedLeadMatches(a, b) {
  if (Math.abs(a.time - b.time) > SHARED_LEAD_WINDOW_MS) return false
  const lead = item => {
    const chars = candidateSummary(item).chars
    return chars.length < SHARED_LEAD_LENGTH ? null : (item.lead ??= summary(chars.slice(0, SHARED_LEAD_LENGTH)))
  }
  const left = lead(a)
  const right = lead(b)
  if (!left || !right) return false
  // The same dispatch may be edited to add different background after its lead.
  const numbers = text => text.chars.join('').match(/\d+/g)?.join(',') ?? ''
  return numbers(left) === numbers(right) && similar(left, right, SHARED_LEAD_SIMILARITY)
}

function briefMatches(a, b, title) {
  // A one-line flash may repeat the headline and credit the original outlet.
  function briefText(item, other) {
    const text = reprintTitle(reportText(item.news))
    const credit = `(${reprintTitle(other.media)})`
    const credited = text.endsWith(credit) && reprintTitle(text.slice(0, -credit.length)) === title
    return { empty: !text, credited, repeatsTitle: text === title || credited }
  }

  const left = briefText(a, b)
  const right = briefText(b, a)
  return (left.repeatsTitle && right.repeatsTitle)
    || (left.empty && right.credited)
    || (right.empty && left.credited)
}

function sameHeadlineWithoutSummaries(a, b) {
  const original = reprintTitle(a.title || '')
  return Boolean(original) && original === reprintTitle(b.title || '') && !reportText(a) && !reportText(b)
}

/** Fold the filtered reading list before pagination, without editing any news record. */
export function foldReprints(input, { allowMissingSummaries = false, allowSharedLead = false } = {}) {
  const cards = []
  const sources = new Map()
  const buckets = new Map()
  for (const news of input) {
    const title = reprintTitle(news.translated_title || news.title)
    const time = parseNewsDate(news.publish_time).getTime()
    const media = news.media.trim().toLowerCase()
    if (title && media && Number.isFinite(time) && originalReportUrl(news.url)) {
      const groups = buckets.get(title) ?? []
      const item = { news, time, media }
      // Require every pair to match: a chain of near matches must not join distinct stories.
      const match = groups.find(group => group.every(other => {
        if (other.media === media || Math.abs(time - other.time) > WINDOW_MS) return false
        return (allowMissingSummaries && sameHeadlineWithoutSummaries(news, other.news)) ||
          summariesMatch(candidateSummary(item), candidateSummary(other)) || briefMatches(item, other, title) ||
          (allowSharedLead && sharedLeadMatches(item, other))
      }))
      if (match) {
        match.push(item)
        const representative = match[0].news
        const existing = sources.get(representative.uid)
        if (existing) existing.push(news)
        else sources.set(representative.uid, [representative, news])
        continue
      }
      groups.push([item])
      buckets.set(title, groups)
    }
    cards.push(news)
  }
  return { cards, sources }
}

export function indexReprints(sources) {
  const index = new Map()
  for (const group of sources.values()) {
    for (const report of group) index.set(report.uid, group)
  }
  return index
}

export function foldEventReprints(input, reprintIndex) {
  const linked = new Set(input.map(report => report.uid))
  const reports = input.flatMap(report => reprintIndex?.get(report.uid) ?? [report])
  const oldestFirst = [...new Map(reports.map(report => [report.uid, report])).values()]
    .sort((a, b) => a.publish_time.localeCompare(b.publish_time))
  const folded = foldReprints(oldestFirst, { allowMissingSummaries: true, allowSharedLead: true })
  const { sources } = folded
  const cards = folded.cards.filter(card => {
    if ((sources.get(card.uid) ?? [card]).some(report => linked.has(report.uid))) return true
    sources.delete(card.uid)
    return false
  })
  // Use the earliest report both for the displayed time and its position in the timeline.
  cards.sort((a, b) => b.publish_time.localeCompare(a.publish_time))
  const representatives = new Map()
  for (const card of cards) {
    for (const report of sources.get(card.uid) ?? [card]) representatives.set(report.uid, card)
  }
  return { cards, sources, representatives }
}

export function selectRelatedReports(reports, pinned, reprintIndex) {
  const { cards, sources, representatives } = foldEventReprints([...reports, ...pinned], reprintIndex)
  const selected = pinned.length ? [...new Set(pinned.map(report => representatives.get(report.uid)))] : cards
  return selected.slice(0, 2).map(report => ({ report, sources: sources.get(report.uid) ?? [report] }))
}

export const eventReportPreviewSize = 6

export function groupEventCardReports(reports, ownIds, reprintIndex) {
  const { representatives, sources } = foldEventReprints(reports, reprintIndex)
  const cards = [...new Set(reports.map(report => representatives.get(report.uid) ?? report))]
  const groups = cards.map(report => ({ report, sources: sources.get(report.uid) ?? [report] }))
  const ownReport = group => group.sources.some(report => ownIds.has(report.uid))
  const local = groups.filter(ownReport)
  const cross = groups.filter(group => !ownReport(group))
  const crossPreview = Math.min(cross.length, 2)
  const localPreview = eventReportPreviewSize - crossPreview
  return [...local.slice(0, localPreview), ...cross.slice(0, crossPreview), ...local.slice(localPreview), ...cross.slice(crossPreview)]
}

