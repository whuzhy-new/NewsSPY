import React from 'react'
import ReactDOM from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { AuthProvider, readEmbeddedSession } from './auth'
import App from './App'
import { installAssetRecovery } from './asset-recovery'
import { prepareFirstRoute } from './route-pages'
import { removeReadingPreview } from './reading-preview'
import './oppofonts.css'
import './tokens.css'
import './styles.css'
import './reading-preview.css'
installAssetRecovery()

async function start() {
  const session = readEmbeddedSession()
  const routeReady = session?.user
    ? prepareFirstRoute(location.pathname, session.user.role === 'admin', location.search)
    : undefined
  const styles = (window as Window & { __newsspyStyles?: Promise<boolean> }).__newsspyStyles
  if (styles && !await styles) {
    const preview = document.querySelector('#newsspy-reading-preview main')
    if (preview) {
      const retry = document.createElement('a')
      retry.href = location.href
      retry.className = 'btn btn-primary'
      retry.textContent = '重新载入'
      preview.append(retry)
      return
    }
  }
  if (routeReady) await routeReady
  if (session) {
    if (!session.user) removeReadingPreview()
    document.getElementById('newsspy-navigation')?.remove()
  }
  const router = createBrowserRouter([{ path: '*', element: <AuthProvider initialSession={session}><App /></AuthProvider> }])
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><RouterProvider router={router} /></React.StrictMode>,
  )
}

void start()
