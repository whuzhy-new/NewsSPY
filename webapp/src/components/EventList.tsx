import { useEffect, useRef } from 'react'
import type { Event, News } from '../types'
import type { EventConnection } from '../event-connections'
import EventCard from './EventCard'
import { Empty } from './Shared'
import ListContinuation, { useListContinuation, type RemoteContinuation } from './ListContinuation'
import focus from '../../shared/event-focus.json'

const pageSize = focus.pageSize

export default function EventList({ events, news, connections, focusIndex = -1, emptyTitle = '暂无事件', sourceIndex, remote }: {
  events: Event[]; news: News[]; connections?: ReadonlyMap<Event, EventConnection[]>; focusIndex?: number; emptyTitle?: string
  sourceIndex?: ReadonlyMap<string, readonly News[]>; remote?: RemoteContinuation
}) {
  const { end, hasMore, sentinel, loadMore } = useListContinuation(events.length, pageSize, 320, focusIndex + 1, remote)
  const focusNext = useRef<number | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (remote?.error) focusNext.current = null
    else if (next !== null && end > next) {
      focusNext.current = null
      document.getElementById(`summary-event-${next}`)?.focus()
    }
  }, [end, remote?.error])

  if (!events.length) return <Empty title={emptyTitle} description="" />
  return <>
    {events.slice(0, end).map((event, index) => <EventCard key={event.eventId ?? index} event={event} index={index} news={news}
      connections={connections?.get(event)} sourceIndex={sourceIndex} />)}
    <ListContinuation hasMore={hasMore} sentinel={sentinel} total={remote?.total ?? events.length} remote={remote} onLoad={() => {
      focusNext.current = end
      loadMore()
    }} />
  </>
}
