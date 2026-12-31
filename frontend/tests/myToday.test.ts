import assert from 'node:assert/strict'
import test from 'node:test'
import type { Task } from '../src/api/types.ts'
import type { CalendarEvent } from '../src/lib/calendar.ts'
import { groupChats } from '../src/lib/chatGroups.ts'
import { newConversation } from '../src/lib/conversations.ts'
import { daySentence, myDay, until } from '../src/lib/myToday.ts'
import { dueGroup, inOrder, moveIn } from '../src/lib/order.ts'

const now = new Date(2027, 0, 4, 10, 0)
let id = 0
const task = (x: Partial<Task>) => ({ id: ++id, description: 'x', status: 'open', due_date: null, due_time: null, repeat: null, ...x }) as Task
const event = (start: string, end: string): CalendarEvent => ({ id: ++id, title: 'Meet', start, end, all_day: false, place: null, with: [] })

test('my today puts each thing in one place', () => {
  const late = task({ due_date: '2027-01-02', priority: 'high' })
  const timed = task({ due_date: '2027-01-04', due_time: '18:00' })
  const loose = task({ due_date: '2027-01-04' })
  const big = task({ priority: 'high' })
  const given = task({ due_date: '2027-01-03', assignee_name: 'Rohan' })
  const done = task({ due_date: '2027-01-04', status: 'done' })
  const d = myDay([late, timed, loose, big, given, done], [event('2027-01-04T09:00', '2027-01-04T09:30'), event('2027-01-04T11:00', '2027-01-04T12:00')], [], now)
  assert.deepEqual([d.late, d.loose, d.important, d.waiting].map((x) => x.map((y) => y.task!.id)), [[late.id], [loose.id], [big.id], [given.id]])
  assert.deepEqual(d.timed.map((x) => x.time), ['09:00', '11:00', '18:00'])
  assert.equal(d.next!.time, '11:00')
  assert.equal(d.count, 5) // the meeting that is over doesn't need anybody
  assert.deepEqual([d.done, d.all], [1, 3])
  assert.equal(daySentence(d), '2 to-dos and 2 events today, and 1 overdue.')
})
test('a day with nothing in it, and how soon the next thing is', () => {
  assert.equal(daySentence(myDay([], [], [], now)), 'Nothing planned for today.')
  assert.equal(daySentence(myDay([task({ due_date: '2027-01-04', status: 'done' })], [], [], now)), 'Everything for today is done.')
  assert.deepEqual(['10:25', '12:00', '12:30', '10:00'].map((t) => until(t, now)), ['in 25 min', 'in 2 h', 'in 2 h 30 min', 'now'])
})
test('to-dos keep the order they were dragged into, under their own heading', () => {
  const today = '2027-01-04'
  const a = task({ due_date: '2027-01-06', sort_order: 2 })
  const b = task({ due_date: '2027-01-07', sort_order: 1 })
  const c = task({ due_date: '2027-01-04' })
  const fresh = task({ due_date: '2027-01-05' })
  assert.deepEqual([a, b, c, fresh].sort(inOrder(today)).map((t) => t.id), [c.id, b.id, a.id, fresh.id])
  assert.deepEqual(['2027-01-03', '2027-01-04', '2027-01-11', '2027-01-12', null].map((d) => dueGroup(task({ due_date: d }), today)), [0, 1, 2, 3, 4])
  assert.deepEqual(moveIn([1, 2, 3, 4], 1, 3), [2, 3, 1, 4])
  assert.deepEqual(moveIn([1, 2, 3, 4], 4, 2), [1, 4, 2, 3])
  assert.deepEqual(moveIn([1, 2], 1, 9), [1, 2])
})
test('chats are found by when they were', () => {
  const at = (y: number, m: number, d: number) => ({ ...newConversation(), updatedAt: new Date(y, m, d, 9).toISOString() })
  const got = groupChats([at(2026, 5, 1), at(2027, 0, 4), at(2027, 0, 3), at(2026, 11, 30), at(2026, 11, 10), at(2027, 0, 4)], now)
  assert.deepEqual(got.map((g) => [g.title, g.chats.length]), [['Today', 2], ['Yesterday', 1], ['Last 7 days', 1], ['Last 30 days', 1], ['June 2026', 1]])
})
