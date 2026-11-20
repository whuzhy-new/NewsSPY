import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { ErrorMessage } from '../components/Shared'
import './account.css'

export default function Login() {
  const { session, login, sessionMessage } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setMessage('')
    try { await login(String(fields.get('username')), String(fields.get('password'))); if (pathname === '/login') navigate('/', { replace: true }) }
    catch (error) { setMessage((error as Error).message) }
    finally { setBusy(false) }
  }

  return <main id="main-content" className="login-page">
    <section className="login-card" aria-labelledby="login-heading">
      <img src="/newsspy-logo.svg" alt="NewsSPY" width="160" height="34" />
      <h1 id="login-heading">登录</h1>
      {sessionMessage && <p role="status">{sessionMessage}</p>}
      <form className="account-form" onSubmit={submit}>
        <label>用户名<input name="username" autoComplete="username" autoCapitalize="none" maxLength={32} required /></label>
        <label>密码<input name="password" type="password" autoComplete="current-password" maxLength={1024} required /></label>
        {message && <ErrorMessage>{message}</ErrorMessage>}
        {!session?.initialized && <p className="muted">请先在服务器终端创建管理员账号。</p>}
        <button className="btn btn-primary" disabled={busy || !session?.initialized}>{busy ? '登录中…' : '登录'}</button>
      </form>
    </section>
  </main>
}
