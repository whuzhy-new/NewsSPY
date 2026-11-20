import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'

const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
const subscribe = (listener: () => void) => { preference.addEventListener('change', listener); return () => preference.removeEventListener('change', listener) }
export const useReducedMotion = () => useSyncExternalStore(subscribe, () => preference.matches, () => false)

// Keep closing surfaces mounted for their exit animation, without delaying actions.
export function usePresence(open: boolean, duration = 220) {
  const reduced = useReducedMotion()
  const [retained, setRetained] = useState(open)
  useEffect(() => {
    if (open) { setRetained(true); return }
    if (reduced) { setRetained(false); return }
    const timer = setTimeout(() => setRetained(false), duration)
    return () => clearTimeout(timer)
  }, [open, duration, reduced])
  return open || retained
}

const PresenceContext = createContext(true)
export const usePresenceState = () => useContext(PresenceContext)
export function Presence({ show, children }: { show: boolean; children: ReactNode }) {
  const present = usePresence(show)
  const last = useRef(children)
  useLayoutEffect(() => { if (show) last.current = children }, [show, children])
  return present ? <PresenceContext.Provider value={show}>{show ? children : last.current}</PresenceContext.Provider> : null
}

export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return <div className={`motion-collapse ${open ? 'is-expanded' : ''}`} inert={!open} aria-hidden={!open}><div>{children}</div></div>
}

export function useContentMotion(ref: RefObject<HTMLElement | null>, change: string) {
  const reduced = useReducedMotion()
  const previous = useRef(change)
  useLayoutEffect(() => {
    const changed = previous.current !== change
    previous.current = change
    if (!changed || reduced || !ref.current) return
    const animation = ref.current.animate([{ opacity: .35, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(.22, 1, .36, 1)' })
    return () => animation.cancel()
  }, [change, reduced, ref])
}
