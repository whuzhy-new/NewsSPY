import { Link, type LinkProps } from 'react-router-dom'
import NewsLink, { ReadingLink } from './NewsLink'

export default function EventLink({ to, ...props }: Omit<LinkProps, 'state' | 'replace' | 'to'> & { to: string }) {
  if (to.startsWith('/news/')) return <NewsLink {...props} to={to} />
  if (to.startsWith('/events/')) return <ReadingLink {...props} to={to} kind="event" />
  return <Link {...props} to={to} />
}
