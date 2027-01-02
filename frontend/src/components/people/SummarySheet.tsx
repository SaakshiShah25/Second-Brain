import { useEffect, useRef } from 'react'
import { useBrief } from '../../api/people'
import type { PersonProfile } from '../../api/types'
import { dueLabel, friendlyDate } from '../../lib/dates'
import { byDue } from '../../lib/items'
import { noteHead } from '../../lib/noteText'
import { sayError } from '../../lib/plainWords'
import Button from '../Button'
import Sheet from '../Sheet'
import ComingUp from './ComingUp'

const LABEL = 'mt-5 mb-1.5 px-1 text-[0.875rem] font-semibold text-text-muted'

// A short recap before you meet someone. What is already known (coming up, open to-dos, the last note) is there at once; the few sentences
// on top are written by one AI answer, and take a few seconds. Opening it again while nothing has changed costs nothing (people_brief.py).
export default function SummarySheet({ profile, onClose }: { profile: PersonProfile; onClose: () => void }) {
  const { person, upcoming } = profile
  const brief = useBrief()
  const write = useRef(() => brief.mutate(person.id))
  const begun = useRef(false)
  useEffect(() => {
    if (begun.current) return
    begun.current = true
    write.current()
  }, [])
  const result = brief.data
  const coming = new Set(upcoming.map((u) => u.task_id))
  const todos = profile.tasks.filter((t) => t.status === 'open' && !coming.has(t.id)).sort(byDue).slice(0, 4)
  const last = [...profile.notes].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.id - a.id)[0]
  return (
    <Sheet onClose={onClose} title={`About ${person.name}`}>
      {brief.isPending && (
        <div role="status" aria-label="Writing a short recap" className="flex animate-pulse flex-col gap-2.5 py-2">
          {['w-full', 'w-11/12', 'w-2/3'].map((w) => (
            <span key={w} className={`h-3.5 rounded-full bg-bg-hover ${w}`} />
          ))}
        </div>
      )}
      {brief.error && (
        <div className="py-1">
          <p className="mb-3 text-[0.9375rem] text-text-muted">{sayError(brief.error, "Couldn't write the recap just now. What is saved is below.")}</p>
          <Button size="sm" onClick={() => write.current()}>Try again</Button>
        </div>
      )}
      {result && (
        <div>
          <p className="text-[0.9375rem] leading-relaxed">{result.summary}</p>
          {result.points.length > 0 && (
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[0.9375rem] leading-snug marker:text-text-faint">
              {result.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {upcoming.length > 0 && (
        <>
          <h3 className={LABEL}>Coming up</h3>
          <div className="overflow-hidden rounded-2xl border border-border">
            <ComingUp upcoming={upcoming.slice(0, 3)} />
          </div>
        </>
      )}
      {todos.length > 0 && (
        <>
          <h3 className={LABEL}>Open to-dos</h3>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {todos.map((t) => (
              <li key={t.id} className="px-4 py-2.5">
                <span className="block text-[0.9375rem] leading-snug">{t.description}</span>
                {t.due_date && <span className="block text-[0.8125rem] text-text-muted">{dueLabel(t.due_date, t.due_time)}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {last && (
        <>
          <h3 className={LABEL}>Last note{last.date ? `, ${friendlyDate(last.date).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}` : ''}</h3>
          <p className="line-clamp-4 px-1 pb-2 text-[0.9375rem] leading-relaxed">{noteHead(last).title}</p>
        </>
      )}
    </Sheet>
  )
}
