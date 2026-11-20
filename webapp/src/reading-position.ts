type ReadingPosition = { href: string; occurrence: number; top: number; scrollY: number; keyboard: boolean }

function matchingLinks(href: string) {
  return Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(item =>
    item.getAttribute('href') === href && item.getClientRects().length > 0 && !item.closest('[inert], [hidden]'))
}
const positions = new Map<string, ReadingPosition>()
const storagePrefix = 'newsspy:reading-position:'

export function rememberReadingPosition(key: string, link: HTMLAnchorElement, keyboard: boolean) {
  const href = link.getAttribute('href') ?? ''
  const position = { href, occurrence: Math.max(0, matchingLinks(href).indexOf(link)), top: link.getBoundingClientRect().top, scrollY: window.scrollY, keyboard }
  positions.set(key, position)
  try { sessionStorage.setItem(storagePrefix + key, JSON.stringify(position)) } catch { /* Storage may be unavailable. */ }
  if (positions.size > 20) {
    const oldest = positions.keys().next().value!
    positions.delete(oldest)
    try { sessionStorage.removeItem(storagePrefix + oldest) } catch { /* In-memory restoration still works. */ }
  }
}

/** Restore the clicked report after its list has rendered, including a cached continuation. */
export function restoreReadingPosition(key: string) {
  let saved = positions.get(key)
  try {
    if (!saved) {
      const stored = JSON.parse(sessionStorage.getItem(storagePrefix + key) ?? 'null')
      if (stored && typeof stored.href === 'string' && Number.isInteger(stored.occurrence) && stored.occurrence >= 0 &&
          Number.isFinite(stored.top) && Number.isFinite(stored.scrollY) && typeof stored.keyboard === 'boolean') saved = stored
    }
    sessionStorage.removeItem(storagePrefix + key)
  } catch { /* Storage may be unavailable or contain invalid data. */ }
  if (!saved) return undefined
  positions.delete(key)
  let frame = 0
  let observer: MutationObserver | undefined
  let timer = 0
  let disposed = false
  const restore = () => {
    if (disposed) return
    const matches = matchingLinks(saved.href)
    const link = matches[saved.occurrence]
    if (!link) return
    window.scrollTo({ top: window.scrollY + link.getBoundingClientRect().top - saved.top, left: 0, behavior: 'instant' })
    if (saved.keyboard) link.focus({ preventScroll: true })
    observer?.disconnect()
    window.clearTimeout(timer)
    disposed = true
  }
  window.scrollTo({ top: saved.scrollY, left: 0, behavior: 'instant' })
  frame = requestAnimationFrame(restore)
  observer = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(restore) })
  observer.observe(document.body, { childList: true, subtree: true })
  timer = window.setTimeout(() => { disposed = true; observer?.disconnect(); cancelAnimationFrame(frame) }, 5000)
  return () => { disposed = true; observer?.disconnect(); window.clearTimeout(timer); cancelAnimationFrame(frame) }
}
