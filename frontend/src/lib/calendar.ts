import type { Task } from '../api/types'
import { isoLocal } from './dates.ts'

export interface CalendarEvent {
  id: number
  title: string
  start: string // 2027-01-04T11:00, or 2027-01-04 when it lasts all day
  end: string // the last day itself, for one that lasts all day
  all_day: boolean
  place: string | null
  with: string[]
}

export interface DayThing {
  key: string
  kind: 'event' | 'todo' | 'birthday' | 'reminder'
  title: string
  time: string | null // HH:MM; null = no particular time
  end: string | null
  task?: Task
  event?: CalendarEvent
  later?: boolean // a repeat still to come: shown, but there is nothing to tick yet
}

const date = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const daysBetween = (a: string, b: string) => Math.round((date(b).getTime() - date(a).getTime()) / 86_400_000)

/** Whether a to-do falls on a day: its date, or a later turn of one that repeats. */
export function fallsOn(task: Task, iso: string): boolean {
  const due = task.due_date?.slice(0, 10)
  if (!due) return false
  if (due === iso) return true
  if (!task.repeat || task.status !== 'open' || iso < due) return false
  const day = date(iso)
  const first = date(due)
  const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate()
  const sameDay = day.getDate() === Math.min(first.getDate(), last) // the 31st is the 30th in April
  if (task.repeat === 'weekdays') return day.getDay() > 0 && day.getDay() < 6
  if (task.repeat === 'weekly') return daysBetween(due, iso) % 7 === 0
  if (task.repeat === 'monthly') return sameDay
  if (task.repeat === 'yearly') return sameDay && day.getMonth() === first.getMonth()
  return true // every day, or every few hours
}

const onDay = (e: CalendarEvent, iso: string) => e.start.slice(0, 10) <= iso && (e.end.slice(0, 10) > iso || (e.end.slice(0, 10) === iso && (e.all_day || e.end.slice(11, 16) !== '00:00' || e.start.slice(0, 10) === iso)))

/** Everything on one day, in the order it happens: first what has no time, then by the clock. */
export function thingsOn(iso: string, tasks: Task[], events: CalendarEvent[]): DayThing[] {
  const out: DayThing[] = []
  for (const e of events) {
    if (!onDay(e, iso)) continue
    out.push({
      key: `e${e.id}`, kind: 'event', title: e.title, event: e,
      time: e.all_day ? null : e.start.slice(0, 10) === iso ? e.start.slice(11, 16) : '00:00',
      end: e.all_day || e.end.slice(0, 10) !== iso ? null : e.end.slice(11, 16),
    })
  }
  for (const t of tasks) {
    if (fallsOn(t, iso)) out.push({ key: `t${t.id}`, kind: t.repeat === 'yearly' ? 'birthday' : 'todo', title: t.description, task: t, time: t.due_time?.slice(0, 5) ?? null, end: null, later: t.due_date !== iso })
    else if (t.status === 'open' && t.remind_on === iso) out.push({ key: `r${t.id}`, kind: 'reminder', title: t.description, task: t, time: (t.remind_time ?? '09:00').slice(0, 5), end: null })
  }
  return out.sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || a.key.localeCompare(b.key))
}

/** The weeks of a month, Monday first, with the days of the months beside it that fill them. */
export function monthDays(year: number, month: number): string[] {
  const first = new Date(year, month, 1)
  const lead = (first.getDay() + 6) % 7
  const count = Math.ceil((lead + new Date(year, month + 1, 0).getDate()) / 7) * 7
  return Array.from({ length: count }, (_, i) => isoLocal(new Date(year, month, 1 - lead + i)))
}
