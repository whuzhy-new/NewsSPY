import { eventTitleKey } from './news-text.mjs'

export const fallbackCount = 6
export const briefCount = 14
export const featureCount = 12
export const categoryPageLimit = 5
export const categoryLatestLimit = 40

export function homeEventKeys(event) {
  const titles = [event.name, event.incident].flatMap(title => {
    const key = title && eventTitleKey(title)
    return key ? [`title:${key}`] : []
  })
  return event.eventId ? [`id:${event.eventId}`, ...titles] : titles
}

export function pickHomeHighlights(events) {
  const selected = [], used = new Set()
  for (const event of events) {
    const keys = homeEventKeys(event)
    if (keys.some(key => used.has(key))) continue
    keys.forEach(key => used.add(key))
    selected.push(event)
    if (selected.length === featureCount) break
  }
  return selected
}

export function allocateHomeEvents(categories, events, highlights) {
  const used = new Set(highlights.flatMap(homeEventKeys))
  const sections = categories.map(category => ({
    category, selected: [], next: 0,
    ranked: events.filter(event => Object.hasOwn(event.ranks, category))
      .sort((a, b) => a.ranks[category] - b.ranks[category]),
  }))
  for (let page = 0; page < categoryPageLimit; page++) {
    for (const section of sections) {
      while (section.next < section.ranked.length) {
        const event = section.ranked[section.next++]
        const keys = homeEventKeys(event)
        if (keys.some(key => used.has(key))) continue
        keys.forEach(key => used.add(key))
        section.selected.push(event)
        break
      }
    }
  }
  return sections.map(({ category, selected }) => [category, selected])
}
