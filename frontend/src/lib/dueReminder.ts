import type { Task } from '../api/types'
import { isoLocal, shortDate, timeLabel } from './dates.ts'

// One simple model for "when is it due" and "when should I be reminded" (the Google Calendar way):
//   Due       a date, and optionally a time (no time = all day)
//   Reminder  ONE of: none | a set time before it's due | a date and time of your own
// A to-do with a due TIME is always reminded at that time on its own; the reminder you choose is an extra, earlier one.

export const DEFAULT_ALL_DAY_HOUR = '09:00' // "before" an all-day date is counted from 9 AM that day

/** Minutes before a timed due time that can be picked. */
export const EARLY_TIMED = [5, 10, 15, 30, 60, 120, 1440, 2880]
/** For an all-day date (counted from 9 AM on the day). */
export const EARLY_ALL_DAY = [1440, 2880, 10080]

export function minutesLabel(minutes: number): string {
  if (minutes % 10080 === 0) return minutes === 10080 ? '1 week' : `${minutes / 10080} weeks`
  if (minutes % 1440 === 0) return minutes === 1440 ? '1 day' : `${minutes / 1440} days`
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : `${minutes / 60} hours`
  return `${minutes} minutes`
}

function at(date: string, hhmm: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [h, min] = hhmm.split(':').map(Number)
  return new Date(y, m - 1, d, h, min || 0)
}

/** The moment the reminder will arrive, or null when nothing is set. */
export function reminderMoment(task: Reminding): Date | null {
  if (task.remind_before != null && task.due_date) {
    const due = at(task.due_date, (task.due_time ?? DEFAULT_ALL_DAY_HOUR).slice(0, 5))
    return new Date(due.getTime() - task.remind_before * 60_000)
  }
  if (task.remind_on) return at(task.remind_on, (task.remind_time ?? DEFAULT_ALL_DAY_HOUR).slice(0, 5))
  if (task.due_date && task.due_time) return at(task.due_date, task.due_time.slice(0, 5))
  return null
}

type Reminding = Pick<Task, 'due_date' | 'due_time' | 'remind_on' | 'remind_time' | 'remind_before' | 'repeat'>

/** Whether a push is still to come for this item - one you set, or one it gets on its own (a due time, a yearly date,
 *  an "every N hours" repeat). Mirrors push_notify.py, and is what lights the bell. */
export function reminderComing(task: Reminding, now = Date.now()): boolean {
  const set = !!task.remind_on || task.remind_before != null
  if (task.due_date && /^hours:\d+$/.test(task.repeat ?? '') && !task.remind_on) return true // keeps nudging until done
  // A yearly date with no time reminds the evening before, at 8 PM.
  if (!set && task.repeat === 'yearly' && task.due_date && !task.due_time) return at(shiftDays(task.due_date, -1), '20:00').getTime() > now
  const moment = reminderMoment(task)
  return !!moment && moment.getTime() > now
}

/** What the bell on a row says when pointed at: when the reminder will arrive - the one place a row gives that date. */
export function bellLabel(task: Task): string {
  if (!reminderComing(task)) return 'Set a reminder'
  const hours = /^hours:(\d+)$/.exec(task.repeat ?? '')
  if (hours && !task.remind_on) return `Reminds you every ${hours[1]} hours`
  if (!task.remind_on && task.remind_before == null && task.repeat === 'yearly' && !task.due_time) return 'Reminds you the evening before'
  const moment = reminderMoment(task)
  return moment ? `Reminds you ${momentLabel(moment)}` : 'Reminder set'
}

/** The reminder in a few words, to stand beside the due date. null: none is coming. '': it rings at the due time (or keeps nudging), so there
 *  is nothing to add. "4:30 PM" on the due day itself, else "Mon 4 Jan, 9:00 AM". */
export function reminderShort(task: Reminding, now = Date.now()): string | null {
  if (!reminderComing(task, now)) return null
  if (!task.remind_on && /^hours:\d+$/.test(task.repeat ?? '')) return ''
  const moment = reminderMoment(task)
  if (!moment) return 'the evening before' // a yearly date with no time
  const time = timeLabel(`${moment.getHours()}:${moment.getMinutes()}`)
  if (isoLocal(moment) !== task.due_date) return momentLabel(moment)
  return task.due_time && at(task.due_date, task.due_time.slice(0, 5)).getTime() === moment.getTime() ? '' : time
}

/** "Fri 14 Nov, 3:30 PM" - the day and time of a moment. */
export function momentLabel(d: Date): string {
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  return `${day}, ${timeLabel(`${d.getHours()}:${d.getMinutes()}`)}`
}

/** One line for the task's sheet and row: "Due Fri 14 Nov, 4:00 PM · reminder 30 minutes before". */
export function dueAndReminderSummary(task: Task): string {
  const parts: string[] = []
  if (task.due_date) parts.push(`Due ${shortDate(task.due_date)}${task.due_time ? `, ${timeLabel(task.due_time.slice(0, 5))}` : ''}`)
  if (task.remind_before != null && task.due_date) parts.push(`reminder ${minutesLabel(task.remind_before)} before`)
  else if (task.remind_on) parts.push(`reminder ${shortDate(task.remind_on)}, ${timeLabel((task.remind_time ?? DEFAULT_ALL_DAY_HOUR).slice(0, 5))}`)
  else if (task.due_date && task.due_time) parts.push('reminder at the due time')
  return parts.join(' · ')
}

export const todayIso = () => isoLocal(new Date())
export function shiftDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return isoLocal(new Date(y, m - 1, d + days))
}

export interface DueChange {
  due_date: string | null
  due_time: string | null
  remind_before?: null
  remind_on?: null
  remind_time?: null
}

/** Moving when a to-do is due can leave its reminder after the new moment, or with nothing to count from: it is then cleared, and `note` says so. */
export function dueChange(task: Task, next: { due_date: string | null; due_time: string | null }): { fields: DueChange; note: string } {
  const before = task.remind_before != null && !!task.due_date
  if (!next.due_date) {
    // "Before the due time" has nothing to count from without a date; a reminder on its own day and time still stands.
    return before ? { fields: { ...next, remind_before: null }, note: 'The "before it is due" reminder was removed with the due date.' } : { fields: next, note: '' }
  }
  if (task.remind_on && !before) {
    const moment = reminderMoment({ ...task, remind_before: null })
    if (moment && moment.getTime() >= at(next.due_date, next.due_time ?? '23:59').getTime())
      return { fields: { ...next, remind_before: null, remind_on: null, remind_time: null }, note: 'The reminder was removed because it would now come after the due date.' }
  }
  return { fields: next, note: '' }
}
