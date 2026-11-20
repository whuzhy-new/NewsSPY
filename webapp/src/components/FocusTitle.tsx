import { useLayoutEffect, useRef, useState } from 'react'

function findLineBreak(heading: HTMLElement, title: string) {
  const width = heading.getBoundingClientRect().width
  const lineHeight = parseFloat(getComputedStyle(heading).lineHeight)
  if (!width || !lineHeight) return null

  // Keep the heading's real font, wrapping rules and inline icon in the probe.
  const probe = heading.cloneNode(true) as HTMLElement
  const label = probe.querySelector<HTMLElement>('[data-focus-title]')
  if (!label) return null

  probe.removeAttribute('id')
  probe.setAttribute('aria-hidden', 'true')
  probe.inert = true
  Object.assign(probe.style, {
    position: 'absolute', inset: '0 auto auto 0', visibility: 'hidden',
    boxSizing: 'border-box', width: `${width}px`, maxWidth: 'none', height: 'auto',
    overflow: 'visible', margin: '0',
  })
  probe.style.setProperty('-webkit-line-clamp', 'none')
  heading.after(probe)

  try {
    const lineCount = () => Math.round(probe.getBoundingClientRect().height / lineHeight)
    label.textContent = title
    if (lineCount() !== 2) return null

    for (let comma = title.indexOf('，'); comma !== -1; comma = title.indexOf('，', comma + 1)) {
      if (!title.slice(0, comma).trim()) continue
      const before = title.slice(0, comma + 1)
      const after = title.slice(comma + 1).trimStart()
      if (!after) continue
      label.replaceChildren(before, document.createElement('br'), after)
      if (lineCount() === 2) return comma
    }
    return null
  } finally {
    probe.remove()
  }
}

export default function FocusTitle({ title }: { title: string }) {
  const text = useRef<HTMLSpanElement>(null)
  const [breakAt, setBreakAt] = useState<number | null>(null)

  useLayoutEffect(() => {
    const heading = text.current?.closest<HTMLElement>('h2, h3')
    if (!heading || !title.includes('，')) {
      setBreakAt(null)
      return
    }
    let lastLayout = ''
    function measure() {
      if (!heading) return
      const style = getComputedStyle(heading)
      const layout = `${heading.getBoundingClientRect().width}:${style.fontSize}:${style.lineHeight}`
      if (layout === lastLayout) return
      lastLayout = layout
      setBreakAt(findLineBreak(heading, title))
    }
    function onFontsLoaded() {
      lastLayout = ''
      measure()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(heading)
    document.fonts.addEventListener('loadingdone', onFontsLoaded)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', onFontsLoaded)
    }
  }, [title])

  return <span ref={text} data-focus-title>{breakAt === null ? title :
    <>{title.slice(0, breakAt + 1)}<br />{title.slice(breakAt + 1).trimStart()}</>}</span>
}
