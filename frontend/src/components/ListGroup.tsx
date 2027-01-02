import type { ReactNode } from 'react'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Kind } from '../lib/kinds'
import IconTile, { KindTile } from './IconTile'

// iOS "inset grouped" list - the Settings-app pattern: a small
// header, a rounded card of hairline-separated rows, and an optional
// footnote. Used for Settings and any other list of short actions.
export function ListGroup({ title, footer, children }: { title?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-6">
      {title && <h2 className="mb-1.5 px-4 text-[0.875rem] font-semibold text-text-muted">{title}</h2>}
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">{children}</div>
      {footer && <p className="mt-1.5 px-4 text-[0.8125rem] leading-relaxed text-text-faint">{footer}</p>}
    </section>
  )
}

interface ListRowProps {
  // A thing of yours (kind) in its own colour, or an action or a setting (icon) in grey.
  kind?: Kind
  icon?: LucideIcon
  // A custom leading visual instead of `icon` (e.g. the Google logo).
  leading?: ReactNode
  label: ReactNode
  detail?: ReactNode
  // What it is set to now, said quietly on the right ("Dark").
  value?: ReactNode
  trailing?: ReactNode
  onClick?: () => void
  to?: string
  chevron?: boolean
  danger?: boolean
  disabled?: boolean
}

export function ListRow({ kind, icon, leading, label, detail, value, trailing, onClick, to, chevron, danger, disabled }: ListRowProps) {
  const body = (
    <>
      {leading && (
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-bg-elevated">{leading}</span>
      )}
      {kind && <KindTile kind={kind} size="sm" />}
      {icon && <IconTile icon={icon} size="sm" quiet danger={danger} />}
      <span className="min-w-0 flex-1">
        <span className={`block text-[0.9375rem] ${danger ? 'text-danger' : 'text-text'}`}>{label}</span>
        {detail && <span className="mt-0.5 block text-[0.8125rem] leading-snug text-text-muted">{detail}</span>}
      </span>
      {value && <span className="max-w-[55%] flex-shrink-0 truncate text-[0.9375rem] text-text-muted">{value}</span>}
      {trailing}
      {(chevron || to) && <ChevronRight size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint" />}
    </>
  )
  const cls = `flex min-h-[3.25rem] w-full items-center gap-3 px-4 py-2.5 text-left ${
    onClick || to ? 'pressable' : ''
  } disabled:opacity-50`
  if (to) {
    return (
      <Link to={to} className={cls}>
        {body}
      </Link>
    )
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} disabled={disabled} className={cls}>
        {body}
      </button>
    )
  }
  return <div className={cls}>{body}</div>
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={`flex h-[1.9rem] w-[3.1rem] flex-shrink-0 items-center rounded-full p-0.5 transition-colors ${
        on ? 'bg-accent' : 'bg-border-strong'
      }`}
    >
      <span
        className={`h-[1.65rem] w-[1.65rem] rounded-full bg-white shadow-sm transition-transform ${
          on ? 'translate-x-[1.2rem]' : 'translate-x-0'
        }`}
      />
    </button>
  )
}
