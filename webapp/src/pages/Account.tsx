import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth, type User } from '../auth'
import { ErrorMessage, Loading } from '../components/Shared'
import Modal from '../components/Modal'
import { api } from '../lib'
import './account.css'

export default function Account() {
  const { session, logout, changePassword } = useAuth()
  const user = session?.user
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!user) return null

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }

  function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const password = fields.get('password')
    if (password !== fields.get('confirmation')) { setError('两次输入的新密码不一致。'); return }
    void run(() => changePassword(String(fields.get('current')), String(password)))
  }

  return <div className="account-page">
    <div className="account-identity"><strong>{user.username}</strong><span>{user.role === 'admin' ? '管理员' : '读者'}</span>
      <button className="btn btn-outline" disabled={busy} onClick={() => void run(logout)}>退出登录</button>
    </div>
    <section className="account-panel">
      <h2>修改密码</h2>
      <p className="muted">修改后所有会话将退出，请使用新密码重新登录。</p>
      <form className="account-form" onSubmit={submitPassword}>
        <label>当前密码<input name="current" type="password" autoComplete="current-password" maxLength={1024} required /></label>
        <label>新密码<input name="password" type="password" autoComplete="new-password" placeholder="至少 15 个字符" minLength={15} maxLength={1024} required /></label>
        <label>确认新密码<input name="confirmation" type="password" autoComplete="new-password" minLength={15} maxLength={1024} required /></label>
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <button className="btn btn-primary" disabled={busy}>保存密码并退出</button>
      </form>
    </section>
    <Link to="/open-platform/grants" className="btn btn-outline">管理已授权应用</Link>
    {user.role === 'admin' && <Link to="/admin/accounts" className="btn btn-outline">用户管理</Link>}
  </div>
}

export function AccountManagement() {
  const { session } = useAuth()
  const [users, setUsers] = useState<User[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [confirming, setConfirming] = useState<User | null>(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoadError('')
    api<User[]>('/api/admin/accounts', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setUsers(result)
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(error.message)
    })
    return () => controller.abort()
  }, [attempt])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() }
    catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    void run(async () => {
      const user = await api<User>('/api/admin/accounts', { method: 'POST', body: JSON.stringify(Object.fromEntries(fields)) })
      setUsers(current => [...(current ?? []), user].sort((a, b) => a.username.localeCompare(b.username)))
      form.reset()
    })
  }

  function toggle(user: User) {
    void run(async () => {
      const updated = await api<User>(`/api/admin/accounts/${user.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !user.enabled }) })
      setUsers(current => current?.map(account => account.id === updated.id ? updated : account) ?? null)
      setConfirming(null)
      setNotice(`已${updated.enabled ? '启用' : '停用'} ${updated.username}`)
    })
  }

  return <div className="account-page">
    <section className="account-panel">
      <h2>新增账号</h2>
      <form className="account-form account-create" onSubmit={create}>
        <label>用户名<input name="username" autoComplete="off" autoCapitalize="none" minLength={3} maxLength={32} required /></label>
        <label>初始密码<input name="password" type="password" autoComplete="new-password" placeholder="至少 15 个字符" minLength={15} maxLength={1024} required /></label>
        <label>角色<select name="role" defaultValue="reader"><option value="reader">读者</option><option value="admin">管理员</option></select></label>
        <button className="btn btn-primary" disabled={busy || !users}>创建账号</button>
      </form>
    </section>
    {error && !confirming && <ErrorMessage>{error}</ErrorMessage>}
    {notice && <div role="status" className="success-message">{notice}</div>}
    <section className="account-panel">
      <h2>账号列表</h2>
      {users ? <table className="account-table">
        <thead><tr><th scope="col">用户名</th><th scope="col">角色</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>
        <tbody>{users.map(user => <tr key={user.id}>
          <td>{user.username}</td><td>{user.role === 'admin' ? '管理员' : '读者'}</td><td>{user.enabled ? '启用' : '停用'}</td>
          <td>{user.id === session?.user?.id ? '当前账号' : <button className="text-button" disabled={busy} aria-label={`${user.enabled ? '停用' : '启用'} ${user.username}`} onClick={() => user.enabled ? (setError(''), setConfirming(user)) : toggle(user)}>{user.enabled ? '停用' : '启用'}</button>}</td>
        </tr>)}</tbody>
      </table> : loadError ? <><ErrorMessage>{loadError}</ErrorMessage><button type="button" className="btn btn-outline" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}>重试读取账号</button></> : <Loading label="正在读取账号" />}
    </section>
    <Modal open={Boolean(confirming)} title="停用账号" initialFocus="[data-cancel-account]"
      onClose={() => { if (!busy) { setConfirming(null); setError('') } }}
      actions={<><button type="button" data-cancel-account className="btn btn-outline" disabled={busy} onClick={() => { setConfirming(null); setError('') }}>取消</button><button type="button" className="btn btn-dark" disabled={busy} onClick={() => { if (confirming) toggle(confirming) }}>{busy ? '停用中…' : '停用账号'}</button></>}>
      <p>停用 {confirming?.username} 将退出该账号的所有会话并撤销应用授权。重新启用后，应用需要重新授权。</p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </Modal>
  </div>
}
