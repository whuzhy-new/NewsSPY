import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../lib'
import { useAuth } from '../auth'
import { ErrorMessage, Loading } from '../components/Shared'
import './account.css'

const scopeLabels: Record<string, string> = {
  'news:read': '读取最近 7 天的新闻',
  'events:read': '读取最近 7 天有进展的事件及关联报道',
}

type Authorization = { client: { id: string; name: string; redirectOrigin?: string }; scopes: string[]; transaction: string }
type Grant = { id: string; clientName: string; scopes: string[]; createdAt: string; expiresAt: string }
const grantDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23',
})

export function OAuthConsent() {
  const { search } = useLocation()
  const user = useAuth().session?.user
  const [authorization, setAuthorization] = useState<Authorization | null>(null)
  const [scopes, setScopes] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [callback, setCallback] = useState<{ url: string; approved: boolean } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setAuthorization(null)
    setError('')
    api<Authorization>(`/api/oauth/authorize${search}`, { signal: controller.signal }).then(result => {
      setAuthorization(result)
      setScopes(result.scopes)
    }).catch(error => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [search])

  async function decide(approve: boolean) {
    if (!authorization || busy) return
    setBusy(true)
    setError('')
    try {
      const { redirectTo } = await api<{ redirectTo: string }>('/api/oauth/authorize', {
        method: 'POST',
        body: JSON.stringify({ transaction: authorization.transaction, approve, scopes }),
      })
      const hostname = new URL(redirectTo).hostname
      if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
        setCallback({ url: redirectTo, approved: approve }); setBusy(false)
      } else window.location.assign(redirectTo)
    } catch (error) {
      setError((error as Error).message)
      setBusy(false)
    }
  }

  return <main id="main-content" className="login-page">
    <section className="login-card" aria-labelledby="authorize-title">
      <img src="/newsspy-logo.svg" alt="NewsSPY" width="160" height="34" />
      <h1 id="authorize-title">应用授权</h1>
      {callback ? <>
        <p role="status">{callback.approved ? '已同意授权，等待客户端完成连接。' : '已拒绝授权，请返回客户端。'}</p>
        <p className="muted">请尽快在运行客户端的设备上打开返回地址；授权码两分钟后失效。若无法连接，请确认客户端正在运行后从客户端重新发起。连接成功后可在授权管理中撤销授权。</p>
        <div className="oauth-actions"><a className="btn btn-primary" href={callback.url} target="_blank" rel="noopener noreferrer">返回客户端</a><Link className="btn btn-outline" to="/open-platform/grants">授权管理</Link></div>
      </> : authorization && <>
        <strong className="oauth-client-name">{authorization.client.name}</strong>
        <p className="muted">授权账号 {user?.username} · 授权有效期 30 天</p>
        {authorization.client.redirectOrigin && <p className="muted oauth-client-name">返回地址 {authorization.client.redirectOrigin}</p>}
        {authorization.client.redirectOrigin && /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(?::|$)/i.test(authorization.client.redirectOrigin) && <p className="muted">请在运行客户端的设备上完成授权。</p>}
        <fieldset className="oauth-scopes" disabled={busy}>
          <legend>选择允许的权限</legend>
          {authorization.scopes.map(scope => <label key={scope}>
            <input type="checkbox" checked={scopes.includes(scope)} onChange={event => {
              setScopes(current => event.target.checked ? [...current, scope] : current.filter(item => item !== scope))
            }} />
            {scopeLabels[scope] ?? scope}
          </label>)}
        </fieldset>
        <div className="oauth-actions">
          <button className="btn btn-outline" disabled={busy} onClick={() => void decide(false)}>拒绝</button>
          <button className="btn btn-primary" disabled={busy || !scopes.length} onClick={() => void decide(true)}>授权</button>
        </div>
      </>}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {!authorization && (error ? <Link className="text-button" to="/">返回工作台</Link> : <Loading label="正在读取授权请求" />)}
    </section>
  </main>
}

function AuthorizedApps() {
  const [grants, setGrants] = useState<Grant[] | null>(null)
  const [pending, setPending] = useState('')
  const [confirming, setConfirming] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api<{ grants: Grant[] }>('/api/oauth/grants', { signal: controller.signal }).then(result => {
      setGrants(result.grants)
    }).catch(error => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [attempt])

  async function revoke(grant: Grant) {
    setPending(grant.id)
    setError('')
    setNotice('')
    try {
      await api(`/api/oauth/grants/${encodeURIComponent(grant.id)}`, { method: 'DELETE' })
      setGrants(previous => previous?.filter(item => item.id !== grant.id) ?? [])
      setConfirming('')
      setNotice(`已撤销 ${grant.clientName} 的授权`)
    } catch (error) { setError((error as Error).message) }
    finally { setPending('') }
  }

  return <section className="account-panel">
    <h2>已授权应用</h2>
    {grants?.length ? <ul className="oauth-grants">{grants.map(grant => <li key={grant.id}>
      <div>
        <strong>{grant.clientName}</strong>
        <p className="muted">{grant.scopes.map(scope => scopeLabels[scope] ?? scope).join('、')}</p>
        <p className="muted">授权于 <time dateTime={grant.createdAt}>{grantDate.format(new Date(grant.createdAt))}</time>
          {' · '}到期于 <time dateTime={grant.expiresAt}>{grantDate.format(new Date(grant.expiresAt))}</time></p>
      </div>
      {confirming === grant.id ? <div className="oauth-actions" role="group" aria-label={`确认撤销 ${grant.clientName} 的授权`}>
        <button autoFocus className="btn btn-outline" disabled={Boolean(pending)} onClick={() => setConfirming('')}>取消</button>
        <button className="btn btn-dark" disabled={Boolean(pending)} onClick={() => void revoke(grant)}>{pending ? '撤销中…' : '确认撤销'}</button>
      </div> : <button className="btn btn-outline" disabled={Boolean(pending)} aria-label={`撤销 ${grant.clientName} 的授权`} onClick={() => setConfirming(grant.id)}>撤销</button>}
    </li>)}</ul> : grants ? <div className="platform-no-grants">
      <p className="muted">暂无已授权应用</p>
      <Link to="/open-platform" className="text-button">开始接入</Link>
    </div> : !error && <Loading label="正在读取授权" />}
    {notice && <p role="status">{notice}</p>}
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {!grants && error && <button className="btn btn-outline" onClick={() => { setError(''); setAttempt(value => value + 1) }}>重试</button>}
  </section>
}

export function PlatformGrants() {
  return <div className="platform-grants"><AuthorizedApps /></div>
}
