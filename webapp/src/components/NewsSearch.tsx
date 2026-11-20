import { X } from 'lucide-react'
import type { Filters, News } from '../types'
import { advancedFilterCount, blankFilters, categoryLabels, hasDateFilters } from '../lib'
import { blankDateRange, classificationLabels } from '../search'
import AdvancedSearch from './AdvancedSearch'
import KeywordSearch from './KeywordSearch'

type SearchProps = { value: Filters; onChange: (value: Filters) => void }

export function SearchControls({ value, onChange, news, categories, label, publishers }: SearchProps & {
  news: News[]; categories?: boolean; label?: string; publishers?: string[]
}) {
  return <div className="news-search-controls">
    <KeywordSearch value={value.query} label={label}
      onSearch={query => onChange({ ...value, query, legacyKeywords: undefined })} />
    <AdvancedSearch value={value} onChange={onChange} news={news} categories={categories} publishers={publishers} />
  </div>
}

export function AppliedSearchFilters({ value, onChange }: SearchProps) {
  const count = advancedFilterCount(value)
  if (!count) return null
  const chips = value.categories.map(category => ({
    id: `category-${category}`, label: categoryLabels[category],
    remove: () => onChange({ ...value, categories: value.categories.filter(item => item !== category) }),
  }))
  for (const media of value.media) chips.push({
    id: `media-${media}`, label: media, remove: () => onChange({ ...value, media: value.media.filter(item => item !== media) }),
  })
  if (hasDateFilters(value)) {
    const start = [value.startDate, value.startTime].filter(Boolean).join(' ')
    const end = [value.endDate, value.endTime].filter(Boolean).join(' ')
    chips.push({
      id: 'date', label: `${start || '不限'} — ${end || '不限'}`,
      remove: () => onChange({ ...value, ...blankDateRange }),
    })
  }
  if (value.classification) chips.push({
    id: 'classification', label: classificationLabels[value.classification],
    remove: () => onChange({ ...value, classification: '' }),
  })
  return <div role="group" aria-label="已选条件" className="search-applied">
    {chips.map(({ id, label, remove }) => <button key={id} type="button" className="search-chip" onClick={remove}
      aria-label={`移除条件 ${label}`}><span>{label}</span><X size={13} aria-hidden="true" /></button>)}
    {chips.length > 1 && <button type="button" className="text-button" onClick={() => onChange({
      ...blankFilters, query: value.query, legacyKeywords: value.legacyKeywords,
    })}>清除条件</button>}
  </div>
}
