import { useLayoutEffect, useRef, useState } from 'react'

export default function useFittedRows<T extends HTMLUListElement | HTMLOListElement>(
  items: readonly unknown[] | undefined, defaultCount: number, balance = false,
) {
  const listRef = useRef<T>(null)
  const [count, setCount] = useState(defaultCount)

  useLayoutEffect(() => {
    if (!listRef.current) return
    const list = listRef.current
    const rows = Array.from(list.children, row => row as HTMLElement)
    const measured = rows.map(row => balance ? row.firstElementChild ?? row : row)

    function fit() {
      if (getComputedStyle(list).contain !== 'size') {
        setCount(defaultCount)
        return
      }
      // Measure content alone when distributing the remaining space across rows.
      const heights = measured.map((element, index) => element.getBoundingClientRect().height + (balance ? rows[index].clientTop : 0))
      const firstHeight = Math.ceil(heights[0] ?? 0)
      const height = list.getBoundingClientRect().height
      const available = balance ? Math.max(firstHeight, height) : height + 0.5
      let used = 0
      let visible = 0
      for (const rowHeight of heights) {
        if (used + rowHeight > available) break
        used += rowHeight
        visible++
      }

      if (balance) {
        const extra = visible ? Math.max(0, available - used - 1) / (2 * visible) : 0
        const padding = visible < 2 || visible === rows.length ? Math.min(extra, 12) : extra
        list.style.setProperty('--fitted-first-row', `${firstHeight}px`)
        list.style.setProperty('--fitted-row-padding', `${padding}px`)
      }
      setCount(visible)
    }

    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(list)
    measured.forEach(row => observer.observe(row))
    return () => observer.disconnect()
  }, [items, defaultCount, balance])

  return { listRef, count }
}
