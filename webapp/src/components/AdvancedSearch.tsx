import { useId, useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Clock3, Search, SlidersHorizontal } from 'lucide-react'
import type { Category, Filters, News } from '../types'
import { advancedFilterCount, blankFilters, categoryLabels } from '../lib'
import { classificationLabels, validSearchRange } from '../search'
import Modal from './Modal'
import './news-search.css'

type SearchProps = { value: Filters; onChange: (value: Filters) => void; news: News[]; categories?: boolean; publishers?: string[] }

function toggle<T>(selection: T[], entry: T) {
  return selection.includes(entry) ? selection.filter(item => item !== entry) : [...selection, entry]
}

function SearchField({ name, children }: { name: string; children: ReactNode }) {
  return <fieldset className="advanced-search-field"><legend>{name}</legend>{children}</fieldset>
}

export default function AdvancedSearch({ value, onChange, news, categories = false, publishers }: SearchProps) {
  const id = useId()
  const formId = `${id}-form`
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const [publisherQuery, setPublisherQuery] = useState('')
  const [showAllPublishers, setShowAllPublishers] = useState(false)
  const [showTime, setShowTime] = useState(false)
  const [error, setError] = useState('')
  const count = advancedFilterCount(value)
  const publisherNames = useMemo(() => [...new Set(publishers ?? news.map(report => report.media).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN')), [news, publishers])
  const names = [...new Set([...publisherNames, ...draft.media])]
    .filter(name => name.toLowerCase().includes(publisherQuery.trim().toLowerCase()))
  const limited = !showAllPublishers && !publisherQuery.trim()
  const visibleNames = limited ? names.filter((name, index) => index < 10 || draft.media.includes(name)) : names
  function patch(fields: Partial<Filters>) {
    setDraft(previous => ({ ...previous, ...fields }))
    setError('')
  }
  function show() {
    setDraft(value)
    setPublisherQuery('')
    setShowAllPublishers(false)
    setShowTime(Boolean(value.startTime || value.endTime))
    setError('')
    setOpen(true)
  }
  function reset() {
    setDraft(blankFilters)
    setPublisherQuery('')
    setShowAllPublishers(false)
    setShowTime(false)
    setError('')
  }

  return <>
    <button type="button" className={`toolbar-button advanced-search-trigger${count ? ' is-active' : ''}`}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined} onClick={show}>
      <SlidersHorizontal size={16} aria-hidden="true" /><span>高级搜索</span>
      {count > 0 && <span className="tool-count" aria-label={`${count} 项筛选条件`}>{count}</span>}
    </button>
    <Modal open={open} onClose={() => setOpen(false)} id={id} className="advanced-search"
      backdropClassName="advanced-search-backdrop" title="高级搜索"
      closeLabel="关闭高级搜索"
      initialFocus={window.matchMedia('(pointer: coarse)').matches ? undefined : "[name='query']"} actions={<>
        <button type="button" className="text-button" onClick={reset}>重置</button>
        <button type="submit" form={formId} className="btn btn-primary">查看结果</button>
      </>}>
      <form id={formId} className="advanced-search-form" onSubmit={event => {
        event.preventDefault()
        if (!validSearchRange(draft)) {
          setError('结束时间须晚于或等于开始时间。')
          return
        }
        onChange({ ...draft, query: draft.query.trim() })
        setOpen(false)
      }}>
        <div className="advanced-query">
          <label className="advanced-search-input">
            <Search size={17} aria-hidden="true" />
            <input name="query" type="search" aria-label="关键词" aria-describedby={`${id}-syntax`}
              placeholder="搜索新闻标题和正文" value={draft.query}
              onChange={event => patch({ query: event.target.value, legacyKeywords: undefined })} />
          </label>
          <p id={`${id}-syntax`}>空格分词，<kbd>「短语」</kbd>精确匹配，<kbd>-词</kbd>排除</p>
        </div>
        {categories && <SearchField name="栏目">
          <div className="advanced-search-options">
            {(Object.keys(categoryLabels) as Category[]).map(category => <label key={category}>
              <input type="checkbox" checked={draft.categories.includes(category)}
                onChange={() => patch({ categories: toggle(draft.categories, category) })} />
              <span>{categoryLabels[category]}</span><Check size={13} aria-hidden="true" />
            </label>)}
          </div>
        </SearchField>}
        <SearchField name="发布时间（北京时间）">
          <div className="advanced-search-dates">
            <label className="advanced-search-label">开始日期
              <input type="date" value={draft.startDate} onChange={event => patch({ startDate: event.target.value })} />
            </label>
            <label className="advanced-search-label">结束日期
              <input type="date" value={draft.endDate} onChange={event => patch({ endDate: event.target.value })} />
            </label>
            {showTime && <>
              <label className="advanced-search-label">开始时刻
                <input type="time" value={draft.startTime} onChange={event => patch({ startTime: event.target.value })} />
              </label>
              <label className="advanced-search-label">结束时刻
                <input type="time" value={draft.endTime} onChange={event => patch({ endTime: event.target.value })} />
              </label>
            </>}
          </div>
          {error && <p className="advanced-search-error" role="alert">{error}</p>}
          <button type="button" className="text-button advanced-disclosure" aria-expanded={showTime}
            onClick={() => {
              if (showTime) patch({ startTime: '', endTime: '' })
              setShowTime(!showTime)
            }}><Clock3 size={14} aria-hidden="true" />{showTime ? '取消指定时刻' : '指定时刻'}</button>
        </SearchField>
        <SearchField name="媒体来源">
          {publisherNames.length > 10 && <label className="advanced-search-input advanced-publisher-search">
            <Search size={15} aria-hidden="true" />
            <input type="search" aria-label="查找媒体" placeholder="查找媒体" value={publisherQuery}
              onChange={event => setPublisherQuery(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
          </label>}
          {visibleNames.length ? <div className="advanced-search-options">
            {visibleNames.map(name => <label key={name}>
              <input type="checkbox" checked={draft.media.includes(name)}
                onChange={() => patch({ media: toggle(draft.media, name) })} />
              <span>{name}</span><Check size={13} aria-hidden="true" />
            </label>)}
          </div> : <p className="muted">{publisherQuery ? '没有匹配的媒体' : '暂无媒体'}</p>}
          {names.length > 10 && !publisherQuery.trim() && <button type="button" className="text-button advanced-disclosure"
            aria-expanded={showAllPublishers} onClick={() => setShowAllPublishers(!showAllPublishers)}>
            {showAllPublishers ? '收起媒体' : '查看全部媒体'}<ChevronDown size={14} aria-hidden="true" />
          </button>}
        </SearchField>
        {categories && <label className="advanced-search-label advanced-classification">分类状态
          <select value={draft.classification ?? ''} onChange={event => patch({ classification: event.target.value as Filters['classification'] })}>
            <option value="">全部</option>
            {Object.entries(classificationLabels).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
          </select>
        </label>}
      </form>
    </Modal>
  </>
}
