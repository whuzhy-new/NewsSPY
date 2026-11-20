import fs from 'node:fs/promises'
import path from 'node:path'
import { ROOT } from './data.mjs'
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
export const stopwords = new Set(['新闻', '表示', '记者', '报道', '今天', '目前', '已经', '相关', '今年', '根据'])
for (const file of ['resources/scu_stopwords.txt', 'stopwords-en.txt']) {
  try { (await fs.readFile(path.join(ROOT, file), 'utf8')).split(/\r?\n/).forEach(word => stopwords.add(word.trim().toLowerCase())) } catch { /* optional dictionary */ }
}
export function tokenize(text) {
  const words = []
  for (const { segment, isWordLike } of segmenter.segment(String(text || '').toLowerCase())) {
    if (isWordLike && segment.length > 1 && !stopwords.has(segment) && !/^\d+$/.test(segment)) words.push(segment)
  }
  return words
}
export function keywords(news, limit = 25) {
  const counts = new Map()
  news.forEach(n => tokenize(`${n.translated_title} ${n.translated_body}`).forEach(word => counts.set(word, (counts.get(word) || 0) + 1)))
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([name, value]) => ({ name, value }))
}
export function topics(news, category = 'global', count = 5) {
  const words = keywords(news)
  const sets = new Map(words.map(({ name }) => [name, new Set(news.filter(n => `${n.translated_title} ${n.translated_body}`.includes(name)).map(n => n.uid))]))
  const groups = []
  const seen = new Set()
  const overlapThreshold = category === 'finance' ? 0.95 : category === 'taiwan' ? 0.75 : 0.7
  const sizeThreshold = category === 'finance' ? 0.6 : 0.5
  function related(a, b) {
    const sa = sets.get(a), sb = sets.get(b)
    if (!sa.size || !sb.size) return false
    const overlap = [...sa].filter(id => sb.has(id)).length
    return overlap / Math.min(sa.size, sb.size) >= overlapThreshold && Math.min(sa.size, sb.size) / Math.max(sa.size, sb.size) >= sizeThreshold
  }
  for (const { name } of words) {
    if (seen.has(name)) continue
    const group = [], queue = [name]
    while (queue.length) {
      const current = queue.shift()
      if (seen.has(current)) continue
      seen.add(current); group.push(current)
      words.forEach(({ name: other }) => { if (!seen.has(other) && related(current, other)) queue.push(other) })
    }
    groups.push({ words: group, label: group.slice(0, 3).join(' / '), count: new Set(group.flatMap(word => [...sets.get(word)])).size })
  }
  return groups.slice(0, Math.max(1, Math.min(10, count)))
}
export function analyze(news, minCount = 2, maxWords = 100) {
  const frequency = new Map(), edges = new Map()
  const documents = news.map(n => [...new Set(tokenize(n.translated_title))])
  documents.forEach(words => words.forEach(word => frequency.set(word, (frequency.get(word) || 0) + 1)))
  const words = [...frequency].sort((a, b) => b[1] - a[1]).slice(0, maxWords).map(([name, value]) => ({ name, value }))
  const eligible = new Set([...frequency].filter(([, count]) => count >= minCount).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([word]) => word))
  documents.forEach(tokens => {
    const documentPairs = new Set()
    for (let i = 0; i < tokens.length; i++) {
      const window = [...new Set(tokens.slice(i, i + 5).filter(word => eligible.has(word)))]
      for (let a = 0; a < window.length; a++) for (let b = a + 1; b < window.length; b++) {
        const key = [window[a], window[b]].sort().join('\u0000')
        documentPairs.add(key)
      }
    }
    for (const key of documentPairs) edges.set(key, (edges.get(key) || 0) + 1)
  })
  const dateMap = new Map(), mediaMap = new Map()
  news.forEach(n => {
    const date = n.publish_time.slice(0, 10)
    dateMap.set(date, (dateMap.get(date) || 0) + 1)
    mediaMap.set(n.media, (mediaMap.get(n.media) || 0) + 1)
  })
  return {
    words, analyzedCount: documents.length,
    nodes: [...eligible].map(name => ({ name, value: frequency.get(name) })),
    links: [...edges].sort((a, b) => b[1] - a[1]).slice(0, 240).map(([key, value]) => { const [source, target] = key.split('\u0000'); return { source, target, value } }),
    dates: [...dateMap].sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => ({ name, value })),
    media: [...mediaMap].sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value })),
  }
}
