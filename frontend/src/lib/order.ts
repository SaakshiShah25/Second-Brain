import type { DraggableSyntheticListeners } from '@dnd-kit/core'
import type { SyntheticEvent } from 'react'
import type { Task } from '../api/types'
import { shiftDays } from './dueReminder.ts'
import { byDue } from './items.ts'

/** The headings a space's to-dos stand under. */
export const DUE_GROUPS = ['Overdue', 'Today', 'Next 7 days', 'Later', 'No date'] as const
export function dueGroup(t: Task, today: string): number {
  if (!t.due_date) return 4
  if (t.due_date < today) return 0
  if (t.due_date === today) return 1
  return t.due_date <= shiftDays(today, 7) ? 2 : 3
}

const place = (t: Task) => t.sort_order ?? Number.MAX_SAFE_INTEGER
/** To-dos in a space: by when they are due, and under one heading in the order they were dragged into. */
export const inOrder = (today: string) => (a: Task, b: Task) => dueGroup(a, today) - dueGroup(b, today) || place(a) - place(b) || byDue(a, b) || a.id - b.id
/** Entries of a list: as dragged, else as added. */
export const inListOrder = (a: Task, b: Task) => place(a) - place(b) || a.id - b.id

export function moveIn(ids: number[], from: number, to: number): number[] {
  const a = ids.indexOf(from)
  const b = ids.indexOf(to)
  if (a < 0 || b < 0 || a === b) return ids
  const next = ids.filter((id) => id !== from)
  next.splice(b, 0, from)
  return next
}

/** Drag handlers for something that holds boxes to type in, or opens sheets: a press in those is not a press on the thing itself.
 *  (A sheet is drawn elsewhere on the page, but React still passes its presses up to here.) */
export function dragOn(listeners: DraggableSyntheticListeners): DraggableSyntheticListeners {
  return Object.fromEntries(
    Object.entries(listeners ?? {}).map(([name, run]) => [
      name,
      (e: SyntheticEvent) => {
        const at = e.target as Element
        if (e.currentTarget.contains(at) && !at.closest('input, textarea, select, form')) run(e)
      },
    ]),
  )
}

/** A small buzz as something is picked up, on phones that have it. */
export const buzz = () => void navigator.vibrate?.(12)
