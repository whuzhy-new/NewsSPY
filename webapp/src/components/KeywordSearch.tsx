import { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import './news-search.css'

export default function KeywordSearch({ value, onSearch, label = '搜索新闻' }: {
  value: string; onSearch: (query: string) => void; label?: string
}) {
  const [draft, setDraft] = useState(value)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { setDraft(value) }, [value])
  function clear() {
    setDraft('')
    input.current?.focus()
    if (value) onSearch('')
  }
  return <form className="keyword-search" role="search" aria-label={label} onSubmit={event => {
    event.preventDefault()
    const query = draft.trim()
    setDraft(query)
    onSearch(query)
  }}>
    <input ref={input} type="search" aria-label={label} placeholder="输入关键词" value={draft} onChange={event => setDraft(event.target.value)} />
    {draft && <button className="icon-button keyword-clear" type="button" onClick={clear} aria-label="清除关键词"><X size={15} /></button>}
    <button type="submit" className="keyword-submit" aria-label="提交关键词搜索"><Search size={16} aria-hidden="true" /></button>
  </form>
}
