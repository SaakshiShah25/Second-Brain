import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBackCloses } from '../lib/backCloses'

interface SheetProps {
  children: ReactNode
  // Omit to make the sheet non-dismissable by tapping the scrim (e.g.
  // while a destructive action is in flight, or a required consent).
  onClose?: () => void
  title?: ReactNode
  // Full-height-capped sheet with its own scrolling body (long text).
  tall?: boolean
  // On a laptop: a full-height panel on the right, so the list it came from stays in view. A phone is unchanged.
  drawer?: boolean
  zIndex?: number
}

// Sheets that are open, newest last: Escape (a keyboard on a laptop) closes only the top one.
const openSheets: symbol[] = []

// The one modal surface in the app: a bottom sheet, the native mobile
// pattern (iOS action sheets, Android modal bottom sheets) - it rises
// from where the thumb already is, instead of a desktop-style dialog
// centered in the middle of the screen. Constrained to the same phone
// column as Layout so it lines up on a wider screen too.
export default function Sheet({ children, onClose, title, tall = false, drawer = false, zIndex = 50 }: SheetProps) {
  const id = useRef(Symbol('sheet'))
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useBackCloses(onClose)
  useEffect(() => {
    const mine = id.current
    openSheets.push(mine)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openSheets[openSheets.length - 1] === mine) closeRef.current?.()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      openSheets.splice(openSheets.indexOf(mine), 1)
    }
  }, [])
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  return createPortal(
    <div className={`fixed inset-0 flex items-end justify-center ${drawer ? 'lg:items-stretch lg:justify-end' : 'lg:items-center'}`} style={{ zIndex }}>
      <div
        className="absolute inset-0 bg-[var(--sb-scrim)]"
        style={{ animation: 'scrim-in 0.2s ease-out' }}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`sheet-panel pb-safe relative flex w-full max-w-[480px] flex-col rounded-t-[1.75rem] bg-bg-card shadow-card ${
          drawer
            ? 'sheet-drawer max-h-[92dvh] lg:max-h-none lg:max-w-[30rem] lg:rounded-none lg:border-l lg:border-border'
            : `lg:rounded-[1.75rem] ${tall ? 'max-h-[88dvh] lg:max-w-2xl' : 'max-h-[92dvh] lg:max-w-lg'}`
        }`}
      >
        <div className="flex justify-center pt-2.5 pb-1 lg:hidden">
          <span className="h-1.5 w-10 rounded-full bg-border-strong" />
        </div>
        {title && <div className="px-5 pt-2 pb-1 text-lg font-semibold tracking-tight">{title}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-2 pb-5 lg:pt-5">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
