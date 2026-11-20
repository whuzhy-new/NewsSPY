import { Link, useLocation, useNavigate, type LinkProps } from 'react-router-dom'
import { rememberReadingPosition } from '../reading-position'

/** Preserve the list entry only for ordinary in-app navigation; new tabs stay independent. */
export function ReadingLink({ to, onClick, kind, ...props }: Omit<LinkProps, 'to' | 'state'> & { to: string; kind: 'news' | 'event' }) {
  const location = useLocation()
  const navigate = useNavigate()
  return <Link {...props} to={to} onClick={event => {
    onClick?.(event)
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || props.target && props.target !== '_self') return
    event.preventDefault()
    rememberReadingPosition(location.key, event.currentTarget, event.detail === 0)
    navigate(to, { state: kind === 'event'
      ? { fromEventLink: true, fromEventKeyboard: event.detail === 0 }
      : { fromNewsLink: true, fromNewsKeyboard: event.detail === 0 } })
  }} />
}

export default function NewsLink(props: Omit<LinkProps, 'to' | 'state'> & { to: string }) {
  return <ReadingLink {...props} kind="news" />
}
