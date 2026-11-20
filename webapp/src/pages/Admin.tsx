import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useBlocker } from 'react-router-dom'
import { Presence, usePresenceState } from '../components/Motion'
import Tabs, { TabPanel } from '../components/Tabs'
import { Save, Plus, RotateCcw, Pencil, Trash2, Search, Database, History, Check, Play, RefreshCw, Terminal, Info, LoaderCircle } from 'lucide-react'
import { useData } from '../context'
import { useAuth } from '../auth'
import { api, categoryLabels } from '../lib'
import type { Resource } from '../types'
import CrawlerProgress from '../components/CrawlerProgress'
import CrawlerSchedule from '../components/CrawlerSchedule'
import Modal from '../components/Modal'
import { Empty, ErrorMessage, Loading, PageHeading, Pagination } from '../components/Shared'
const labels: Record<string, string> = { uid: '统一 ID', categories: '栏目', newsID: '来源 ID', title: '原标题', translated_title: '中文标题', media: '媒体来源', publish_time: '发布时间', body: '原文摘要', translated_body: '中文摘要', news_img: '新闻图片', url: '原文链接', Traditional: '原词', Simplified: '替换为', Source: '媒体名称', LogoURL: 'Logo 地址', item: '资源名称', code: 'SVG 代码', type: '栏目', prompt: '提示词', result: '输出文件名' }
type AdminDraft = { userId: number; key: string; resource: Resource; rows: Record<string, string>[]; editor: { index: number; row: Record<string, string>; original: Record<string, string> } | null }
let expiredDraft: AdminDraft | null = null
interface CrawlerEnvironment { ready: boolean; missing: string[]; translationConfigured: boolean; translationProvider: string; translationModel: string | null }
function Dialog({ title, children, onClose, actions }: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode }) {
  const open = usePresenceState()
  return <Modal open={open} title={title} onClose={onClose} actions={actions}>{children}</Modal>
}
export default function Admin() {
  const { data, refresh, crawler, checkCrawler } = useData()
  const userId = useAuth().session?.user?.id
  const [tab, setTab] = useState('data'), [key, setKey] = useState('pool'), [options, setOptions] = useState<{ key: string; label: string }[]>([])
  const [resource, setResource] = useState<Resource | null>(null), [rows, setRows] = useState<Record<string, string>[]>([])
  const [dirty, setDirty] = useState(false), [query, setQuery] = useState(''), [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<{ index: number; row: Record<string, string>; original: Record<string, string> } | null>(null)
  const [scheduleDirty, setScheduleDirty] = useState(false), [scheduleSaving, setScheduleSaving] = useState(false), [operationsVisited, setOperationsVisited] = useState(false)
  const [confirm, setConfirm] = useState<{ title: string; description: string; action: () => void } | null>(null)
  const [backups, setBackups] = useState<string[]>([]), [backup, setBackup] = useState('')
  const [environment, setEnvironment] = useState<CrawlerEnvironment | null>(null)
  const [environmentError, setEnvironmentError] = useState('')
  const [environmentChecking, setEnvironmentChecking] = useState(false)
  const [draftAvailable, setDraftAvailable] = useState(() => Boolean(expiredDraft && expiredDraft.userId === userId))
  const [updatingTopics, setUpdatingTopics] = useState(false)
  const [stoppingCrawler, setStoppingCrawler] = useState(false)
  const loadRequest = useRef<AbortController | null>(null)
  const restoringDraft = useRef<AdminDraft | null>(null)
  const editorDirty = Boolean(editor && JSON.stringify(editor.row) !== JSON.stringify(editor.original))
  const hasUnsaved = dirty || editorDirty || scheduleDirty
  const writing = saving || scheduleSaving
  const blocker = useBlocker(hasUnsaved || writing)
  async function checkEnvironment() {
    setEnvironmentChecking(true); setEnvironmentError('')
    try { setEnvironment(await api<CrawlerEnvironment>('/api/crawler/check')) }
    catch (error) { setEnvironmentError((error as Error).message) }
    finally { setEnvironmentChecking(false) }
  }
  useEffect(() => { api<{ key: string; label: string }[]>('/api/admin/resources').then(setOptions).catch(error => setError(error.message)); void checkEnvironment() }, [])
  useEffect(() => {
    const preserve = () => {
      if (userId != null && resource && (dirty || editorDirty)) expiredDraft = { userId, key, resource, rows, editor }
    }
    window.addEventListener('newsspy:session-expired', preserve)
    return () => window.removeEventListener('newsspy:session-expired', preserve)
  }, [userId, resource, dirty, editorDirty, key, rows, editor])
  async function load(target: string) {
    loadRequest.current?.abort()
    const controller = new AbortController()
    loadRequest.current = controller
    setLoading(true); setError(''); setQuery(''); setPage(1); setNotice('')
    setResource(null); setRows([]); setBackups([]); setBackup(''); setDirty(false)
    try { const [result, history] = await Promise.all([api<Resource>(`/api/admin/${target}`, { signal: controller.signal }), api<string[]>(`/api/admin/${target}/backups`, { signal: controller.signal })]); setResource(result); setRows(result.rows); setBackups(history); setBackup(history[0] || ''); setDirty(false) }
    catch (error) { if (!controller.signal.aborted) setError((error as Error).message) } finally { if (!controller.signal.aborted) setLoading(false) }
  }
  useEffect(() => {
    const draft = restoringDraft.current
    if (draft && draft.key === key) {
      restoringDraft.current = null; loadRequest.current?.abort(); setResource(draft.resource); setRows(draft.rows); setEditor(draft.editor); setDirty(true); setLoading(false)
      return
    }
    void load(key)
  }, [key])
  useEffect(() => { setPage(1) }, [query])
  useEffect(() => {
    if (!hasUnsaved && !writing) return
    const handler = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [hasUnsaved, writing])
  const filtered = useMemo(() => rows.map((row, index) => ({ row, index })).filter(({ row }) => !query || Object.values(row).some(value => String(value).toLowerCase().includes(query.toLowerCase()))), [rows, query])
  async function afterWrite(message: string, resourceKey: string) {
    let backupFailed = false
    try { setBackups(await api(`/api/admin/${resourceKey}/backups`)) }
    catch { backupFailed = true }
    const refreshed = await refresh().catch(() => false)
    setNotice(`${message}${backupFailed ? '备份列表暂未更新，请重新加载数据。' : ''}${!refreshed ? '新闻视图暂未刷新，请稍后重试。' : ''}`)
  }
  async function save() {
    if (!resource || saving) return
    setSaving(true); setError(''); setNotice('')
    try {
      const result = await api<Resource>(`/api/admin/${key}`, { method: 'PUT', body: JSON.stringify({ rows, version: resource.version }) })
      setResource(result); setRows(result.rows); setDirty(false); expiredDraft = null; setDraftAvailable(false)
      await afterWrite('已保存，原数据已自动备份。', key)
    } catch (error) { setError((error as Error).message) } finally { setSaving(false) }
  }
  async function restore() {
    if (!resource || !backup || saving) return
    setSaving(true); setError(''); setNotice('')
    try {
      const result = await api<Resource>(`/api/admin/${key}/restore`, { method: 'POST', body: JSON.stringify({ filename: backup, version: resource.version }) })
      setResource(result); setRows(result.rows); setDirty(false)
      await afterWrite('已恢复所选备份，恢复前的数据也已另存备份。', key)
    } catch (error) { setError((error as Error).message) } finally { setSaving(false) }
  }
  async function runCrawler(action = 'collect') {
    setError('')
    try { await api('/api/crawler/run', { method: 'POST', body: JSON.stringify({ action }) }); await checkCrawler() }
    catch (error) { setError((error as Error).message) }
  }
  async function stopCrawler() {
    setStoppingCrawler(true); setError('')
    try { await api('/api/crawler/stop', { method: 'POST', body: '{}' }); await checkCrawler() }
    catch (error) { setError((error as Error).message) }
    finally { setStoppingCrawler(false) }
  }
  async function updateTopics() {
    setUpdatingTopics(true)
    setError('')
    setNotice('')
    try {
      await api('/api/admin/section-topics/refresh', { method: 'POST', body: '{}' })
      setNotice('栏目话题已更新。')
    } catch (error) { setError((error as Error).message) }
    finally { setUpdatingTopics(false) }
  }
  function switchResource(next: string) {
    if (saving || next === key) return
    if (dirty) setConfirm({ title: '切换数据表', description: '当前数据表有尚未保存的修改。切换将放弃这些本地修改。', action: () => setKey(next) })
    else setKey(next)
  }
  function closeEditor() {
    if (editorDirty) setConfirm({ title: '放弃编辑', description: '这条记录的修改尚未应用到草稿，关闭后将丢失。', action: () => setEditor(null) })
    else setEditor(null)
  }
  return <div className="page-enter"><PageHeading title="数据管理" />
    <div className="content-toolbar">
      <Tabs label="管理视图" value={tab} panelId="admin-tab-panel" onChange={value => { if (!saving) { setTab(value); if (value === 'operations') setOperationsVisited(true) } }} options={[
        { id: 'data', label: '数据与资源', Icon: Database },
        { id: 'operations', label: '采集与服务', Icon: History },
      ]} />
    </div>
    {draftAvailable && <div role="status" className="success-message">登录失效前有未保存的数据表草稿。<button className="text-button" onClick={() => {
      const draft = expiredDraft
      if (!draft || draft.userId !== userId) return
      loadRequest.current?.abort(); if (draft.key !== key) { restoringDraft.current = draft; setKey(draft.key) } else { setResource(draft.resource); setRows(draft.rows); setEditor(draft.editor); setDirty(true); setLoading(false) }
      setDraftAvailable(false); expiredDraft = null
      setNotice('已恢复草稿。保存时会检查原始数据版本；如数据已变化，请先核对。')
    }}>恢复草稿</button><button className="text-button" onClick={() => { expiredDraft = null; setDraftAvailable(false) }}>放弃</button></div>}
    {error && <ErrorMessage>{error}</ErrorMessage>}{notice && <div role="status" className="success-message"><Check size={16} />{notice}</div>}
    {tab === 'data' ? <TabPanel className="admin-layout" id="admin-tab-panel" value={tab}><aside className="resource-nav"><span>新闻数据</span>{options.map((option, index) => <div key={option.key}>{index === 1 && <span>显示与处理资源</span>}<button disabled={saving} className={key === option.key ? 'active' : ''} onClick={() => switchResource(option.key)}>{option.label}{key === option.key && <span />}</button></div>)}</aside><div className="resource-workspace">
      <div className="resource-toolbar"><div><h2>{resource?.label || '数据表'}</h2><span>{rows.length.toLocaleString()} 条记录{dirty && <b> · 有未保存修改</b>}</span></div><div><button className="btn btn-outline" disabled={!resource || loading || saving} onClick={() => { const row = Object.fromEntries(resource!.columns.map(column => [column, ''])); setEditor({ index: -1, row, original: { ...row } }) }}><Plus size={15} />新增</button><button className="btn btn-primary" disabled={!dirty || saving || loading} onClick={() => void save()}>{saving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}保存更改</button></div></div>
      <div className="admin-search"><Search size={16} /><input aria-label="搜索数据表记录" placeholder="在当前数据表中搜索…" value={query} onChange={e => setQuery(e.target.value)} /><button className="text-button" disabled={loading || saving} onClick={() => dirty ? setConfirm({ title: '重新加载数据', description: '这会放弃当前尚未保存的修改。', action: () => void load(key) }) : void load(key)}><RefreshCw size={14} />重新加载</button></div>
      {loading ? <Loading label="正在读取数据表" /> : <><div className="data-table-scroll"><table className="data-table"><thead><tr><th className="row-number">#</th>{resource?.columns.map(column => <th key={column}>{labels[column] || column}</th>)}<th className="table-actions">操作</th></tr></thead><tbody>{filtered.slice((page - 1) * 20, page * 20).map(({ row, index }) => <tr key={index}><td className="row-number">{index + 1}</td>{resource?.columns.map(column => <td key={column} title={row[column]} className={['title', 'translated_title', 'body', 'translated_body', 'prompt', 'code'].includes(column) ? 'wide-cell' : ''}><span>{row[column] || <i>—</i>}</span></td>)}<td className="table-actions"><button className="icon-button" disabled={saving} aria-label={`编辑第 ${index + 1} 条记录`} onClick={() => setEditor({ index, row: { ...row }, original: { ...row } })}><Pencil size={15} /></button><button className="icon-button danger" disabled={saving} aria-label={`删除第 ${index + 1} 条记录`} onClick={() => setConfirm({ title: '移除这条记录', description: `将从编辑草稿中移除第 ${index + 1} 条记录。保存更改后才会写入数据文件。`, action: () => { setRows(rows.filter((_, i) => i !== index)); setDirty(true) } })}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div>{!filtered.length && <Empty title="没有匹配的记录" />}<Pagination page={page} pageSize={20} total={filtered.length} onChange={setPage} /></>}
      <div className="backup-toolbar"><span><History size={16} />历史备份</span><select aria-label="选择历史备份" value={backup} onChange={e => setBackup(e.target.value)}><option value="">{backups.length ? '选择一个备份' : '保存后会自动生成备份'}</option>{backups.map(file => <option key={file} value={file}>{new Date(Number(file.split('-')[1])).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</option>)}</select><button className="text-button" disabled={!backup || saving} onClick={() => setConfirm({ title: '恢复历史备份', description: `${dirty ? '尚未保存的修改将被放弃。' : ''}将用所选历史版本替换当前数据文件。系统会先备份恢复前的文件。`, action: () => void restore() })}><RotateCcw size={14} />恢复所选版本</button></div>
    </div></TabPanel> : null}
    {operationsVisited && <div hidden={tab !== 'operations'}><TabPanel className="operations" id={tab === 'operations' ? 'admin-tab-panel' : 'admin-operations-hidden-panel'} value="operations">
      <section className="chart-card crawler-panel" aria-labelledby="crawler-heading">
        <header className="crawler-panel-header">
          <div>
            <h2 id="crawler-heading"><Terminal size={19} aria-hidden="true" />新闻采集</h2>
            {data && <p className="muted">{data.pool.total.toLocaleString()} 条新闻{data.pool.pending > 0 && ` · ${data.pool.pending} 条待分类`}</p>}
          </div>
          <div className="crawler-actions">
            {crawler?.running && <button className="btn btn-outline" disabled={stoppingCrawler || crawler.stopping || crawler.phase === 'saving'}
              onClick={() => setConfirm({ title: '停止采集任务', description: '将停止当前任务。已写入的新闻、分类和事件会保留，尚未完成的工作不会继续；不能自动撤销已保存内容。', action: () => void stopCrawler() })}>
              {crawler.stopping || stoppingCrawler ? '正在停止…' : '停止任务'}
            </button>}
            {Boolean(data?.pool.pending) && <button className="btn btn-outline" disabled={!environment?.ready || crawler?.running}
              onClick={() => void runCrawler('classify')}><RefreshCw size={15} aria-hidden="true" />重试分类</button>}
            <button className="btn btn-primary" disabled={!environment?.ready || crawler?.running}
              onClick={() => setConfirm({ title: '启动新闻采集', description: '将抓取全部来源，自动翻译、分类并更新新闻焦点。', action: () => void runCrawler() })}>
              {crawler?.running ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
              {crawler?.running ? '任务进行中' : '运行采集'}
            </button>
          </div>
        </header>
        {environmentChecking && <p className="muted" role="status">正在检查采集环境…</p>}
        {environmentError && <><ErrorMessage>采集环境检查失败：{environmentError}</ErrorMessage><button className="text-button" onClick={() => void checkEnvironment()}>重新检查</button></>}
        {environment && !environment.ready && <p className="configuration-note">
          缺少依赖：{environment.missing.join('、')}。在 webapp 目录运行 <code>npm run setup:crawler</code> 后重启服务。
        </p>}
        {environment?.ready && !environment.translationConfigured && <p className="configuration-note">
          在 <code>webapp/.env</code> 设置 <code>DEEPSEEK_API_KEY</code> 后重启服务。
        </p>}
        {crawler?.startedAt && <CrawlerProgress task={crawler} />}
        <Link to="/events" className="text-button crawler-library-link">前往新闻焦点</Link>
        <button className="text-button" disabled={updatingTopics || crawler?.running || !data?.capabilities.ai}
          onClick={() => void updateTopics()}><RefreshCw size={14} className={updatingTopics ? 'spin' : ''} aria-hidden="true" />
          {updatingTopics ? '正在更新栏目话题…' : '更新栏目话题'}
        </button>
      </section>
      <CrawlerSchedule finishedAt={crawler?.finishedAt} onDirtyChange={setScheduleDirty} onSavingChange={setScheduleSaving} />
      <section className="chart-card"><h2>采集记录</h2><div className="data-table-scroll"><table className="data-table log-table"><thead><tr><th>运行时间</th><th>新闻池 / 历史栏目</th><th>新增新闻</th><th>运行结果</th></tr></thead><tbody>{[...(data?.logs || [])].reverse().map((log, i) => <tr key={i}><td>{log.time}</td><td>{log.file.endsWith('news.sqlite') ? '统一新闻池' : Object.entries(categoryLabels).find(([key]) => log.file.includes(`newslist_${key === 'taiwan' ? 'tw' : key}.csv`))?.[1] || '历史记录'}</td><td>{log.amount}</td><td><span className={log.status === '无失败爬虫' ? 'log-success' : 'log-warning'}>{log.status === '无失败爬虫' ? <Check size={13} /> : <Info size={13} />}{log.status === '无失败爬虫' ? '全部采集器正常' : log.status}</span></td></tr>)}</tbody></table></div></section>
    </TabPanel></div>}
    <Presence show={Boolean(editor)}>{editor && <Dialog title={editor.index < 0 ? '新增记录' : `编辑第 ${editor.index + 1} 条记录`} onClose={closeEditor} actions={<><button className="btn btn-outline" onClick={closeEditor}>取消</button><button className="btn btn-primary" onClick={() => { setRows(editor.index < 0 ? [editor.row, ...rows] : rows.map((row, i) => i === editor.index ? editor.row : row)); setDirty(true); setEditor(null) }}>应用到草稿</button></>}><div className="editor-fields">{resource?.columns.map(column => <label key={column}>{labels[column] || column}{column === 'categories' ? <div className="choice-chips">{Object.entries(categoryLabels).map(([value,label]) => <button type="button" key={value} className={editor.row.categories.split('|').includes(value) ? 'selected' : ''} onClick={() => { const values = editor.row.categories.split('|').filter(Boolean); setEditor({ ...editor, row: { ...editor.row, categories: (values.includes(value) ? values.filter(key => key !== value) : [...values,value]).join('|') } }) }}>{label}</button>)}</div> : ['body', 'translated_body', 'prompt', 'code'].includes(column) ? <textarea rows={column === 'prompt' || column === 'code' ? 8 : 4} value={editor.row[column]} onChange={e => setEditor({ ...editor, row: { ...editor.row, [column]: e.target.value } })} /> : <input readOnly={column === 'uid'} value={editor.row[column]} onChange={e => setEditor({ ...editor, row: { ...editor.row, [column]: e.target.value } })} />}</label>)}</div><p className="muted">应用到草稿后，点击「保存更改」才会写入文件。</p></Dialog>}</Presence>
    <Presence show={blocker.state === 'blocked'}>{blocker.state === 'blocked' && <Dialog title="离开数据管理" onClose={() => blocker.reset()} actions={<><button className="btn btn-outline" onClick={() => blocker.reset()}>继续编辑</button>{!writing && <button className="btn btn-primary" onClick={() => blocker.proceed()}>{hasUnsaved ? '放弃修改并离开' : '离开'}</button>}</>}><p>{writing ? '正在保存，请等待保存完成后再离开。' : hasUnsaved ? '当前有尚未保存的修改，离开将放弃这些修改。' : '保存已完成，可以离开。'}</p></Dialog>}</Presence>
    <Presence show={Boolean(confirm)}>{confirm && <Dialog title={confirm.title} onClose={() => setConfirm(null)} actions={<><button className="btn btn-outline" onClick={() => setConfirm(null)}>取消</button><button className="btn btn-primary" onClick={() => { confirm.action(); setConfirm(null) }}>确认</button></>}><p>{confirm.description}</p></Dialog>}</Presence>
  </div>
}
