import { FileText, ListChecks, Lock, NotebookText } from 'lucide-react'
import type { Initiative, Interaction, Task } from '../api/types'
import { getInitiativeStyle, initiativeBadgeStyle } from '../lib/initiativeStyle'
import { isOverdue, todayIso } from '../lib/items'
import { tint } from '../lib/taskOptions'

type Ini = Initiative | null

/** What a space's tile says about its to-dos (list entries are things to collect, not to-dos, so they're left out). */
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

/** One space as a square tile: its name, and at a glance how many to-dos are pending, overdue, due today or urgent. */
export default function SpaceTile({ initiative, notes, items, lists = 0, onOpen }: { initiative: Ini; notes: Interaction[]; items: Task[]; lists?: number; onOpen: () => void }) {
  const style = getInitiativeStyle(initiative)
  const name = initiative?.name ?? 'Others'
  const s = spaceStats(items)
  const flags = [
    s.overdue > 0 && { label: 'Overdue', n: s.overdue, color: 'var(--sb-prio-high)' },
    s.urgent > 0 && { label: 'Urgent', n: s.urgent, color: 'var(--sb-prio-normal)' },
    s.dueToday > 0 && { label: 'Due today', n: s.dueToday, color: style?.color ?? 'var(--sb-accent)' },
  ].filter(Boolean) as { label: string; n: number; color: string }[]

  const tag = (f: (typeof flags)[number]) => (
    <span
      key={f.label}
      className="inline-flex items-center whitespace-nowrap rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold lg:px-2 lg:text-[0.75rem]"
      style={{ background: tint(f.color, 16), color: f.color }}
    >
      {f.n} {f.label.toLowerCase()}
    </span>
  )

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${name}: ${s.pending} pending, ${s.overdue} overdue, ${s.urgent} urgent, ${s.dueToday} due today${notes.length ? `, ${notes.length} notes` : ''}${lists ? `, ${lists} lists` : ''}`}
      className="pressable relative flex h-full min-h-[10.5rem] w-full flex-col overflow-hidden rounded-3xl border border-border bg-bg-card p-3.5 text-left shadow-card"
      style={style ? { backgroundImage: `linear-gradient(160deg, ${tint(style.color, 14)}, transparent 62%)` } : undefined}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span
          className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${style ? '' : 'bg-bg-elevated text-text-muted'}`}
          style={style ? initiativeBadgeStyle(style.color) : undefined}
        >
          {style ? <style.Icon size={18} strokeWidth={2.1} /> : <FileText size={18} strokeWidth={2.1} />}
        </span>
        {/* A laptop's tile is wide: the tags sit in its top corner, level with the icon, leaving the name and the count
            room to breathe. */}
        {flags.length > 0 && <span className="hidden min-w-0 flex-wrap justify-end gap-1.5 lg:flex">{flags.slice(0, 2).map(tag)}</span>}
      </span>
      <span className="mt-2.5 line-clamp-2 text-[1.0625rem] font-semibold leading-tight tracking-tight">
        {name}
        {initiative?.privacy === 'private' && <Lock size={14} strokeWidth={2.4} aria-label="Private" className="ml-1.5 inline-block align-[-0.05em] text-text-muted" />}
      </span>

      <span className="mt-auto flex flex-col gap-1.5 pt-3">
        {/* A phone's tile is too narrow for the corner: here, above the count. */}
        {flags.length > 0 && <span className="flex flex-wrap gap-1 lg:hidden">{flags.slice(0, 2).map(tag)}</span>}
        <span className="flex items-end justify-between gap-2">
          <span className="leading-none">
            <span className="text-[1.75rem] font-bold tracking-tight">{s.pending}</span>
            <span className="ml-1 text-[0.8125rem] text-text-muted">pending</span>
          </span>
          {/* What else is inside, so a space that only holds lists (or notes) never looks empty. */}
          {(notes.length > 0 || lists > 0) && (
            <span className="flex items-center gap-2.5 pb-0.5 text-[0.75rem] text-text-faint">
              {notes.length > 0 && (
                <span className="flex items-center gap-1" title={`${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`}>
                  <NotebookText size={13} strokeWidth={2} />
                  {notes.length}
                </span>
              )}
              {lists > 0 && (
                <span className="flex items-center gap-1" title={`${lists} ${lists === 1 ? 'list' : 'lists'}`}>
                  <ListChecks size={13} strokeWidth={2} />
                  {lists}
                </span>
              )}
            </span>
          )}
        </span>
      </span>
    </button>
  )
}
