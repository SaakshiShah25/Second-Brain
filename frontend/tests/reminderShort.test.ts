import assert from 'node:assert/strict'
import test from 'node:test'
import { reminderShort } from '../src/lib/dueReminder.ts'

const now = new Date(2027, 0, 2, 12, 0).getTime()
const task = (x: object) => ({ due_date: null, due_time: null, repeat: null, ...x }) as Parameters<typeof reminderShort>[0]

test('a reminder is said in a few words beside the due date', () => {
  const due = { due_date: '2027-01-05', due_time: '17:00' }
  assert.equal(reminderShort(task({}), now), null) // none
  assert.equal(reminderShort(task({ due_date: '2027-01-05' }), now), null) // a day alone doesn't ring
  assert.equal(reminderShort(task(due), now), '') // rings at the due time: the bell alone says it
  assert.equal(reminderShort(task({ ...due, remind_before: 60 }), now), '4:00 PM')
  assert.match(reminderShort(task({ ...due, remind_before: 1440 }), now)!, /4 Jan.*5:00 PM/)
  assert.match(reminderShort(task({ remind_on: '2027-01-03', remind_time: '09:30' }), now)!, /3 Jan.*9:30 AM/)
  assert.equal(reminderShort(task({ remind_on: '2027-01-01' }), now), null) // gone by
  assert.equal(reminderShort(task({ due_date: '2027-06-21', repeat: 'yearly' }), now), 'the evening before')
  assert.equal(reminderShort(task({ due_date: '2027-01-02', repeat: 'hours:3' }), now), '')
})
