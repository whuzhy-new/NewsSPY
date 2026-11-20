import { useEffect, useState } from 'react'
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
  return <section className="chart-card"><h2>运行记录</h2><p className="muted">费用按 <a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noreferrer">DeepSeek 官方价格</a>估算（2026-11-21）；节假日或缓存用量不确定时显示区间。</p>
    {error && <><ErrorMessage>运行记录读取失败：{error}</ErrorMessage><button className="text-button" onClick={() => setRetry(value => value + 1)}>重新读取</button></>}
    {!runs && !error ? <Loading label="正在读取运行记录" /> : entries.length ? <ul className="usage-runs">{entries.map(({ run, log }, entryIndex) => {
      if (!run && log) {
        const category = log.file.endsWith('news.sqlite') ? '统一新闻池' : Object.entries(categoryLabels).find(([key]) => log.file.includes(`newslist_${key === 'taiwan' ? 'tw' : key}.csv`))?.[1] || '历史记录'
        return <li key={`legacy-${entryIndex}`}><span>{log.time} · {category} · 新增 {log.amount} 条 · {log.status === '无失败爬虫' ? '全部采集器正常' : log.status}</span><div>Token 用量未记录</div></li>
      }
      if (!run) return null
      const result = [
        run.kind === 'collect' ? '统一新闻池' : '',
        run.added !== null ? `新增 ${number(run.added)} 条新闻` : '',
        run.eventCount !== undefined ? `更新 ${number(run.eventCount)} 条事件` : '',
        run.archivedCount ? `归档 ${number(run.archivedCount)} 条重复事件` : '',
        run.titleCount ? `校对 ${number(run.titleCount)} 条事件标题` : '',
        run.topicsUpdated !== undefined ? `更新 ${number(run.topicsUpdated)} 个栏目话题` : '',
        log ? (log.status === '无失败爬虫' ? '全部采集器正常' : log.status) :
          run.sourcesFailed !== undefined ? (run.sourcesFailed ? `${run.sourcesFailed} 个来源失败` : '全部采集器正常') : '',
        run.translationFailed ? `${run.translationFailed} 条翻译待重试` : '',
        run.classificationFailed ? `${run.classificationFailed} 条分类待重试` : '',
        run.issue || '',
      ].filter(Boolean).join(' · ')
      return <li key={run.id}><details>
        <summary><span>{formatDate(run.startedAt, true)} · {kinds[run.kind] || run.kind} · {statuses[run.status] || run.status}</span>
          {result && <strong>{result}</strong>}
          <span className="usage-total">{summary(run.calls)} · 估算 {formatEstimate(run.calls)}</span>
        </summary>
        {Object.entries(stages).filter(([stage]) => run.kind === 'collect' || (run.kind === 'classify' ? stage !== 'translating' : run.kind === 'events' ? ['events', 'merging', 'titles', 'ranking'].includes(stage) : stage.startsWith('topic_'))).map(([stage, label]) => {
          const calls = run.calls.filter(call => call.stage === stage)
          if (!calls.length) return <div key={stage}>{label} · 暂无调用记录</div>
          return <details key={stage}><summary>{label} · {summary(calls)} · {formatEstimate(calls)}</summary>
            <ol>{calls.map((call, index) => <li key={index}>{call.model || '模型未知'} · {call.usage ? <>
              输入 {number(call.usage.input)}，输出 {number(call.usage.output)}，合计 {number(call.usage.total)}
              {call.usage.cached !== null && `，缓存命中 ${number(call.usage.cached)}`}
              {call.usage.reasoning !== null && `，其中推理 ${number(call.usage.reasoning)}`}
            </> : call.pending && run.status === 'running' ? '请求进行中' : '用量未返回'} · {formatEstimate([call])}</li>)}</ol>
          </details>
        })}
        {Boolean(run.lines?.length) && <details><summary>运行日志</summary><pre className="crawler-console" tabIndex={0}>{run.lines!.join('\n')}</pre></details>}
      </details></li>
    })}</ul> : !error && <Empty title="暂无运行记录" />}
  </section>
}
