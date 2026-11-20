import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './lib'
import type { HomeWire, ReadingSnapshot } from './types'
import { navigationQuery, readingScope } from './reading-scope'
import { prepareFirstRoute } from './route-pages'
import { removeReadingPreview } from './reading-preview'

export type User = { id: number; username: string; role: 'admin' | 'reader'; enabled: number }
type Session = { user: User | null; initialized: boolean; home?: HomeWire; reading?: { scope: string; data: ReadingSnapshot } }
declare global {
  interface Window { __newsspyStartup?: { path: string; session: Promise<Session | null> } }
}

const AuthContext = createContext({
  session: null as Session | null,
  error: '',
  sessionMessage: '',
  login: async (_username: string, _password: string) => {},
  logout: async () => {},
  changePassword: async (_current: string, _password: string) => {},
  reload: () => {},
})

export function readEmbeddedSession(): Session | undefined {
  const data = document.getElementById('newsspy-navigation')
  if (!data) return
  try {
    const session = JSON.parse(data.textContent || '')
    return typeof session?.initialized === 'boolean' ? session : undefined
  }
  catch { return undefined }
}

export function AuthProvider({ children, initialSession }: { children: ReactNode; initialSession?: Session }) {
  const [session, setSession] = useState<Session | null>(initialSession ?? null)
  const [error, setError] = useState('')
  const [sessionMessage, setSessionMessage] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (initialSession && attempt === 0) return
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const scope = readingScope(window.location.pathname, window.location.search)
    const query = navigationQuery(scope)
    const load = () => scope
      ? api<Session>(`/api/auth/session?${query}`, options).catch(error => {
        if (controller.signal.aborted) throw error
        return api<Session>('/api/auth/session', options)
      })
      : api<Session>('/api/auth/session', options)
    const startup = window.__newsspyStartup
    const request = attempt === 0 && startup?.path === window.location.pathname + window.location.search
      ? startup.session.then(result => {
        if (controller.signal.aborted) return null
        if (window.__newsspyStartup === startup) delete window.__newsspyStartup
        if (!result) return load()
        return result.reading && scope ? { ...result, reading: { ...result.reading, scope } } : result
      })
      : load()
    request.then(async result => {
      if (controller.signal.aborted || !result) return
      if (result.user) await prepareFirstRoute(window.location.pathname, result.user.role === 'admin', window.location.search)
      if (!controller.signal.aborted) {
        if (!result.user) removeReadingPreview()
        document.getElementById('newsspy-navigation')?.remove()
        setSession(result)
      }
    }).catch((error: Error) => {
      if (!controller.signal.aborted) {
        removeReadingPreview()
        setError(error.message)
      }
    })
    return () => controller.abort()
  }, [attempt, initialSession])

  useEffect(() => {
    const expire = () => {
      setSessionMessage('登录已过期，请重新登录。未保存的后台草稿可在本页面恢复。')
      setSession(current => current && { ...current, user: null })
    }
    window.addEventListener('newsspy:session-expired', expire)
    return () => window.removeEventListener('newsspy:session-expired', expire)
  }, [])

  async function login(username: string, password: string) {
    const { user } = await api<{ user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) })
    await prepareFirstRoute(window.location.pathname, user.role === 'admin', window.location.search)
    setSessionMessage('')
    setSession({ user, initialized: true })
  }

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' })
    setSessionMessage('')
    setSession({ user: null, initialized: true })
  }

  async function changePassword(currentPassword: string, password: string) {
    await api('/api/auth/password', { method: 'PUT', body: JSON.stringify({ currentPassword, password }) })
    setSessionMessage('密码已修改，请使用新密码重新登录。')
    setSession({ user: null, initialized: true })
  }

  function reload() {
    setError('')
    setAttempt(current => current + 1)
  }

  return <AuthContext.Provider value={{ session, error, sessionMessage, login, logout, changePassword, reload }}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
