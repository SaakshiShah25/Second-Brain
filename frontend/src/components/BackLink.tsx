import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { goBack } from '../lib/backCloses'
import { nameBefore } from '../lib/trail'

// The way back, by name: it says where it goes, and goes to where you came from. `to` and `label` are for a page opened straight away
// (a link, a notification), which has nothing before it.
export default function BackLink({ to, label, className = '' }: { to: string; label: string; className?: string }) {
  const navigate = useNavigate()
  const from = nameBefore()
  return (
    <button
      type="button"
      onClick={() => (from ? goBack() : navigate(to, { replace: true }))}
      aria-label={`Back to ${from ?? label}`}
      className={`pressable -ml-2 flex h-11 max-w-[14rem] min-w-0 items-center gap-0.5 pr-2 text-[0.9375rem] font-medium text-link ${className}`}
    >
      <ChevronLeft size={24} strokeWidth={2} className="flex-shrink-0" />
      <span className="truncate">{from ?? label}</span>
    </button>
  )
}
