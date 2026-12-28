// The rules of working offline, without a browser. Run: cd frontend && node --experimental-strip-types --test tests/*.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { looksLikeQuestion, nextBatch, nextOccurrence, settle, withNotes, withTasks, type Op } from '../src/lib/outboxRules.ts'
import { answerOffline } from '../src/lib/offlineAnswers.ts'

let n = 0
const op = (kind: Op['kind'], fields: Record<string, unknown>, more: Partial<Op> = {}): Op => ({
  id: `op${++n}`, kind, state: 'waiting', at: '2026-12-28T10:00:00Z', written_on: '2026-12-28', label: '', fields, before: {}, ...more,
})
const task = (id: number, description: string, more = {}) => ({ id, interaction_id: null, description, due_date: null, status: 'open', owner: 'me', created_at: '2026-12-01', ...more }) as never
const note = (id: number, raw_text: string, more = {}) => ({ id, raw_text, summary: raw_text, initiative_id: null, date: '2026-12-10', created_at: '2026-12-10', ...more }) as never

test('a repeating to-do moves to the same day as on the server', () => {
  // the same cases as date_utils.next_occurrence
  assert.equal(nextOccurrence('2026-12-28', 'daily', '2026-12-28'), '2026-12-29')
  assert.equal(nextOccurrence('2026-12-20', 'daily', '2026-12-28'), '2026-12-29')
  assert.equal(nextOccurrence('2026-12-25', 'weekdays', '2026-12-25'), '2026-12-28')
  assert.equal(nextOccurrence('2026-12-30', 'weekly', '2026-12-28'), '2027-01-06')
  assert.equal(nextOccurrence('2027-01-31', 'monthly', '2027-01-31'), '2027-02-28')
  assert.equal(nextOccurrence('2026-08-31', 'monthly', '2026-12-28'), '2026-12-31')
  assert.equal(nextOccurrence('2024-02-29', 'yearly', '2026-12-28'), '2027-02-28')
  assert.equal(nextOccurrence(null, 'hours:3', '2026-12-28'), '2026-12-29')
})

test('added, changed and ticked with no internet shows at once', () => {
  const add = op('add_task', { description: 'Buy milk' }, { temp: -5 })
  const ops = [add, op('edit_task', { due_date: '2026-12-30' }, { target_op: add.id }), op('edit_task', { status: 'done' }, { target: 1 })]
  const rows = withTasks([task(1, 'Old'), task(2, 'Other')], ops)
  assert.deepEqual(rows.map((t) => [t.id, t.description, t.due_date, t.status]), [[-5, 'Buy milk', '2026-12-30', 'open'], [1, 'Old', null, 'done'], [2, 'Other', null, 'open']])
})

test('a repeating to-do ticked twice offline moves twice, and not again once the server has moved it', () => {
  const ops = [op('edit_task', { status: 'done' }, { target: 1, before: { due_date: '2026-12-28' } }), op('edit_task', { status: 'done' }, { target: 1, written_on: '2026-12-29', before: { due_date: '2026-12-29' } })]
  const at = (due: string) => withTasks([task(1, 'Vitamins', { repeat: 'daily', due_date: due })], ops)[0].due_date
  assert.equal(at('2026-12-28'), '2026-12-30')
  assert.equal(at('2026-12-30'), '2026-12-30')
})

test('sent and loaded again: never there twice', () => {
  const [sent] = settle([op('add_task', { description: 'Buy milk' }, { id: 'a', temp: -5 })], [{ op: 'a', status: 'done', id: 9 }])
  assert.deepEqual(withTasks([], [sent]).map((t) => t.id), [-5]) // between the answer and the new list it doesn't blink away
  assert.deepEqual(withTasks([task(9, 'Buy milk')], [sent]).map((t) => t.id), [9])
})

test('a change to something added offline finds it by its real id afterwards', () => {
  const ops = settle([op('add_task', {}, { id: 'a', temp: -5 }), op('edit_task', { status: 'done' }, { id: 'b', target_op: 'a' })], [{ op: 'a', status: 'done', id: 9 }])
  assert.equal(ops[1].target, 9)
  assert.equal(withTasks([task(9, 'Buy milk')], ops)[0].status, 'done')
})

test('a clash shows how it is, not how I had it, and stays in the queue', () => {
  const ops = settle([op('edit_task', { due_date: '2027-01-02' }, { id: 'a', target: 1 })], [{ op: 'a', status: 'conflict', now: { due_date: '2027-01-05' } }])
  assert.equal(ops[0].state, 'conflict')
  assert.equal(withTasks([task(1, 'Quote', { due_date: '2027-01-05' })], ops)[0].due_date, '2027-01-05')
  assert.deepEqual(nextBatch(ops), [])
})

test('the order is kept and a message goes alone', () => {
  const ops = [op('add_task', {}), op('edit_task', {}), op('message', {}), op('add_note', {})]
  assert.deepEqual(nextBatch(ops), ops.slice(0, 2))
  assert.deepEqual(nextBatch(ops.slice(2)), [ops[2]])
  assert.deepEqual(settle(ops, []), ops) // no answer: nothing lost
})

test('notes', () => {
  const add = op('add_note', { raw_text: 'Rain', initiative_id: 3 }, { temp: -7 })
  const rows = withNotes([note(1, 'Old')], [add, op('edit_note', { raw_text: 'New' }, { target: 1 })], [{ id: 3, name: 'Work', color: null }])
  assert.deepEqual(rows.map((r) => [r.id, r.raw_text, r.initiative?.name]), [[-7, 'Rain', 'Work'], [1, 'New', undefined]])
})

test('question or note', () => {
  for (const q of ['what is due today', 'Milk?', "when is Mom's birthday", 'who is Priya']) assert.ok(looksLikeQuestion(q), q)
  for (const t of ['have dinner with Priya tomorrow', 'can you remind me to call Mom', 'buy milk', 'Show at 7', 'list of films: Dune']) assert.ok(!looksLikeQuestion(t), t)
})

const phone = {
  tasks: [task(1, 'Send the quote', { due_date: '2026-12-28', initiative_id: 3 }), task(2, 'Renew passport', { due_date: '2026-12-29' }), task(3, 'Water plants', { due_date: '2026-12-20', status: 'done' })],
  notes: [note(1, 'Priya prefers green tea and works at Tata'), note(2, 'The doctor said to rest the knee', { initiative_id: 4 })],
  people: [{ id: 1, name: 'Priya Nair', aliases: [], relation: 'Friend', role: '', company: 'Tata' }],
  profiles: [{ person: { id: 1 }, facts: [{ text: 'Likes green tea' }] }] as never,
  spaces: [],
}
const ask = (q: string, space: number | null = null) => answerOffline(q, phone, '2026-12-28', space)

test('answers with no internet', () => {
  assert.match(ask("what's due today?"), /Send the quote/)
  assert.doesNotMatch(ask("what's due today?"), /passport|plants/)
  assert.match(ask('what do I have tomorrow'), /Renew passport/)
  assert.match(ask('what did the doctor say about my knee?'), /rest the knee/)
  assert.doesNotMatch(ask('what did the doctor say about my knee?'), /Priya/)
  assert.match(ask('who is Priya?'), /Priya Nair.*Friend[\s\S]*Likes green tea/)
  assert.match(ask('where is the submarine?'), /found nothing/)
  assert.match(ask('what about the doctor?', 3), /found nothing/) // asked in another space
  for (const q of ["what's due today?", 'where is the submarine?']) assert.match(ask(q), /no AI was asked/)
})
