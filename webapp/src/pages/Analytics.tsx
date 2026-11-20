import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useData } from '../context'
import { api } from '../lib'
import { analysisScope } from '../analysis'
import { unpackAnalysis } from '../../shared/analysis-wire.mjs'
import { AppliedSearchFilters, SearchControls } from '../components/NewsSearch'
import { blankDateRange, searchFiltersFromURL, searchFiltersToURL } from '../search'
import AnalysisPanel from '../components/AnalysisPanel'
import { ErrorMessage, Loading } from '../components/Shared'
import type { Filters, News } from '../types'
export default function Analytics() {
  const { data, loading, error, refresh, stale } = useData(), [params, setParams] = useSearchParams()
  const filters = useMemo(() => searchFiltersFromURL(params), [params])
  const initial = data?.initialAnalysis
  const initialAnalysis = useMemo(() => initial && unpackAnalysis(initial), [initial])
  const scope = useMemo(() => analysisScope(data?.news || [], data?.archive
    ? { ...filters, query: '', legacyKeywords: undefined } : filters), [data, filters])
  const setFilters = (value: Filters) => setParams(searchFiltersToURL(params, value))
  const loadFullNews = (signal?: AbortSignal) => api<News[]>(`/api/archive/export?${new URLSearchParams({
    filters: searchFiltersToURL(new URLSearchParams(), { ...filters, ...blankDateRange }).toString(),
  })}`, { signal })
  if (!data) return null
  return <div className="page-enter">
    <div className="archive-search">
      <SearchControls value={filters} onChange={setFilters} news={data.news} categories publishers={data.archive?.publishers} />
      <AppliedSearchFilters value={filters} onChange={setFilters} />
    </div>
    {error && <><ErrorMessage>{error}{!stale && ' 已保留上次分析结果。'}</ErrorMessage><button className="btn" disabled={loading} onClick={() => void refresh()}>{loading ? '正在重试' : '重试'}</button></>}
    {loading && <Loading label="正在更新分析样本" />}
    {!stale && <AnalysisPanel news={scope.population} range={scope.range} mode="monitor"
        initialAnalysis={initialAnalysis} initialAnalysisExpiresAt={data.initialAnalysisExpiresAt}
        loadFullNews={data.archive && !data.archive.analytics ? loadFullNews : undefined}
        selection={data.archive?.analytics ? searchFiltersToURL(new URLSearchParams(), filters).toString() : undefined}
        onClearRange={() => setFilters({ ...filters, ...blankDateRange })} />}
  </div>
}
