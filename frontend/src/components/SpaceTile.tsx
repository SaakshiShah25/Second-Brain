import type { ReactNode } from 'react'
import { Lock, Plus } from 'lucide-react'
import type { Initiative, Interaction, Task } from '../api/types'
import { getInitiativeStyle } from '../lib/initiativeStyle'
import { isOverdue, todayIso } from '../lib/items'
import { hue } from '../lib/kinds'
import { SpaceIcon } from './IconTile'

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** What a space says about its to-dos (list entries are things to collect, not to-dos, so they're left out). */
export function spaceStats(items: Task[], now: Date = new Date()) {
  const today = todayIso()
  const open = items.filter((t) => t.status === 'open' && !t.list_id)
  return {
    pending: open.length,
    overdue: open.filter((t) => isOverdue(t, now)).length,
    dueToday: open.filter((t) => t.due_date === today && !isOverdue(t, now)).length,
  }
}

/** "10 to-dos · 4 lists · 3 notes": what a space holds, each number with its name. */
export function spaceCounts(notes: number, todos: number, lists: number): string {
  return [todos && many(todos, 'to-do'), lists && many(lists, 'list'), notes && many(notes, 'note')].filter(Boolean).join(' · ') || 'Nothing here yet'
}

/** The tile every space is shown as: yours, one shared with you, one only on this phone. In the space's own colour, like the tiles on You. */
export function TileFrame({ icon, color, name, mark, corner, main, sub, label, onOpen }: { icon: ReactNode; color: string; name: string; mark?: ReactNode; corner?: ReactNode; main: string; sub?: string; label?: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className="pressable flex h-full min-h-[9.25rem] w-full flex-col rounded-2xl p-3.5 text-left"
      style={{ background: `color-mix(in srgb, ${color} 14%, var(--sb-bg-card))` }}
    >
      <span className="flex w-full items-start justify-between gap-2">
        {icon}
        {corner}
      </span>
      <span className="mt-3 line-clamp-2 text-[1rem] leading-tight font-semibold tracking-[-0.01em]">
        {name}
        {mark}
      </span>
      <span className="mt-auto pt-2.5">
        <span className="block truncate text-[0.875rem] font-medium">{main}</span>
        {sub && <span className="block truncate text-[0.8125rem] text-text-muted">{sub}</span>}
      </span>
    </button>
  )
}

/** The last tile of a group: makes a new one. */
export function NewTile({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="pressable flex h-full min-h-[9.25rem] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border-strong p-3.5 text-center text-text-muted">
      <Plus size={22} strokeWidth={2} />
      <span className="text-[0.9375rem] font-medium">{label}</span>
    </button>
  )
}
export const TILES = 'grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:auto-rows-fr lg:gap-3 xl:grid-cols-4'

/** One of your spaces: what it holds in words, and what is late or due today in the corner. */
export default function SpaceTile({ initiative, notes, items, lists = 0, onOpen }: { initiative: Initiative | null; notes: Interaction[]; items: Task[]; lists?: number; onOpen: () => void }) {
  const name = initiative?.name ?? 'Others'
  const { pending, overdue, dueToday } = spaceStats(items)
  // The first of these it has is the main line; the rest go under it.
  const [main = 'Nothing here yet', ...rest] = [pending && many(pending, 'to-do'), lists && many(lists, 'list'), notes.length && many(notes.length, 'note')].filter(Boolean) as string[]
  const tone = overdue ? 'var(--sb-danger)' : 'var(--sb-text)'
  return (
    <TileFrame
      icon={<SpaceIcon space={initiative} />}
      color={getInitiativeStyle(initiative)?.color ?? hue('grey')}
      name={name}
      mark={initiative?.privacy === 'private' && <Lock size={13} strokeWidth={2.4} aria-label="Private" className="ml-1.5 inline-block align-[-0.05em] text-text-muted" />}
      corner={
        (overdue > 0 || dueToday > 0) && (
          <span className="rounded-full bg-bg-card px-2 py-1 text-[0.75rem] leading-none font-semibold whitespace-nowrap" style={{ color: tone }}>
            {overdue ? `${overdue} overdue` : `${dueToday} today`}
          </span>
        )
      }
      main={main}
      sub={rest.join(' · ')}
      label={`${name}: ${spaceCounts(notes.length, pending, lists)}${overdue ? `, ${overdue} overdue` : dueToday ? `, ${dueToday} due today` : ''}`}
      onOpen={onOpen}
    />
  )
}
