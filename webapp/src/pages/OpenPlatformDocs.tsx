import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { html, sections } from 'virtual:newsspy-open-platform-guide'

export default function OpenPlatformDocs() {
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    const frame = requestAnimationFrame(() => {
      const heading = document.getElementById(hash.slice(1))
      heading?.focus({ preventScroll: true })
      heading?.scrollIntoView()
    })
    return () => cancelAnimationFrame(frame)
  }, [hash])
  return <div className="platform-docs">
    <article className="platform-doc-article" aria-label="接入文档" dangerouslySetInnerHTML={{ __html: html }} />
    <nav className="platform-doc-toc" aria-label="文档目录">
      {sections.map(([name, id]) => <a key={id} href={`#${id}`}>{name}</a>)}
    </nav>
  </div>
}
