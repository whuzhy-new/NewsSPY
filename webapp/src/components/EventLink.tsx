import { Link, type LinkProps } from 'react-router-dom'
import NewsLink from './NewsLink'

export default function EventLink({ to, ...props }: Omit<LinkProps, 'state' | 'replace' | 'to'> & { to: string }) {
  if (to.startsWith('/news/')) return <NewsLink {...props} to={to} />
  return <Link {...props} to={to} state={to.startsWith('/events/') ? { fromEventLink: true } : undefined} />
}
