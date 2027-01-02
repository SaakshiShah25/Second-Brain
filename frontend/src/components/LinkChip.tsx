import { ExternalLink } from 'lucide-react'
import { siteOf } from '../lib/taskLink'

// A link on a row: the site's name (small: only the icon, where a row has no room), opened with a tap. It stands beside the row's own button, and its press never reaches the row.
export default function LinkChip({ url, label, small = false, className = '' }: { url: string; label?: string | null; small?: boolean; className?: string }) {
  if (!/^https?:\/\//i.test(url)) return null
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onPointerDown={stop}
      aria-label={`Open ${label || siteOf(url)}`}
      className={`pressable inline-flex items-center rounded-full bg-accent-soft text-[0.8125rem] font-medium text-accent ${small ? 'h-8 w-8 flex-shrink-0 justify-center' : 'h-7 max-w-full gap-1.5 px-2.5'} ${className}`}
    >
      <ExternalLink size={13} strokeWidth={2.2} className="flex-shrink-0" />
      {!small && <span className="min-w-0 truncate">{label || siteOf(url)}</span>}
    </a>
  )
}
