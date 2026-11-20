import { Fragment, useEffect, useState } from 'react'
import { api, formatDate, categoryLabels } from '../lib'
import type { Log } from '../types'
import { Empty, ErrorMessage, Loading } from './Shared'
import { formatEstimate } from '../token-pricing'

type Usage = { input: number; output: number; total: number; cached: number | null; reasoning: number | null }
type Call = { stage: string; model: string; startedAt: string; usage: Usage | null; pending: boolean }
type Run = { id: string; kind: string; startedAt: string; finishedAt: string | null; status: string; calls: Call[]; added: number | null; logTime: string | null;
  eventCount?: number; archivedCount?: number; titleCount?: number; topicsUpdated?: number; sourcesSucceeded?: number; sourcesFailed?: number;
  translationFailed?: number; classificationFailed?: number; issue?: string; lines?: string[] }
const stages: Record<string, string> = {
  translating: '翻译', classifying: '新闻分类', events: '生成事件', merging: '事件查重', titles: '标题校对', ranking: '事件排序',
  topic_catalogue: '话题目录', topic_assignment: '话题归类',
}
const kinds: Record<string, string> = { collect: '新闻采集', classify: '重试分类', events: '生成事件', topics: '更新栏目话题' }
const statuses: Record<string, string> = { completed: '已完成', failed: '未完成', interrupted: '已中断', running: '进行中' }
const number = (value: number) => value.toLocaleString('zh-CN')
function summary(calls: Call[]) {
  const missing = calls.filter(call => !call.usage).length
  const known = calls.reduce((sum, call) => sum + (call.usage?.total ?? 0), 0)
  if (!calls.length) return '暂无调用记录'
  if (missing === calls.length) return `${calls.length} 次调用未返回用量`
  return `${missing ? '至少 ' : ''}${number(known)} Token${missing ? ` · ${missing} 次未返回用量` : ''}`
}

// Run history owns loading and refresh; it is separate from the live crawler progress.
export default function RunHistory({ logs, active, finishedAt }: { logs: Log[]; active: boolean; finishedAt: string | null | undefined }) {
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    let stopped = false
    const load = async () => {
      try { const result = await api<Run[]>('/api/crawler/usage'); if (!stopped) { setRuns(result); setError('') } }
      catch (e) { if (!stopped) setError((e as Error).message) }
    }
    void load()
    const timer = active ? setInterval(() => void load(), 3000) : undefined
    return () => { stopped = true; if (timer) clearInterval(timer) }
  }, [active, finishedAt, retry])
  const toggle = (id: string) => setExpanded(previous => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const available = new Set(logs.map((_, index) => index))
  const paired = new Map<string, Log>()
  for (const run of runs ?? []) {
    if (run.kind !== 'collect' || !run.logTime || run.added === null) continue
    const candidates = [...available].filter(index => logs[index].time === run.logTime && logs[index].file.endsWith('news.sqlite') && Number(logs[index].amount) === run.added)
    if (candidates.length === 1) { paired.set(run.id, logs[candidates[0]]); available.delete(candidates[0]) }
  }
  const entries = [
    ...(runs ?? []).map(run => ({ sort: Date.parse(run.startedAt), run, log: paired.get(run.id) })),
    ...[...available].map(index => ({ sort: Date.parse(logs[index].time.replace(' ', 'T') + ':00+08:00') || 0, run: undefined, log: logs[index] })),
  ].sort((a, b) => b.sort - a.sort)
  return <section className="chart-card"><h2>运行记录</h2>
    <p className="muted">费用按 <a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noreferrer">DeepSeek 官方价格</a>估算（2026-11-21）；节假日或缓存用量不确定时显示区间。</p>
    {error && <><ErrorMessage>运行记录读取失败：{error}</ErrorMessage><button className="text-button" onClick={() => setRetry(value => value + 1)}>重新读取</button></>}
    {!runs && !error ? <Loading label="正在读取运行记录" /> : entries.length ? <div className="data-table-scroll run-table-wrap"><table className="data-table run-table">
      <thead><tr><th>运行时间</th><th>任务</th><th>新增新闻</th><th>更新事件</th><th>运行结果</th><th>Token</th><th>估算费用</th><th><span className="visually-hidden">操作</span></th></tr></thead>
      <tbody>{entries.map(({ run, log }, entryIndex) => {
        if (!run && log) {
          const category = log.file.endsWith('news.sqlite') ? '统一新闻池' : Object.entries(categoryLabels).find(([key]) => log.file.includes(`newslist_${key === 'taiwan' ? 'tw' : key}.csv`))?.[1] || '历史记录'
          return <tr key={`legacy-${entryIndex}`}><td data-label="运行时间">{log.time}</td><td data-label="任务">{category}</td><td data-label="新增新闻">{log.amount}</td><td data-label="更新事件">—</td><td data-label="运行结果">{log.status === '无失败爬虫' ? '全部采集器正常' : log.status}</td><td data-label="Token">未记录</td><td data-label="估算费用">—</td><td /></tr>
        }
        if (!run) return null
        const id = `run-detail-${run.id}`, isOpen = expanded.has(run.id)
        const sourceResult = log ? (log.status === '无失败爬虫' ? '全部采集器正常' : log.status) :
          run.sourcesFailed !== undefined ? (run.sourcesFailed ? `${run.sourcesFailed} 个来源失败` : '全部采集器正常') : ''
        const outcome = [statuses[run.status] || run.status, sourceResult, run.issue].filter(Boolean).join(' · ')
        const relevantStages = Object.entries(stages).filter(([stage]) => run.kind === 'collect' || (run.kind === 'classify' ? stage !== 'translating' : run.kind === 'events' ? ['events', 'merging', 'titles', 'ranking'].includes(stage) : stage.startsWith('topic_')))
        return <Fragment key={run.id}><tr>
          <td data-label="运行时间"><time dateTime={run.startedAt}>{formatDate(run.startedAt)}</time></td>
          <td data-label="任务">{kinds[run.kind] || run.kind}</td>
          <td data-label="新增新闻">{run.added !== null ? number(run.added) : '—'}</td>
          <td data-label="更新事件">{run.eventCount !== undefined ? number(run.eventCount) : '—'}</td>
          <td data-label="运行结果">{outcome}</td>
          <td data-label="Token">{summary(run.calls)}</td>
          <td data-label="估算费用">{formatEstimate(run.calls)}</td>
          <td className="run-action"><button className="text-button" aria-expanded={isOpen} aria-controls={id} onClick={() => toggle(run.id)}>{isOpen ? '收起' : '详情'}</button></td>
        </tr>{isOpen && <tr className="run-detail-row"><td colSpan={8} id={id}>
          <div className="run-details">
            <dl className="run-result-grid">
              <div><dt>任务</dt><dd>{kinds[run.kind] || run.kind}</dd></div>
              {run.kind === 'collect' && <div><dt>新闻池</dt><dd>统一新闻池</dd></div>}
              {run.archivedCount !== undefined && <div><dt>归档重复事件</dt><dd>{number(run.archivedCount)}</dd></div>}
              {run.titleCount !== undefined && <div><dt>校对事件标题</dt><dd>{number(run.titleCount)}</dd></div>}
              {run.topicsUpdated !== undefined && <div><dt>更新栏目话题</dt><dd>{number(run.topicsUpdated)}</dd></div>}
              {run.translationFailed ? <div><dt>待翻译</dt><dd>{number(run.translationFailed)}</dd></div> : null}
              {run.classificationFailed ? <div><dt>待分类</dt><dd>{number(run.classificationFailed)}</dd></div> : null}
            </dl>
            <h3>各环节用量</h3>
            <div className="data-table-scroll"><table className="data-table stage-table"><thead><tr><th>环节</th><th>调用</th><th>输入</th><th>输出</th><th>Token</th><th>估算费用</th></tr></thead>
              <tbody>{relevantStages.map(([stage, label]) => {
                const calls = run.calls.filter(call => call.stage === stage)
                const known = calls.filter(call => call.usage)
                const partial = known.length < calls.length
                const total = (field: 'input' | 'output' | 'total') => known.length ? `${partial ? '≥ ' : ''}${number(known.reduce((sum, call) => sum + (call.usage?.[field] ?? 0), 0))}` : '—'
                return <tr key={stage}><td data-label="环节">{calls.length ? <details><summary>{label}</summary><ol>{calls.map((call, index) => <li key={index}>{call.model || '模型未知'} · {call.usage ? <>
                  输入 {number(call.usage.input)}，输出 {number(call.usage.output)}，合计 {number(call.usage.total)}
                  {call.usage.cached !== null && `，缓存命中 ${number(call.usage.cached)}`}
                  {call.usage.reasoning !== null && `，其中推理 ${number(call.usage.reasoning)}`}
                </> : call.pending && run.status === 'running' ? '请求进行中' : '用量未返回'} · {formatEstimate([call])}</li>)}</ol></details> : label}</td>
                  <td data-label="调用">{calls.length ? `${calls.length}${partial ? `（${calls.length - known.length} 未返回）` : ''}` : '无记录'}</td>
                  <td data-label="输入">{total('input')}</td><td data-label="输出">{total('output')}</td><td data-label="Token">{total('total')}</td><td data-label="估算费用">{formatEstimate(calls)}</td>
                </tr>
              })}</tbody>
            </table></div>
            {Boolean(run.lines?.length) && <details className="crawler-log-details"><summary>运行日志</summary><pre className="crawler-console" tabIndex={0}>{run.lines!.join('\n')}</pre></details>}
          </div>
        </td></tr>}</Fragment>
      })}</tbody>
    </table></div> : !error && <Empty title="暂无运行记录" />}
  </section>
}
