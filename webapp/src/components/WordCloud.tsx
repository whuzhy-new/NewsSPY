import { useMemo } from 'react'
import { readDesignToken } from '../design-tokens'

export default function WordCloud({ words, scheme = 'viridis', background = readDesignToken('--color-background'), onSelect }: { words: { name: string; value: number }[]; scheme?: string; background?: string; onSelect?: (name: string) => void }) {
  const placed = useMemo(() => {
    const boxes: { x: number; y: number; w: number; h: number; name: string; value: number; size: number }[] = []
    const max = Math.max(...words.map(word => word.value), 1)
    for (const word of words) {
      const size = 12 + Math.sqrt(word.value / max) * 34
      const units = [...word.name].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 1 : 0.6), 0)
      const w = units * size + 12, h = size + 11
      for (let attempt = 0; attempt < 600; attempt++) {
        const angle = attempt * 0.36, radius = Math.sqrt(attempt) * 13
        const x = 340 + Math.cos(angle) * radius - w / 2, y = 175 + Math.sin(angle) * radius * 0.52 - h / 2
        if (x < 12 || x + w > 668 || y < 10 || y + h > 340) continue
        if (boxes.some(b => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y)) continue
        boxes.push({ x, y, w, h, ...word, size }); break
      }
    }
    return boxes
  }, [words])
  const colors = useMemo(() => {
    const palette = readDesignToken(`--chart-palette-${scheme}`) || readDesignToken('--chart-palette-viridis')
    return palette.split(',').map(color => color.trim())
  }, [scheme])
  return <svg id="news-wordcloud" className="wordcloud-svg" viewBox="0 0 680 350" role={onSelect ? 'group' : 'img'} aria-label="新闻标题热词词云" xmlns="http://www.w3.org/2000/svg"><rect width="680" height="350" fill={background} />{placed.map((word, i) => <text key={word.name} x={word.x + word.w / 2} y={word.y + word.h / 2} textAnchor="middle" dominantBaseline="central" fontFamily="sans-serif" fontSize={word.size} fontWeight={i < 10 ? 700 : 400} fill={colors[i % colors.length]} role={onSelect ? 'button' : undefined} tabIndex={onSelect ? 0 : undefined} aria-label={`${word.name}：${word.value} 篇报道`} onClick={() => onSelect?.(word.name)} onKeyDown={event => { if (onSelect && ['Enter',' '].includes(event.key)) { event.preventDefault(); onSelect(word.name) } }} style={{ cursor: onSelect ? 'pointer' : undefined }}><title>{word.name}：{word.value} 篇报道</title>{word.name}</text>)}</svg>
}
