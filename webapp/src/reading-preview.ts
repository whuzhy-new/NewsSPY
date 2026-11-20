export function removeReadingPreview() {
  const preview = document.getElementById('newsspy-reading-preview')
  if (!preview) return
  const focused = document.activeElement
  const href = focused instanceof HTMLAnchorElement && preview.contains(focused)
    ? focused.getAttribute('href')
    : null
  preview.remove()
  if (href) {
    const links = document.querySelectorAll<HTMLAnchorElement>('#root a[href]')
    Array.from(links).find(link => link.getAttribute('href') === href)?.focus({ preventScroll: true })
  }
}
