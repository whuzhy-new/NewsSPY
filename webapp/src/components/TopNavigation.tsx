import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { matchPath, NavLink, useLocation } from 'react-router-dom'
import { ArrowDown, ArrowUp, ChevronDown, Settings2 } from 'lucide-react'
import { categoryLabels } from '../lib'
import type { Category } from '../types'
import Modal from './Modal'
import { usePresence } from './Motion'

type Destination = { path: string; label: string; category?: Category; nested?: boolean; admin?: boolean }

export const destinations: Destination[] = [
  { path: '/', label: '首页' },
  ...(Object.keys(categoryLabels) as Category[]).map(category => ({
    path: `/${category}`, label: categoryLabels[category], category,
  })),
  { path: '/open-platform', label: '开放平台', nested: true },
  { path: '/events', label: '新闻焦点', nested: true },
  { path: '/archive', label: '新闻仓库' },
  { path: '/analytics', label: '数读新闻' },
  { path: '/admin', label: '数据管理', admin: true },
  { path: '/admin/accounts', label: '用户管理', admin: true },
]
const defaultPaths = ['/', ...Object.keys(categoryLabels).map(category => `/${category}`), '/open-platform']
const knownPaths = new Set(destinations.map(item => item.path))

export function isCurrentDestination(item: Destination, pathname: string) {
  return Boolean(matchPath({ path: item.path, end: !item.nested }, pathname))
}

function storedPaths(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (Array.isArray(value)) {
      return [...new Set(value.filter((path): path is string => typeof path === 'string' && knownPaths.has(path)))]
    }
  } catch { /* Use the default when storage is unavailable. */ }
  return defaultPaths
}

export default function TopNavigation({ userId, admin }: { userId?: number; admin: boolean }) {
  const storageKey = `newsspy:navigation:${userId ?? 'guest'}`
  const { pathname, search } = useLocation()
  const allowed = destinations.filter(item => !item.admin || admin)
  const [paths, setPaths] = useState(() => storedPaths(storageKey))
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<string[]>([])
  const [error, setError] = useState('')
  const other = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const checkboxes = useRef(new Map<string, HTMLInputElement>())
  const nextCheckbox = useRef<string | null>(null)
  const present = usePresence(open)
  const ordered = paths.flatMap(path => allowed.filter(item => item.path === path))
  const remaining = allowed.filter(item => !paths.includes(item.path))
  const inOther = remaining.some(item => isCurrentDestination(item, pathname))
  const selected = draft.flatMap(path => allowed.filter(item => item.path === path))
  const unselected = allowed.filter(item => !draft.includes(item.path))

  useEffect(() => { setOpen(false); setEditing(false) }, [pathname, search])
  useLayoutEffect(() => {
    if (!nextCheckbox.current) return
    checkboxes.current.get(nextCheckbox.current)?.focus()
    nextCheckbox.current = null
  }, [draft])
  useEffect(() => {
    const viewport = strip.current
    const current = viewport?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!viewport || !current) return
    const left = current.offsetLeft
    const right = left + current.offsetWidth
    if (left < viewport.scrollLeft) viewport.scrollLeft = left
    if (right > viewport.scrollLeft + viewport.clientWidth) viewport.scrollLeft = right - viewport.clientWidth
  }, [pathname, paths])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!other.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  function edit() {
    trigger.current?.focus()
    setOpen(false)
    setError('')
    setDraft(ordered.map(item => item.path))
    setEditing(true)
  }

  function move(path: string, direction: -1 | 1) {
    setDraft(current => {
      const index = current.indexOf(path)
      const target = index + direction
      if (index < 0 || target < 0 || target >= current.length) return current
      const next = [...current]
      next[index] = current[target]
      next[target] = path
      return next
    })
  }

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft))
    } catch {
      setError('浏览器阻止了保存，请检查网站存储设置。')
      return
    }
    setPaths(draft)
    setEditing(false)
  }

  function link(item: Destination) {
    return <NavLink key={item.path} end={!item.nested} to={item.path} className="top-nav-link" onClick={() => setOpen(false)}>
      {item.label}
    </NavLink>
  }

  return <nav className="top-nav" aria-label="主导航">
    <div className="top-nav-strip" ref={strip}>{ordered.map(link)}</div>
    <div className="top-nav-other" ref={other} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
      <button className={`top-nav-link${inOther ? ' is-current' : ''}`} type="button" ref={trigger}
        aria-expanded={open} aria-controls={present ? 'other-navigation' : undefined}
        onClick={() => setOpen(!open)}>
        其他 <ChevronDown size={14} aria-hidden="true" />
      </button>
      {present && <div className="top-nav-popover motion-popover" id="other-navigation"
        data-state={open ? 'open' : 'closed'} inert={!open} aria-hidden={!open}>
        {remaining.map(link)}
        <button type="button" className="top-nav-link top-nav-customize" onClick={edit}>
          <Settings2 size={16} aria-hidden="true" /> 自定义导航
        </button>
      </div>}
    </div>
    <Modal open={editing} onClose={() => setEditing(false)} title="自定义导航" className="nav-editor" bodyClassName="dialog-body nav-editor-body"
      actions={<>
        <button type="button" className="text-button nav-editor-reset" onClick={() => setDraft(defaultPaths)}>恢复默认</button>
        <button type="button" className="btn" onClick={() => setEditing(false)}>取消</button>
        <button type="button" className="btn btn-primary" onClick={save}>保存</button>
      </>}>
        {([
          ['顶部导航', selected, true],
          ['其他', unselected, false],
        ] as const).map(([label, items, pinned]) => <fieldset className="nav-editor-group" key={label}>
          <legend>{label}</legend>
          {items.map((item, index) => <div className="nav-editor-row" key={item.path}>
            <label><input type="checkbox" checked={pinned} ref={element => {
              if (element) checkboxes.current.set(item.path, element)
              else checkboxes.current.delete(item.path)
            }} onChange={() => {
              nextCheckbox.current = item.path
              setDraft(current => pinned ? current.filter(path => path !== item.path) : [...current, item.path])
            }} />{item.label}</label>
            {pinned && <div className="nav-editor-order">
              <button type="button" className="icon-button" aria-label={`上移${item.label}`}
                aria-disabled={index === 0} onClick={() => move(item.path, -1)}><ArrowUp size={16} /></button>
              <button type="button" className="icon-button" aria-label={`下移${item.label}`}
                aria-disabled={index === items.length - 1} onClick={() => move(item.path, 1)}><ArrowDown size={16} /></button>
            </div>}
          </div>)}
          {!items.length && <p className="nav-editor-empty">{pinned ? '未固定入口' : '所有入口均已固定'}</p>}
        </fieldset>)}
        {error && <p className="error-message" role="alert">{error}</p>}
    </Modal>
  </nav>
}
