import type { ReactNode } from 'react'
import { useNameHere } from '../lib/useTrail'
import TopBar from './TopBar'

interface PageHeaderProps {
  title?: ReactNode
  subtitle?: ReactNode
  // Where the back chevron goes - shown only on pushed (non-tab) screens.
  // Standalone PWAs have no browser back button on iOS, so every pushed
  // screen needs its own.
  backTo?: string
  backLabel?: string
  actions?: ReactNode
  name?: string // what the page is called, when its heading is its own
}

// iOS-style large title header: a compact top row (back chevron / page
// actions / profile) above a big serif title - the pattern Apple Notes,
// Things and Bear all use, so a screen's name is unmissable without a
// desktop-style toolbar.
export default function PageHeader({ title, subtitle, backTo, backLabel = 'Back', actions, name = typeof title === 'string' ? title : undefined }: PageHeaderProps) {
  useNameHere(name)
  return (
    <>
    {backTo && <TopBar backTo={backTo} backLabel={backLabel} title={name} actions={actions} />}
    <header className="mb-4">
      {!backTo && actions && <div className="flex h-11 items-center justify-end gap-2">{actions}</div>}
      {title && (
        <h1 className="font-display text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.03em] text-text">{title}</h1>
      )}
      {subtitle && <p className="mt-1 text-[0.9375rem] text-text-muted">{subtitle}</p>}
    </header>
    </>
  )
}
