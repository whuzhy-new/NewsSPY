import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Link, type To } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import { useContentMotion } from './Motion'

type TabOption<Value extends string> = { id: Value; label: string; Icon?: LucideIcon; count?: string; to?: To }

function tabId(panelId: string, value: string) {
  return `${panelId}-tab-${value}`
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const choices = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-tab-option]'))
  const index = choices.findIndex(choice => choice === event.target)
  if (index === -1) return
  const current = choices[index]
  if (event.key === ' ' && current instanceof HTMLAnchorElement) {
    event.preventDefault()
    if (!event.repeat) current.click()
    return
  }

  const last = choices.length - 1
  const destinations = { ArrowLeft: index > 0 ? index - 1 : last, ArrowRight: index < last ? index + 1 : 0, Home: 0, End: last }
  if (!Object.hasOwn(destinations, event.key)) return
  event.preventDefault()
  choices[destinations[event.key as keyof typeof destinations]].focus()
}

export default function Tabs<Value extends string>({ label, value, options, panelId, onChange }: {
  label: string; value: Value; options: readonly TabOption<Value>[]; panelId?: string; onChange?: (id: Value) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [indicator, setIndicator] = useState({ left: 0, width: 0 })

  useLayoutEffect(() => {
    if (!root.current) return
    const list = root.current
    const selected = list.querySelector<HTMLElement>('[data-selected="true"]')
    if (!selected) return

    function measure() {
      if (!selected) return
      const { offsetLeft: left, offsetWidth: width } = selected
      setIndicator(previous => previous.left === left && previous.width === width ? previous : { left, width })
      const right = left + width
      if (left < list.scrollLeft) list.scrollLeft = left
      if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    for (const choice of list.querySelectorAll('[data-tab-option]')) observer.observe(choice)
    return () => observer.disconnect()
  }, [value, options])

  return <div ref={root} className="tabs" role={panelId ? 'tablist' : 'group'} aria-label={label} onKeyDown={moveFocus}
    style={{ '--tab-left': `${indicator.left}px`, '--tab-width': `${indicator.width}px` } as CSSProperties}>
    {options.map(({ id, label, Icon, count, to }) => {
      const selected = value === id
      const props = {
        'data-tab-option': '', 'data-selected': selected, tabIndex: !panelId || selected ? 0 : -1,
        ...(panelId ? { id: tabId(panelId, id), role: 'tab', 'aria-selected': selected, 'aria-controls': panelId } : { 'aria-pressed': selected }),
      }
      const content = <>
        {Icon && <Icon size={15} aria-hidden="true" />}
        {label}{count !== undefined && <span className="count-pill">{count}</span>}
      </>
      return to !== undefined ? <Link key={id} to={to} {...props}>{content}</Link>
        : <button key={id} type="button" {...props} onClick={() => onChange?.(id)}>{content}</button>
    })}
    <span className="tab-indicator" aria-hidden="true" />
  </div>
}

export function TabPanel({ id, value, children, className }: { id: string; value: string; children: ReactNode; className?: string }) {
  const panel = useRef<HTMLDivElement>(null)
  useContentMotion(panel, value)
  return <div ref={panel} id={id} role="tabpanel" aria-labelledby={tabId(id, value)} tabIndex={0} className={className}>{children}</div>
}
