import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Inbox, LoaderCircle, AlertCircle } from 'lucide-react'
import { Link, type LinkProps } from 'react-router-dom'
import SectionBrand, { type SectionBrandName } from './SectionBrand'
export function PageHeading({ title, brand, children }: { title: string; brand?: SectionBrandName; children?: ReactNode }) {
  return <div className={`page-heading${brand ? ' page-heading--branded' : ''}`}><h1 aria-label={brand ? title : undefined}>{brand ? <SectionBrand name={brand} /> : title}</h1>{children && <div className="page-actions">{children}</div>}</div>
}
const headingStyles = {
  standard: 'section-heading', home: 'home-panel-heading', feed: 'section-feed-heading',
  timeline: 'event-report-heading', analysis: 'insight-heading',
}

export function SectionHeading({ title, children, id, variant = 'standard', beforeTitle, titleGroupClassName, titleTabIndex }: {
  title: ReactNode; children?: ReactNode; id?: string; variant?: keyof typeof headingStyles
  beforeTitle?: ReactNode; titleGroupClassName?: string; titleTabIndex?: number
}) {
  const heading = <h2 id={id} tabIndex={titleTabIndex}>{title}</h2>
  return <header className={`shared-section-heading ${headingStyles[variant]}`}>
    {variant === 'standard' || beforeTitle || titleGroupClassName
      ? <div className={titleGroupClassName}>{beforeTitle}{heading}</div>
      : heading}
    {children}
  </header>
}

export function ForwardLink({ children, iconSize = 14, ...props }: LinkProps & { iconSize?: number }) {
  return <Link {...props}>{children}<ArrowRight size={iconSize} aria-hidden="true" /></Link>
}
export function Empty({ title = '暂时没有匹配的新闻', description = '试试调整关键词、媒体来源或时间范围。', children }: { title?: string; description?: string; children?: ReactNode }) {
  return <div className="empty-state"><span><Inbox size={28} strokeWidth={1.3} /></span><h3>{title}</h3>{description && <p>{description}</p>}{children}</div>
}
export function Loading({ label = '正在载入新闻' }: { label?: string }) { return <div className="loading-state" role="status"><LoaderCircle className="spin" size={24} aria-hidden="true" /><span>{label}</span></div> }
export function ErrorMessage({ children }: { children: ReactNode }) { return <div className="error-message" role="alert"><AlertCircle size={17} /><span>{children}</span></div> }
export function Pagination({ page, total, pageSize, onChange }: { page: number; total: number; pageSize: number; onChange: (page: number) => void }) {
  const pages = Math.ceil(total / pageSize)
  if (pages < 2) return null
  return <div className="pagination"><span>第 {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} 条，共 {total.toLocaleString()} 条</span><div><button className="icon-button" aria-label="上一页" disabled={page === 1} onClick={() => onChange(page - 1)}><ArrowLeft size={17} /></button><span>{page} / {pages}</span><button className="icon-button" aria-label="下一页" disabled={page === pages} onClick={() => onChange(page + 1)}><ArrowRight size={17} /></button></div></div>
}
