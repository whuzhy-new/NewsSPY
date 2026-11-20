import { useEffect, useId, useRef, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { usePresence } from './Motion'

const openDialogs: HTMLElement[] = []
let previousOverflow = ''

export default function Modal({ open, onClose, title, id, closeLabel = '关闭对话框', kind = 'dialog',
  className, backdropClassName, bodyClassName, bodyRef, summary, actions, initialFocus, children }: {
  open: boolean; onClose: () => void; title: string; id?: string; closeLabel?: string
  kind?: 'dialog' | 'drawer'; className?: string; backdropClassName?: string; bodyClassName?: string
  bodyRef?: Ref<HTMLDivElement>
  summary?: ReactNode; actions: ReactNode; initialFocus?: string; children: ReactNode
}) {
  const root = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const headingId = useId()
  const present = usePresence(open)

  useEffect(() => {
    const panel = root.current
    if (!open || !panel) return
    const previous = document.activeElement
    if (!openDialogs.length) {
      previousOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    openDialogs.push(panel)
    const closeButton = panel.querySelector<HTMLElement>('[data-modal-close]')
    const initial = initialFocus && panel.querySelector<HTMLElement>(initialFocus)
    const focusTarget = initial || closeButton || panel
    focusTarget.focus({ preventScroll: true })

    function handleKey(event: KeyboardEvent) {
      if (openDialogs.at(-1) !== panel || !panel) return
      if (event.key === 'Escape') {
        event.preventDefault()
        close.current()
        return
      }
      if (event.key !== 'Tab') return
      const controls = Array.from(panel.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]'))
        .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') &&
          !element.closest('[inert], [hidden], [aria-hidden="true"]') && element.getClientRects().length > 0)
      const active = document.activeElement
      const first = controls[0]
      const last = controls.at(-1)
      if (!controls.some(element => element === active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault()
        const next = (event.shiftKey ? last : first) || panel
        next.focus({ preventScroll: true })
      }
    }

    document.addEventListener('keydown', handleKey)
    return () => {
      const wasTop = openDialogs.at(-1) === panel
      openDialogs.splice(openDialogs.indexOf(panel), 1)
      document.removeEventListener('keydown', handleKey)
      if (!openDialogs.length) document.body.style.overflow = previousOverflow
      if (!wasTop) return
      if (previous instanceof HTMLElement && previous.isConnected && (!openDialogs.length || openDialogs.at(-1)?.contains(previous))) {
        previous.focus({ preventScroll: true })
      } else openDialogs.at(-1)?.focus({ preventScroll: true })
    }
  }, [open, initialFocus])

  if (!present) return null
  const drawer = kind === 'drawer'
  return createPortal(<div className={`${drawer ? 'filter-backdrop' : 'dialog-backdrop'} ${backdropClassName ?? ''}`}
    data-state={open ? 'open' : 'closed'} inert={!open} aria-hidden={!open}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={root} id={id} className={`${drawer ? 'filter-drawer' : 'dialog'} ${className ?? ''}`}
      role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
      <header>
        {summary ? <div><h2 id={headingId}>{title}</h2>{summary}</div> : <h2 id={headingId}>{title}</h2>}
        <button type="button" className="icon-button" data-modal-close aria-label={closeLabel} onClick={onClose}>
          <X size={drawer ? 20 : 19} aria-hidden="true" />
        </button>
      </header>
      <div ref={bodyRef} className={bodyClassName ?? (drawer ? 'filter-drawer-body' : 'dialog-body')}>{children}</div>
      <footer>{actions}</footer>
    </section>
  </div>, document.body)
}
