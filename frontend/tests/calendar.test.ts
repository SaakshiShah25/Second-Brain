import assert from 'node:assert/strict'
import test from 'node:test'
import type { Task } from '../src/api/types.ts'
import { fallsOn, monthDays, thingsOn, type CalendarEvent } from '../src/lib/calendar.ts'
import { dueChange } from '../src/lib/dueReminder.ts'

const task = (x: Partial<Task>) => ({ id: 1, description: 'x', status: 'open', due_date: null, due_time: null, repeat: null, ...x }) as Task
const event = (x: Partial<CalendarEvent>): CalendarEvent => ({ id: 9, title: 'e', start: '2027-01-04T11:00', end: '2027-01-04T11:45', all_day: false, place: null, with: [], ...x })

test('a month is whole weeks from Monday', () => {
  const days = monthDays(2027, 1) // February 2027 begins on a Monday and has 28 days
  assert.equal(days.length, 28)
  assert.equal(days[0], '2027-02-01')
  const jan = monthDays(2027, 0)
  assert.equal(jan[0], '2026-12-28')
  assert.equal(jan.length % 7, 0)
  assert.equal(jan.at(-1), '2027-01-31')
})

test('repeats fall on their later days, never before the first', () => {
  const weekly = task({ due_date: '2027-01-04', repeat: 'weekly' })
  assert.ok(fallsOn(weekly, '2027-01-18') && !fallsOn(weekly, '2027-01-19') && !fallsOn(weekly, '2026-12-28'))
  const end = task({ due_date: '2027-01-31', repeat: 'monthly' })
  assert.ok(fallsOn(end, '2027-02-28') && fallsOn(end, '2027-03-31') && !fallsOn(end, '2027-03-30'))
  const work = task({ due_date: '2027-01-04', repeat: 'weekdays' })
  assert.ok(fallsOn(work, '2027-01-08') && !fallsOn(work, '2027-01-09'))
  assert.ok(fallsOn(task({ due_date: '2027-01-06', repeat: 'yearly' }), '2028-01-06'))
  assert.ok(!fallsOn(task({ due_date: '2027-01-04', repeat: 'daily', status: 'done' }), '2027-01-05'))
})

test('a day is read in order, with events over several days on each of them', () => {
  const trip = event({ id: 2, title: 'Goa', start: '2027-01-03', end: '2027-01-05', all_day: true })
  const got = thingsOn('2027-01-04', [task({ id: 5, description: 'Call', due_date: '2027-01-04', due_time: '09:30:00' }), task({ id: 6, description: 'Bell', remind_on: '2027-01-04', remind_time: '18:00' })], [event({}), trip])
  assert.deepEqual(got.map((t) => t.title), ['Goa', 'Call', 'e', 'Bell'])
  assert.equal(thingsOn('2027-01-06', [], [trip]).length, 0)
  // one that ends at midnight is not on the next day
  assert.equal(thingsOn('2027-01-05', [], [event({ start: '2027-01-04T22:00', end: '2027-01-05T00:00' })]).length, 0)
})

test('moving the due date clears a reminder that would come after it', () => {
  const t = task({ due_date: '2027-01-10', remind_on: '2027-01-08', remind_time: '09:00', remind_before: null })
  assert.equal(dueChange(t, { due_date: '2027-01-09', due_time: null }).note, '')
  assert.equal(dueChange(t, { due_date: '2027-01-07', due_time: null }).fields.remind_on, null)
  assert.equal(dueChange(task({ due_date: '2027-01-10', remind_before: 60 }), { due_date: null, due_time: null }).fields.remind_before, null)
})
