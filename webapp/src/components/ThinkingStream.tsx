import { useLayoutEffect, useRef } from 'react'
import { Brain, ChevronDown } from 'lucide-react'

export default function ThinkingStream({ text, active }: { text: string; active: boolean }) {
  const content = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  function scrollToEnd() {
    const element = content.current
    if (element && follow.current) element.scrollTop = element.scrollHeight
  }
  useLayoutEffect(scrollToEnd, [text])
  return <details className="thinking-stream" open onToggle={scrollToEnd}>
    <summary><Brain size={16} aria-hidden="true" />思考过程<ChevronDown size={15} aria-hidden="true" /></summary>
    <div className="thinking-stream-content" ref={content} tabIndex={0} role="region" aria-label="思考内容" onScroll={event => {
      const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
      follow.current = scrollHeight - scrollTop - clientHeight <= 24
    }}>{text}{active && <span className="stream-cursor" aria-hidden="true" />}</div>
  </details>
}
