import type { Event } from './types.ts'
import { normalizeEventIcon } from '../shared/event-icons.mjs'
import { normalizeQuotes } from './lib.ts'

export interface EventDraft extends Event {
  index: number
  complete: boolean
  titleComplete: boolean
  descriptionComplete: boolean
}
type Node = { value?: unknown; complete: boolean; fields?: Record<string, Node>; items?: Node[] }
const cleanTitle = (text: string) => text.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u20E3]/gu, '').trim()

// Read a JSON prefix without inventing closing quotes or completing partial IDs.
// String values can grow in place; links are added only after an ID is complete.
export function parseEventDrafts(source: string): EventDraft[] {
  const text = source.trimStart().replace(/^```(?:json)?\s*/, '')
  let cursor = 0
  const space = () => { while (/\s/.test(text[cursor] || '') && cursor < text.length) cursor++ }
  function string(): Node {
    cursor++
    let value = ''
    while (cursor < text.length) {
      const char = text[cursor++]
      if (char === '"') return { value, complete: true }
      if (char !== '\\') { value += char; continue }
      if (cursor >= text.length) break
      const escape = text[cursor++]
      if (escape === 'u') {
        const digits = text.slice(cursor, cursor + 4)
        if (!/^[\da-fA-F]{4}$/.test(digits)) break
        value += String.fromCharCode(parseInt(digits, 16)); cursor += 4
      } else {
        const escapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
        if (!(escape in escapes)) break
        value += escapes[escape]
      }
    }
    return { value: value.replace(/[\uD800-\uDBFF]$/, ''), complete: false }
  }
  function read(depth = 0): Node | undefined {
    if (depth > 20) return undefined
    space()
    const char = text[cursor]
    if (!char) return undefined
    if (char === '"') return string()
    if (char === '{') {
      cursor++
      const fields: Record<string, Node> = Object.create(null)
      while (cursor < text.length) {
        space()
        if (text[cursor] === '}') { cursor++; return { fields, complete: true } }
        if (text[cursor] !== '"') break
        const key = string()
        if (!key.complete) break
        space()
        if (text[cursor++] !== ':') break
        const child = read(depth + 1)
        if (!child) break
        fields[key.value as string] = child
        if (!child.complete) break
        space()
        if (text[cursor] === ',') { cursor++; continue }
        if (text[cursor] !== '}') break
      }
      return { fields, complete: false }
    }
    if (char === '[') {
      cursor++
      const items: Node[] = []
      while (cursor < text.length) {
        space()
        if (text[cursor] === ']') { cursor++; return { items, complete: true } }
        const child = read(depth + 1)
        if (!child) break
        items.push(child)
        if (!child.complete) break
        space()
        if (text[cursor] === ',') { cursor++; continue }
        if (text[cursor] !== ']') break
      }
      return { items, complete: false }
    }
    const token = text.slice(cursor).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/)?.[0]
    if (!token) return undefined
    cursor += token.length
    return { value: JSON.parse(token), complete: /[\s,}\]]/.test(text[cursor] || '') }
  }
  const root = read(), events = root?.items || root?.fields?.events?.items || []
  return events.flatMap((node, index) => {
    const fields = node.fields
    if (typeof fields?.incident?.value !== 'string') return []
    const incident = normalizeQuotes(cleanTitle(fields.incident.value))
    if (!incident) return []
    const description = typeof fields.description?.value === 'string' ? normalizeQuotes(fields.description.value) : ''
    const newsID = [...new Set((fields.newsID?.items || []).filter(item => item.complete && (typeof item.value === 'string' || typeof item.value === 'number')).map(item => String(item.value)))]
    const incidentNewsIDs = [...new Set((fields.incidentNewsIDs?.items ?? [])
      .flatMap(item => item.complete && typeof item.value === 'string' ? [item.value] : []))].slice(0, 2)
    const lucide = normalizeEventIcon(fields.lucide?.complete ? fields.lucide.value : undefined)
    return [{ index, lucide, incident, description, newsID, incidentNewsIDs, complete: node.complete, titleComplete: fields.incident.complete, descriptionComplete: fields.description?.complete || false }]
  })
}
