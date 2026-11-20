export const normalizeQuotes = (value) => value.replaceAll('“', '「').replaceAll('”', '」')

export const eventTitleKey = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** Prefer a short event name that adds context to the progress headline. */
export function distinctEventName(name, incident) {
  if (!name?.trim()) return undefined
  const label = eventTitleKey(name)
  const headline = eventTitleKey(incident)
  if (!label || label === headline) return undefined
  const minLength = Math.min(label.length, headline.length)
  const maxLength = Math.max(label.length, headline.length)
  if (minLength >= 18 && maxLength - minLength <= 3) {
    let start = 0
    while (start < minLength && label[start] === headline[start]) start++
    let end = 0
    while (end < minLength - start && label.at(-1 - end) === headline.at(-1 - end)) end++
    if (maxLength - start - end <= 3) return undefined
  }
  return name.trim()
}

export function parseNewsDate(value) {
  const normalized = value.trim().replace(' ', 'T')
  return new Date(!normalized || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}+08:00`)
}
