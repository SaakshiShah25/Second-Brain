import { FileText, Lock } from 'lucide-react'
import type { Initiative, Interaction, Task } from '../api/types'
import { friendlyDate, midSentence } from '../lib/dates'
import { getInitiativeStyle, initiativeBadgeStyle } from '../lib/initiativeStyle'
import { byDue, isOverdue, todayIso } from '../lib/items'
import { noteHead } from '../lib/noteText'

/** What a space says about its to-dos (list entries are things to collect, not to-dos, so they're left out). */
export function spaceStats(items: Task[], now: Date = new Date()) {
  const today = todayIso()
  const open = items.filter((t) => t.status === 'open' && !t.list_id)
  return {
    pending: open.length,
    overdue: open.filter((t) => isOverdue(t, now)).length,
    dueToday: open.filter((t) => t.due_date === today && !isOverdue(t, now)).length,
    urgent: open.filter((t) => t.priority === 'high').length,
  }
}

/** The one line worth knowing: what is next, else the newest note, else that it is empty. */
export function spaceLine(notes: Interaction[], items: Task[], lists: number): string {
  const next = items.filter((t) => t.status === 'open' && !t.list_id).sort(byDue)[0]
  if (next) return next.due_date ? `${next.description} · ${midSentence(friendlyDate(next.due_date))}` : next.description
  const newest = [...notes].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.id - a.id)[0]
  if (newest) return noteHead(newest).title
  return lists ? `${lists} ${lists === 1 ? 'list' : 'lists'}` : 'Nothing here yet'
}

/** One space as a row: its icon and name, the one line worth knowing, and how many to-dos are open. */
export default function SpaceTile({ initiative, notes, items, lists = 0, onOpen }: { initiative: Initiative | null; notes: Interaction[]; items: Task[]; lists?: number; onOpen: () => void }) {
  const style = getInitiativeStyle(initiative)
  const name = initiative?.name ?? 'Others'
  const s = spaceStats(items)
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${name}: ${s.pending} to do${s.overdue ? `, ${s.overdue} overdue` : ''}${notes.length ? `, ${notes.length} notes` : ''}`}
      className="pressable flex min-h-[4.25rem] w-full items-center gap-3.5 bg-bg-card px-4 py-3 text-left lg:hover:bg-bg-elevated"
    >
      <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${style ? '' : 'bg-bg-elevated text-text-muted'}`} style={style ? initiativeBadgeStyle(style.color) : undefined}>
        {style ? <style.Icon size={19} strokeWidth={2} /> : <FileText size={19} strokeWidth={2} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-base font-medium">
          <span className="truncate">{name}</span>
          {initiative?.privacy === 'private' && <Lock size={13} strokeWidth={2.4} aria-label="Private" className="flex-shrink-0 text-text-faint" />}
        </span>
        <span className="mt-0.5 block truncate text-[0.875rem] text-text-muted">{spaceLine(notes, items, lists)}</span>
      </span>
      {s.overdue > 0 ? (
        <span className="flex-shrink-0 text-[0.8125rem] font-medium text-danger">{s.overdue} overdue</span>
      ) : (
        s.pending > 0 && <span className="flex-shrink-0 text-[0.875rem] text-text-faint tabular-nums">{s.pending}</span>
      )}
    </button>
  )
}
