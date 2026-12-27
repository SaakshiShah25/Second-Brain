import { CalendarClock, CalendarHeart, ListTodo, Plane, Sparkles, type LucideProps } from 'lucide-react'
import type { ComponentType } from 'react'
import { useNavigate } from 'react-router-dom'
import { useBrief } from '../../api/people'
import type { PersonRow, PersonUpcoming } from '../../api/types'
import { friendlyDate } from '../../lib/dates'
import { itemPath } from '../../lib/items'
import Button from '../Button'

// "Before you meet": what is coming up with them in the next 30 days (always shown, nothing to wait for), and a short
// written summary when asked for it - one AI answer, written from what is saved about them.

const ICON: Record<PersonUpcoming['kind'], ComponentType<LucideProps>> = { date: CalendarHeart, todo: ListTodo, away: Plane }

export const inDays = (n: number) => (n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`)

export default function BeforeYouMeet({ person, upcoming }: { person: PersonRow; upcoming: PersonUpcoming[] }) {
  const brief = useBrief()
  const navigate = useNavigate()
  const result = brief.data
  const error = brief.error ? (brief.error instanceof Error ? brief.error.message : "Couldn't write the summary - please try again.") : ''
  const first = person.name.split(' ')[0]

  return (
    <section className="rounded-2xl border border-border bg-bg-card p-3.5">
      <div className="flex items-center gap-2">
        <h2 className="flex min-w-0 flex-1 items-center gap-1.5 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-text-muted">
          <CalendarClock size={15} strokeWidth={2} className="flex-shrink-0" />
          Before you meet
        </h2>
        <Button size="sm" disabled={brief.isPending} onClick={() => brief.mutate(person.id)}>
          <Sparkles size={14} strokeWidth={2.2} />
          {brief.isPending ? 'Writing…' : result ? 'Refresh' : 'Summarise'}
        </Button>
      </div>

      {upcoming.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5" aria-label="Coming up">
          {upcoming.map((e, i) => {
            const Icon = ICON[e.kind]
            const row = (
              <>
                <Icon size={17} strokeWidth={2} className="flex-shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate text-left text-[0.9375rem] font-medium">{e.label}</span>
                <span className="flex-shrink-0 text-[0.8125rem] font-semibold text-accent">{e.kind === 'away' ? `Back ${friendlyDate(e.date).toLowerCase()}` : inDays(e.in_days)}</span>
              </>
            )
            const cls = 'flex w-full items-center gap-2.5 rounded-xl bg-accent-soft px-3 py-2.5'
            return (
              <li key={`${e.kind}-${e.task_id ?? i}`}>
                {e.task_id != null ? (
                  <button type="button" onClick={() => navigate(itemPath(e.task_id as number))} className={`pressable ${cls}`}>
                    {row}
                  </button>
                ) : (
                  <div className={cls}>{row}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {result && (
        <div className="mt-3">
          <p className="text-[0.9375rem] leading-relaxed">{result.summary}</p>
          {result.points.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[0.9375rem] leading-snug marker:text-text-faint">
              {result.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!result && !error && (
        <p className="mt-2.5 text-[0.8125rem] leading-snug text-text-muted">
          {upcoming.length === 0 ? `Nothing dated is coming up with ${first}. ` : ''}Tap Summarise for a short recap of {first}, written from what you've saved.
        </p>
      )}
      {error && <p className="mt-2.5 text-[0.8125rem] text-danger">{error}</p>}
    </section>
  )
}
