import { ChevronRight, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useRediscover } from '../api/boards'

// One line on Home about something set aside long ago; the rest is on its own page.
export default function RediscoverRow() {
  const { data } = useRediscover()
  const first = data?.cards[0]
  if (!first) return null
  return (
    <Link to="/rediscover" className="pressable mt-1.5 flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border bg-bg-card px-4 py-2.5">
      <Sparkles size={18} strokeWidth={2} className="flex-shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9375rem]">{first.title}</span>
        <span className="block truncate text-[0.8125rem] text-text-muted">Remember this? {data!.cards.length > 1 ? `${data!.cards.length - 1} more to rediscover` : first.why}</span>
      </span>
      <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
    </Link>
  )
}
