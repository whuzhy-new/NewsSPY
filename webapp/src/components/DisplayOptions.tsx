import { useEffect, useId, useRef, useState } from 'react'
import { Grid2X2, List, PanelsTopLeft, Settings2 } from 'lucide-react'
import type { NewsView } from '../types'
import { usePresence } from './Motion'
import ChoiceGroup from './ChoiceGroup'

export default function DisplayOptions({ view, onViewChange, summary, onSummaryChange, images, onImagesChange, fold, onFoldChange }: {
  view?: NewsView; onViewChange?: (view: NewsView) => void
  summary: boolean; onSummaryChange: (value: boolean) => void
  images: boolean; onImagesChange: (value: boolean) => void
  fold?: boolean; onFoldChange?: (value: boolean) => void
}) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null), id = useId()
  const present = usePresence(open)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); root.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  return <div className="display-options" ref={root}>
    <button className="toolbar-button" aria-label="显示设置" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><Settings2 size={16} /><span className="tool-label">显示</span></button>
    {present && <div className={`display-popover motion-popover${view ? ' display-popover--layouts' : ''}`} data-state={open ? 'open' : 'closed'} inert={!open} aria-hidden={!open} id={id} role="group" aria-label="新闻显示设置">
      {view && onViewChange && <ChoiceGroup<NewsView> className="view-switch" label="新闻布局" value={view} onChange={onViewChange} options={[
        { value: 'list', label: '列表', accessibleLabel: '列表视图', Icon: List },
        { value: 'grid', label: '卡片', accessibleLabel: '卡片视图', Icon: Grid2X2 },
        { value: 'masonry', label: '瀑布流', accessibleLabel: '瀑布流视图', Icon: PanelsTopLeft },
      ]} />}
      <label className="check-label"><input type="checkbox" checked={summary} onChange={event => onSummaryChange(event.target.checked)} />显示摘要</label>
      <label className="check-label"><input type="checkbox" checked={images} onChange={event => onImagesChange(event.target.checked)} />显示图片</label>
      {onFoldChange && <label className="check-label"><input type="checkbox" checked={fold} onChange={event => onFoldChange(event.target.checked)} />折叠转载</label>}
    </div>}
  </div>
}
