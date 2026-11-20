export function installAssetRecovery() {
  window.addEventListener('vite:preloadError', event => {
    if (!navigator.onLine) return
    const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src
    const key = `newsspy:asset-recovery:${location.pathname}`
    try {
      if (!entry || sessionStorage.getItem(key) === entry) return
      sessionStorage.setItem(key, entry)
    } catch {
      // Without storage a reload could loop while the resource is missing.
      return
    }
    event.preventDefault()
    location.reload()
  })
}
