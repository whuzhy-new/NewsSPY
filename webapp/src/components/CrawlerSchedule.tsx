import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Clock3 } from 'lucide-react'
import { api } from '../lib'
import { ErrorMessage } from './Shared'

type DailyWindow = { start: string; end: string; intervalMinutes: number; offHoursIntervalMinutes: number }
type Schedule = { enabled: boolean; intervalMinutes: number; dailyWindow?: DailyWindow | null; nextRunAt: string | null; lastRunAt: string | null; proxyConfigured: boolean }
const defaultWindow: DailyWindow = { start: '11:00', end: '23:00', intervalMinutes: 90, offHoursIntervalMinutes: 360 }
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai' })

export default function CrawlerSchedule({ finishedAt, onDirtyChange, onSavingChange }: { finishedAt?: string | null; onDirtyChange: (dirty: boolean) => void; onSavingChange: (saving: boolean) => void }) {
  const [schedule, setSchedule] = useState<Schedule | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [minutes, setMinutes] = useState('60')
  const [mode, setMode] = useState('interval')
  const [start, setStart] = useState(defaultWindow.start)
  const [end, setEnd] = useState(defaultWindow.end)
  const [dayMinutes, setDayMinutes] = useState(String(defaultWindow.intervalMinutes))
  const [nightMinutes, setNightMinutes] = useState(String(defaultWindow.offHoursIntervalMinutes))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [attempt, setAttempt] = useState(0)
  const dirty = useRef(false)
  const savingRef = useRef(false)
  const readRequest = useRef<AbortController | null>(null)

  function applySchedule(next: Schedule) {
    setEnabled(next.enabled)
    setMinutes(String(next.intervalMinutes))
    setMode(next.dailyWindow ? 'daily' : 'interval')
    const window = next.dailyWindow ?? defaultWindow
    setStart(window.start)
    setEnd(window.end)
    setDayMinutes(String(window.intervalMinutes))
    setNightMinutes(String(window.offHoursIntervalMinutes))
  }

  useEffect(() => {
    const controller = new AbortController()
    readRequest.current = controller
    setError('')
    api<Schedule>('/api/crawler/schedule', { signal: controller.signal }).then(next => {
      if (controller.signal.aborted || savingRef.current) return
      setSchedule(next)
      if (!dirty.current) applySchedule(next)
    }).catch(error => { if (!controller.signal.aborted) setError(error.message) })
    return () => { controller.abort(); if (readRequest.current === controller) readRequest.current = null }
  }, [finishedAt, attempt])

  const dailyWindow = mode === 'daily' ? { start, end, intervalMinutes: Number(dayMinutes), offHoursIntervalMinutes: Number(nightMinutes) } : null
  const unchanged = schedule && enabled === schedule.enabled && Number(minutes) === schedule.intervalMinutes &&
    JSON.stringify(dailyWindow) === JSON.stringify(schedule.dailyWindow ?? null)
  dirty.current = Boolean(schedule && !unchanged)
  useEffect(() => { onDirtyChange(Boolean(schedule && !unchanged)) }, [schedule, unchanged, onDirtyChange])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (savingRef.current) return
    savingRef.current = true
    readRequest.current?.abort()
    setSaving(true)
    onSavingChange(true)
    setError('')
    setNotice('')
    try {
      const next = await api<Schedule>('/api/crawler/schedule', { method: 'PUT', body: JSON.stringify({ enabled, intervalMinutes: Number(minutes), dailyWindow }) })
      setSchedule(next)
      applySchedule(next)
      setNotice('定时采集设置已保存。')
    } catch (error) { setError((error as Error).message) }
    finally { savingRef.current = false; setSaving(false); onSavingChange(false) }
  }

  return <section className="chart-card" aria-labelledby="crawler-schedule-heading">
    <h2 id="crawler-schedule-heading"><Clock3 size={18} aria-hidden="true" />定时采集</h2>
    {schedule && <>
      <form className="crawler-schedule-form" onSubmit={save}>
        <fieldset disabled={saving} style={{ display: 'contents' }}>
        <label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />启用定时采集</label>
        <label>频率<select value={mode} onChange={event => setMode(event.target.value)}><option value="interval">固定间隔</option><option value="daily">分时段</option></select></label>
        {mode === 'daily' ? <>
          <label>日间开始<input type="time" value={start} onChange={event => setStart(event.target.value)} required /></label>
          <label>日间结束<input type="time" value={end} onChange={event => setEnd(event.target.value)} required /></label>
          <label>日间间隔（分钟）<input type="number" min="1" max="1440" value={dayMinutes} onChange={event => setDayMinutes(event.target.value)} required /></label>
          <label>其余时段（分钟）<input type="number" min="1" max="1440" value={nightMinutes} onChange={event => setNightMinutes(event.target.value)} required /></label>
        </> : <label>间隔（分钟）<input type="number" min="1" max="1440" value={minutes} onChange={event => setMinutes(event.target.value)} required /></label>}
        <button className="btn btn-primary" disabled={saving || Boolean(unchanged)}>{saving ? '正在保存…' : '保存设置'}</button>
        </fieldset>
      </form>
      <div className="crawler-schedule-status">
        {schedule.dailyWindow && <span>北京时间 {schedule.dailyWindow.start}–{schedule.dailyWindow.end} 每 {schedule.dailyWindow.intervalMinutes} 分钟，其余每 {schedule.dailyWindow.offHoursIntervalMinutes} 分钟</span>}
        {schedule.proxyConfigured && <span>每轮切换代理出口</span>}
        {schedule.nextRunAt && <span>下次采集 {date.format(new Date(schedule.nextRunAt))}（北京时间）</span>}
      </div>
    </>}
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {error && !schedule && <button type="button" className="btn btn-outline" onClick={() => setAttempt(value => value + 1)}>重试</button>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
