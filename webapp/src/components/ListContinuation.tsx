import { useEffect, useRef, useState, type RefObject } from 'react'

export type RemoteContinuation = { total: number; loading: boolean; error: string; load: () => void }

export function useListContinuation(total: number, batchSize: number, preloadDistance: number, requiredCount = 0, remote?: RemoteContinuation) {
  const [limit, setLimit] = useState(batchSize)
  const sentinel = useRef<HTMLDivElement>(null)
  const end = remote ? total : Math.min(Math.max(limit, requiredCount), total)
  const hasMore = end < (remote?.total ?? total)
  const next = Math.min(end + batchSize, total)
  const remoteLoad = remote?.load
  const paused = Boolean(remote?.loading || remote?.error)

  useEffect(() => {
    if (!hasMore || paused || !sentinel.current || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        if (remoteLoad) remoteLoad()
        else setLimit(previous => Math.max(previous, next))
      }
    }, { rootMargin: `0px 0px ${preloadDistance}px 0px` })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [hasMore, next, preloadDistance, remoteLoad, paused])

  return { end, hasMore, sentinel, loadMore: remoteLoad ?? (() => setLimit(previous => Math.max(previous, next))) }
}

export default function ListContinuation({ hasMore, sentinel, total, onLoad, remote }: {
  hasMore: boolean; sentinel: RefObject<HTMLDivElement | null>; total: number; onLoad: () => void; remote?: RemoteContinuation
}) {
  return <div className="news-continuation" ref={sentinel}>
    {remote?.error && <p role="alert">{remote.error}</p>}
    {hasMore ? <button type="button" className="text-button" onClick={onLoad} disabled={remote?.loading}>
      {remote?.loading ? '正在读取新闻' : remote?.error ? '重试' : '继续加载'}
    </button>
      : <span role="status">已显示全部 {total.toLocaleString()} 条</span>}
  </div>
}
