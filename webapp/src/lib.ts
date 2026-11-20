import type { News } from './types.ts'
export { blankFilters, filterNews, hasFilters, hasDateFilters, advancedFilterCount } from '../shared/news-search.mjs'
export { default as categoryLabels } from '../shared/categories.json' with { type: 'json' }
import { parseNewsDate } from '../shared/news-text.mjs'
export { normalizeQuotes, parseNewsDate } from '../shared/news-text.mjs'
export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const signal = options?.signal
  const abort = () => controller.abort(signal?.reason)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, 60000)
  const method = (options?.method ?? 'GET').toUpperCase()
  const writes = !['GET', 'HEAD'].includes(method) && !/^\/api\/(analytics|reading)(?:\/|\?|$)/.test(url)
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, headers: { 'Content-Type': 'application/json', ...options?.headers } })
    if (response.status === 401 && url !== '/api/auth/login') window.dispatchEvent(new Event('newsspy:session-expired'))
    if (response.status === 204) return undefined as T
    const data = await response.json().catch(() => {
      if (response.ok) throw new Error(writes ? '响应无法读取，操作可能已保存，请先核实后再重试。' : '响应无法读取，请重试。')
      return {}
    })
    if (!response.ok) throw Object.assign(new Error(data.error || '请求未完成，请重试'), { status: response.status })
    return data
  } catch (error) {
    if (signal?.aborted) throw error
    if (timedOut || error instanceof TypeError) {
      const reason = timedOut ? '请求超时' : '网络连接失败'
      throw new Error(writes ? `${reason}，操作结果可能已保存，请先核实后再重试。` : `${reason}，请检查网络后重试。`)
    }
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
const shortDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const fullDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export function formatDate(value: string, short = false) {
  if (!value) return '暂无记录'
  const date = parseNewsDate(value)
  if (!Number.isFinite(date.getTime())) return value
  return (short ? shortDate : fullDate).format(date)
}
export function relativeTime(value: string, now = Date.now()) {
  const date = parseNewsDate(value)
  const minutes = Math.floor((now - date.getTime()) / 60000)
  if (!Number.isFinite(minutes)) return '暂无更新'
  if (minutes < 0) return formatDate(value)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`
  if (minutes < 43200) return `${Math.floor(minutes / 1440)} 天前`
  return formatDate(value)
}
export function csvText(news: News[]) {
  const columns = ['newsID', 'title', 'translated_title', 'media', 'publish_time', 'body', 'translated_body', 'news_img', 'url'] as const
  const escape = (value: string) => `"${String(value || '').replace(/^[=+@-]/, match => `'${match}`).replace(/"/g, '""')}"`
  return '\uFEFF' + [[...columns, 'uid', 'categories', 'classification_status'].join(','), ...news.map(item => [...columns.map(column => escape(item[column])), escape(item.uid), escape(item.categories.join('|')), escape(item.classification_status)].join(','))].join('\r\n')
}
export function download(text: string, filename: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
