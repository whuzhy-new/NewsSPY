import { useSyncExternalStore } from 'react'
import { formatDate, parseNewsDate, relativeTime } from '../lib'

// All visible timestamps share one clock. Returning to a background tab also
// refreshes the labels immediately, without refetching news or rerendering cards.
let now = Date.now(), timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
const snapshot = () => now
const tick = () => { now = Date.now(); listeners.forEach(listener => listener()) }
const visible = () => { if (document.visibilityState === 'visible') tick() }
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    tick()
    timer = setInterval(tick, 60000)
    document.addEventListener('visibilitychange', visible)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) { clearInterval(timer); timer = undefined; document.removeEventListener('visibilitychange', visible) }
  }
}

export function useMinuteClock() {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export default function RelativeTime({ value, showDate = false }: { value: string; showDate?: boolean }) {
  const current = useMinuteClock()
  const date = parseNewsDate(value), absolute = formatDate(value), relative = relativeTime(value, current)
  const valid = Number.isFinite(date.getTime())
  return <time className="relative-time" dateTime={valid ? date.toISOString() : undefined}
    title={valid ? `${absolute}（北京时间）` : undefined}
    aria-label={valid ? `${relative}，${absolute}，北京时间` : relative}>
    {showDate && relative !== absolute ? `${absolute} · ` : ''}{relative}
  </time>
}
