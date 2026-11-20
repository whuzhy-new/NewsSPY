import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, Check, RefreshCw, WifiOff } from 'lucide-react'
import { useData } from '../context'

type Phase = 'idle' | 'pulling' | 'refreshing' | 'success' | 'error'
const THRESHOLD = 64
const HOLD_DISTANCE = 56

// Nested scrollers and editable controls keep their own gestures.
function canPull(target: EventTarget | null, root: HTMLElement) {
  if (!(target instanceof Element) || !root.contains(target) || window.scrollY > 0) return false
  if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="dialog"], [data-no-pull-refresh]')) return false
  for (let element: Element | null = target; element && element !== root; element = element.parentElement) {
    const style = getComputedStyle(element)
    if (/(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight) return false
  }
  return true
}

export default function PullToRefresh({ children, routeKey, disabled = false }: { children: ReactNode; routeKey: string; disabled?: boolean }) {
  const { presentation, loading, refresh } = useData()
  const root = useRef<HTMLDivElement>(null)
  const busy = useRef(loading)
  busy.current = loading
  const hasData = Boolean(presentation)
  const [distance, setDistance] = useState(0)
  const [phase, setPhase] = useState<Phase>('idle')

  useEffect(() => {
    const element = root.current
    if (!element || !hasData || disabled) return
    let disposed = false
    let refreshing = false
    let cooldownUntil = 0
    let offset = 0
    let suppressClickUntil = 0
    let touch: { id: number; x: number; y: number; active: boolean } | null = null
    let wheelDistance = 0
    let wheelTimer: ReturnType<typeof setTimeout> | undefined
    let resultTimer: ReturnType<typeof setTimeout> | undefined

    function reset() {
      offset = 0
      wheelDistance = 0
      setDistance(0)
      setPhase('idle')
    }
    function pull(rawDistance: number) {
      if (resultTimer) clearTimeout(resultTimer)
      offset = Math.min(96, Math.max(0, rawDistance * .5))
      setDistance(offset)
      setPhase('pulling')
    }
    async function release() {
      wheelDistance = 0
      if (offset < THRESHOLD || busy.current || refreshing) { reset(); return }
      refreshing = true
      setPhase('refreshing')
      setDistance(HOLD_DISTANCE)
      const success = await refresh()
      if (disposed) return
      setPhase(success ? 'success' : 'error')
      refreshing = false
      cooldownUntil = Date.now() + 1600
      resultTimer = setTimeout(reset, success ? 1200 : 2200)
    }
    function onStart(event: TouchEvent) {
      if (touch?.active) reset()
      touch = null
      if (wheelTimer) clearTimeout(wheelTimer)
      if (wheelDistance) reset()
      if (event.touches.length !== 1 || busy.current || refreshing || Date.now() < cooldownUntil || !canPull(event.target, element!)) return
      const point = event.touches[0]
      touch = { id: point.identifier, x: point.clientX, y: point.clientY, active: false }
    }
    function onMove(event: TouchEvent) {
      if (!touch) return
      const point = Array.from(event.touches).find(point => point.identifier === touch!.id)
      if (event.touches.length !== 1 || !point || busy.current) { touch = null; reset(); return }
      const dy = point.clientY - touch.y, dx = Math.abs(point.clientX - touch.x)
      if (!touch.active) {
        if (dy < -8 || dx > Math.max(10, dy)) { touch = null; return }
        if (dy < 8) return
        if (window.scrollY > 0 || !event.cancelable) { touch = null; return }
        touch.active = true
      }
      if (event.cancelable) event.preventDefault()
      pull(dy)
    }
    function onEnd() {
      const active = touch?.active
      touch = null
      if (active) { suppressClickUntil = Date.now() + 400; void release() }
    }
    function onCancel() { touch = null; if (!refreshing) reset() }
    function onWheel(event: WheelEvent) {
      if (touch || busy.current || refreshing || Date.now() < cooldownUntil || event.ctrlKey || !canPull(event.target, element!)) return
      if (event.deltaY >= 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        if (wheelTimer) clearTimeout(wheelTimer)
        if (wheelDistance) reset()
        return
      }
      if (!event.cancelable) return
      event.preventDefault()
      wheelDistance += Math.min(48, -event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1))
      pull(wheelDistance)
      if (wheelTimer) clearTimeout(wheelTimer)
      wheelTimer = setTimeout(() => { void release() }, 180)
    }
    function suppressClick(event: MouseEvent) {
      if (Date.now() < suppressClickUntil) { event.preventDefault(); event.stopPropagation() }
    }
    reset()
    // Stop native browser pull-to-refresh; regular page scrolling still works.
    document.documentElement.classList.add('has-pull-refresh')
    element.addEventListener('touchstart', onStart, { passive: true })
    element.addEventListener('touchmove', onMove, { passive: false })
    element.addEventListener('touchend', onEnd)
    element.addEventListener('touchcancel', onCancel)
    element.addEventListener('wheel', onWheel, { passive: false })
    element.addEventListener('click', suppressClick, true)
    return () => {
      disposed = true
      clearTimeout(wheelTimer)
      clearTimeout(resultTimer)
      document.documentElement.classList.remove('has-pull-refresh')
      element.removeEventListener('touchstart', onStart)
      element.removeEventListener('touchmove', onMove)
      element.removeEventListener('touchend', onEnd)
      element.removeEventListener('touchcancel', onCancel)
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('click', suppressClick, true)
      setDistance(0)
      setPhase('idle')
    }
    // Data updates must not reset the gesture or remount the page.
  }, [hasData, disabled, refresh, routeKey])

  const armed = distance >= THRESHOLD
  const label = phase === 'refreshing' ? '正在刷新' : phase === 'success' ? '已刷新' : phase === 'error' ? '刷新失败，请重试' : armed ? '松开刷新' : '下拉刷新'
  const Icon = phase === 'refreshing' ? RefreshCw : phase === 'success' ? Check : phase === 'error' ? WifiOff : ArrowDown
  return <div ref={root} className={`pull-refresh ${phase === 'pulling' ? 'is-pulling' : ''}`} style={{ paddingTop: distance }} aria-busy={phase === 'refreshing'}>
    <div className={`pull-refresh-indicator ${phase !== 'idle' ? 'is-visible' : ''} ${phase === 'error' ? 'is-error' : ''}`} role="status" aria-live="polite" aria-atomic="true" style={{ height: Math.max(HOLD_DISTANCE, distance) }}>
      {phase !== 'idle' && <><Icon size={16} className={phase === 'refreshing' ? 'spin' : phase === 'pulling' && armed ? 'is-armed' : ''} /><span>{label}</span></>}
    </div>
    {children}
  </div>
}
