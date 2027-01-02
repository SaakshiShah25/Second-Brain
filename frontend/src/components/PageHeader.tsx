import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

interface PageHeaderProps {
  title?: ReactNode
  subtitle?: ReactNode
  // Where the back chevron goes - shown only on pushed (non-tab) screens.
  // Standalone PWAs have no browser back button on iOS, so every pushed
  // screen needs its own.
  backTo?: string
  backLabel?: string
  actions?: ReactNode
}

// iOS-style large title header: a compact top row (back chevron / page
// actions / profile) above a big serif title - the pattern Apple Notes,
// Things and Bear all use, so a screen's name is unmissable without a
// desktop-style toolbar.
export default function PageHeader({ title, subtitle, backTo, backLabel = 'Back', actions }: PageHeaderProps) {
  const navigate = useNavigate()
  // On a laptop the profile button is in the sidebar, so a row holding only that would be a blank strip.
  const hasTopRow = backTo || actions
  return (
    <header className="mb-4">
      {hasTopRow && (
        <div className="flex h-11 items-center gap-2">
          {backTo && (
            <button
              type="button"
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate(backTo))}
              className="pressable -ml-2 flex h-11 items-center gap-0.5 pr-2 text-[0.9375rem] font-medium text-link"
            >
              <ChevronLeft size={24} strokeWidth={2} />
              {backLabel}
            </button>
          )}
          <span className="flex-1" />
          {actions}
        </div>
      )}
      {title && (
        <h1 className="font-display text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.03em] text-text">{title}</h1>
      )}
      {subtitle && <p className="mt-1 text-[0.9375rem] text-text-muted">{subtitle}</p>}
    </header>
  )
}
