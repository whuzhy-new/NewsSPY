import { AlertCircle, ArrowRight, Check, Circle, LoaderCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { CrawlerPhase, CrawlerState } from '../types'
import { formatDate } from '../lib'

const phases = ['collecting', 'translating', 'classifying', 'events', 'merging', 'ranking', 'saving'] as const
const labels: Record<CrawlerPhase, string> = {
  collecting: '采集来源',
  translating: '翻译',
  classifying: '新闻分类',
  events: '生成事件',
  merging: '事件查重与标题校对',
  ranking: '事件排序',
  saving: '保存结果',
}
const activeLabels: Record<CrawlerPhase, string> = {
  collecting: '正在采集新闻',
  translating: '正在翻译新闻',
  classifying: '正在分配新闻栏目',
  events: '正在归并事件、更新摘要',
  merging: '正在检查重复事件与标题',
  ranking: '正在排列全站和各栏目事件',
  saving: '正在保存新闻焦点',
}

export default function CrawlerProgress({ task }: { task: CrawlerState }) {
  if (task.phase === 'idle') return null
  const steps = task.action === 'classify' ? phases.slice(2) : phases
  const current = steps.indexOf(task.phase)
  const stopped = !task.running && Boolean(task.issue)
  const title = task.stopping ? '正在停止任务' : task.running ? activeLabels[task.phase] : task.stopped ? '任务已停止' : stopped ? (task.exitCode === 0 ? '本次任务已结束' : `${labels[task.phase]}未完成`) :
    task.exitCode === 0 ? '本次任务已完成' : '已完成，部分内容待重试'
  return <div className="crawler-progress">
    <div className="crawler-progress-heading">
      <div role="status">
        {task.running ? <LoaderCircle size={17} className="spin" /> : task.exitCode === 0 && !stopped ? <Check size={17} /> : <AlertCircle size={17} />}
        <strong>{title}</strong>
      </div>
      {task.finishedAt && <time dateTime={task.finishedAt}>{formatDate(task.finishedAt, true)}</time>}
    </div>
    <ol className="crawler-stages" aria-label="采集流程">
      {steps.map((phase, index) => {
        const counts = task.stages[phase]
        const hasFailures = Boolean(counts?.failed)
        const state = index < current || (index === current && !task.running && !stopped) ? hasFailures ? 'warning' : 'done' :
          index === current ? task.running ? 'active' : 'warning' : 'pending'
        const Icon = state === 'done' ? Check : state === 'warning' ? AlertCircle : state === 'active' ? LoaderCircle : Circle
        return <li key={phase} data-state={state} aria-current={state === 'active' ? 'step' : undefined}>
          <span><Icon size={14} className={state === 'active' ? 'spin' : ''} aria-hidden="true" />{labels[phase]}</span>
          {counts && <small>{counts.total ? `${counts.done}/${counts.total} ${phase === 'collecting' ? '个来源' : '条'}` : '无需处理'}
            {hasFailures && <b>{counts.failed} {phase === 'collecting' ? '个失败' : '条待重试'}</b>}
            {counts.skipped > 0 && <b>{counts.skipped} 条已跳过</b>}
          </small>}
        </li>
      })}
    </ol>
    {task.running && task.phase === 'collecting' && task.stages.collecting?.source &&
      <p className="crawler-current-source">当前来源 <strong>{task.stages.collecting.source}</strong></p>}
    {task.issue && <p className="crawler-issue">{task.issue}</p>}
    {task.eventCount !== null && <Link to="/events" className="crawler-event-result">
      已更新 {task.eventCount} 条事件<ArrowRight size={15} aria-hidden="true" />
    </Link>}
    {task.lines.length > 0 && <details className="crawler-log-details">
      <summary>运行日志</summary>
      <pre className="crawler-console" tabIndex={0}>{task.lines.join('\n')}</pre>
    </details>}
  </div>
}
