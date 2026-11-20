import type { Category, Event, EventData, News } from './types.ts'

export type EventReference = { category: Category; event: Event }
export type EventConnection = EventReference & { index: number }

export function eventHref({ category, event }: EventReference) {
  return event.eventId ? `/events/${event.eventId}` : `/${category}?tab=ai&event=${encodeURIComponent(event.incident)}`
}

export function reportGroupIds(sources: ReadonlyMap<string, readonly Pick<News, 'uid'>[]>) {
  const groups = new Map<string, string>()
  for (const [id, reports] of sources) {
    for (const report of reports) groups.set(report.uid, id)
  }
  return groups
}

function titleBigrams(title: string) {
  const characters = Array.from(title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))
  return new Set(characters.slice(1).map((character, index) => characters[index] + character))
}

function sharedCount<T>(a: ReadonlySet<T>, b: ReadonlySet<T>) {
  let shared = 0
  for (const item of a) if (b.has(item)) shared++
  return shared
}

export function connectEvents(events: Record<Category, EventData>, groups: ReadonlyMap<string, string>) {
  const candidates = (Object.entries(events) as [Category, EventData][]).flatMap(([category, summary]) =>
    summary.events.map((event, index) => ({
      reference: { category, event, index },
      reports: new Set(event.newsID.map(id => groups.get(id) ?? id)),
      title: titleBigrams(event.incident),
    })))
  const matches = new Map<Event, { connection: EventConnection; shared: number; similarity: number }[]>()

  for (const [index, a] of candidates.entries()) {
    for (const b of candidates.slice(index + 1)) {
      if (a.reference.category === b.reference.category) continue
      const shared = sharedCount(a.reports, b.reports)
      if (!shared) continue
      const common = sharedCount(a.title, b.title)
      const similarity = common / Math.min(a.title.size, b.title.size)
      const substantialOverlap = shared >= 2 && shared * 2 >= Math.min(a.reports.size, b.reports.size)
      // A report can cover several subjects. Require compatible titles even when they share references.
      if (common < 4 || similarity < (substantialOverlap ? 0.20 : 0.40)) continue
      for (const [from, to] of [[a, b], [b, a]]) {
        const links = matches.get(from.reference.event) ?? []
        links.push({ connection: to.reference, shared, similarity })
        matches.set(from.reference.event, links)
      }
    }
  }
  return new Map([...matches].map(([event, links]) => [
    event,
    links.sort((a, b) => b.shared - a.shared || b.similarity - a.similarity || a.connection.index - b.connection.index)
      .map(link => link.connection),
  ]))
}
