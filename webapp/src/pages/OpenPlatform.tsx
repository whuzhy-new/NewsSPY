import { useEffect, useState } from 'react'
import { Link, Outlet, matchPath, useLocation } from 'react-router-dom'
import { ArrowRight, BookOpen, Check, Clipboard, Download, KeyRound, Newspaper, Layers3, LayoutGrid } from 'lucide-react'
import Tabs, { TabPanel } from '../components/Tabs'
import './open-platform.css'

const base = '/open-platform'
const platformTabs = [
  { id: 'overview', to: base, label: '概览', Icon: LayoutGrid },
  { id: 'docs', to: `${base}/docs`, label: '接入文档', Icon: BookOpen },
  { id: 'grants', to: `${base}/grants`, label: '授权管理', Icon: KeyRound },
]
const download = '/downloads/newsspy-news.zip'
const origin = window.location.origin
const setupPrompt = `帮我在当前客户端接入 NewsSPY。下载 ${origin}${download}，把其中的 newsspy-news 安装到客户端的 Skill 目录。添加名为 newsspy 的远程 MCP，使用 Streamable HTTP，地址为 ${origin}/mcp。已配置的项目直接复用。

请在运行客户端的设备上从客户端发起 OAuth，我会在它打开的页面授权。连接后调用 search_news 和 search_events 各查询 1 条，确认可用。如果客户端需要我操作，请打开对应界面并只告诉我当前这一步。`

export default function OpenPlatform() {
  const { pathname } = useLocation()
  const activeTab = platformTabs.find(tab => matchPath(tab.to, pathname))?.id ?? platformTabs[0].id
  return <div className="open-platform page-enter">
    <div className="content-toolbar">
      <Tabs label="开放平台导航" value={activeTab} options={platformTabs} panelId="platform-tab-panel" />
    </div>
    <TabPanel id="platform-tab-panel" value={activeTab}>
      <Outlet />
    </TabPanel>
  </div>
}

export function PlatformOverview() {
  const [copy, setCopy] = useState<'idle' | 'done' | 'error'>('idle')
  async function copySetup() {
    try { await navigator.clipboard.writeText(setupPrompt); setCopy('done') }
    catch { setCopy('error') }
  }
  useEffect(() => {
    if (copy !== 'done') return
    const timer = window.setTimeout(() => setCopy('idle'), 2500)
    return () => window.clearTimeout(timer)
  }, [copy])

  return <>
    <section className="platform-start" aria-labelledby="platform-start-heading">
      <div className="platform-start-intro">
        <h2 id="platform-start-heading">在 Agent 中查询<br />NewsSPY 新闻与事件</h2>
        <p>通过 OAuth 授权，查询近 7 天的新闻、事件进展与关联报道。</p>
        <div className="platform-actions">
          <a href={download} download="newsspy-news.zip" className="btn btn-dark"><Download size={16} aria-hidden="true" />下载 Skill</a>
          <Link to={base + '/docs'} className="btn btn-outline"><BookOpen size={16} aria-hidden="true" />接入文档</Link>
        </div>
      </div>
      <div className="platform-quickstart">
        <h3>交给 Agent 接入</h3>
        <p>复制到你的 Agent 对话，按客户端提示完成授权。</p>
        <div className="platform-command">
          <pre tabIndex={0} aria-label="NewsSPY 接入提示词">{setupPrompt}</pre>
        </div>
        <button type="button" className="btn btn-dark platform-copy-setup" onClick={() => void copySetup()}>
          {copy === 'done' ? <Check size={16} aria-hidden="true" /> : <Clipboard size={16} aria-hidden="true" />}
          {copy === 'done' ? '已复制' : '复制接入提示词'}
        </button>
        <span role="status" className={copy === 'error' ? '' : 'platform-sr-only'}>
          {copy === 'done' ? '接入提示词已复制' : copy === 'error' ? '请选中上方提示词手动复制。' : ''}
        </span>
      </div>
    </section>
    <section className="platform-capabilities" aria-labelledby="platform-api-heading">
      <h2 id="platform-api-heading">数据接口</h2>
      <div className="platform-api-grid">
        <Link to={base + '/docs#api'} className="platform-api-link">
          <span className="platform-api-icon"><Newspaper size={20} aria-hidden="true" /></span>
          <span><strong>新闻</strong><code>GET /api/v1/news</code></span>
          <ArrowRight size={17} aria-hidden="true" />
        </Link>
        <Link to={base + '/docs#api'} className="platform-api-link">
          <span className="platform-api-icon"><Layers3 size={20} aria-hidden="true" /></span>
          <span><strong>新闻事件</strong><code>GET /api/v1/events</code></span>
          <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </div>
    </section>
    <Link className="platform-manage-link" to={base + '/grants'}>
      <KeyRound size={18} aria-hidden="true" /><strong>授权管理</strong><ArrowRight size={16} aria-hidden="true" />
    </Link>
  </>
}

