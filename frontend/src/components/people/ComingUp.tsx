import { CalendarHeart, ChevronRight, ListTodo, Plane, type LucideProps } from 'lucide-react'
import type { ComponentType } from 'react'
import { useNavigate } from 'react-router-dom'
import type { PersonUpcoming } from '../../api/types'
import { friendlyDate, midSentence } from '../../lib/dates'
import { itemPath } from '../../lib/items'

const ICON: Record<PersonUpcoming['kind'], ComponentType<LucideProps>> = { date: CalendarHeart, todo: ListTodo, away: Plane }
const inDays = (n: number) => (n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`)

// What is dated with this person in the next 30 days: a birthday, a to-do, a trip they are on.
export default function ComingUp({ upcoming }: { upcoming: PersonUpcoming[] }) {
  const navigate = useNavigate()
  return (
    <ul className="divide-y divide-border">
      {upcoming.map((e, i) => {
        const Icon = ICON[e.kind]
        const row = (
          <>
            <Icon size={18} strokeWidth={1.9} className="flex-shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block text-[0.9375rem] leading-snug">{e.label}</span>
              <span className="block text-[0.8125rem] font-medium text-accent">{e.kind === 'away' ? `Back ${midSentence(friendlyDate(e.date))}` : inDays(e.in_days)}</span>
            </span>
          </>
        )
        const cls = 'flex w-full items-center gap-3 px-4 py-2.5 text-left'
        return (
          <li key={`${e.kind}-${e.task_id ?? i}`}>
            {e.task_id != null ? (
              <button type="button" onClick={() => navigate(itemPath(e.task_id as number))} className={`pressable ${cls}`}>
                {row}
                <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
              </button>
            ) : (
              <div className={cls}>{row}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
