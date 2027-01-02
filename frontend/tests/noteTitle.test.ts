import assert from 'node:assert/strict'
import test from 'node:test'
import { textToCopy } from '../src/lib/copyText.ts'
import { noteHead, noteTitle } from '../src/lib/noteText.ts'
import type { Task } from '../src/api/types.ts'
import { daySentence, myDay } from '../src/lib/myToday.ts'

test('a note always has a title', () => {
  const ibm = 'I just remembered that for IBM, I actually need to complete the quantum computing course by Friday'
  assert.equal(noteTitle({ raw_text: '# Trip\n\nBook it', summary: '- Booking' }), 'Trip')
  assert.equal(noteTitle({ raw_text: ibm, summary: '- Course needed for IBM' }), 'Course needed for IBM')
  assert.equal(noteTitle({ raw_text: ibm, summary: '' }, [{ description: 'Complete the quantum computing course' }]), 'Complete the quantum computing course')
  assert.equal(noteTitle({ raw_text: ibm, summary: '', decisions: ['Do it online'] }), 'Do it online')
  const cut = noteTitle({ raw_text: ibm, summary: ibm.slice(0, 120) })
  assert.ok(cut.endsWith('…') && cut.length <= 71 && ibm.startsWith(cut.slice(0, -1)), cut)
  assert.equal(noteTitle({ raw_text: 'Call Ravi. He is back.', summary: '' }), 'Call Ravi')
  assert.deepEqual([noteTitle({ raw_text: '', summary: '' }), noteTitle({ raw_text: '#  \n', summary: '' })].map((t) => t.length > 0), [true, true])
  assert.deepEqual(noteHead({ raw_text: 'Call Ravi.', summary: '' }), { title: 'Call Ravi', preview: '' })
})

type N = { nodeType: number; nodeName: string; textContent: string; childNodes: N[] }
const el = (nodeName: string, ...kids: (N | string)[]): N => {
  const childNodes = kids.map((k) => (typeof k === 'string' ? { nodeType: 3, nodeName: '#text', textContent: k, childNodes: [] } : k))
  return { nodeType: 1, nodeName, childNodes, textContent: childNodes.map((k) => k.textContent).join('') }
}
test('a copied answer keeps its paragraphs, lists and tables', () => {
  const reply = el('DIV',
    el('P', 'Two things are ', el('STRONG', 'due'), ':'), '\n',
    el('UL', '\n', el('LI', 'Pay rent'), '\n', el('LI', '\n', el('P', 'Call Ravi'), '\n', el('UL', el('LI', 'about the car')))), '\n',
    el('OL', el('LI', 'First'), el('LI', 'Second')),
    el('TABLE', el('THEAD', el('TR', el('TH', 'Name'), el('TH', 'Day'))), el('TBODY', el('TR', el('TD', 'Ravi'), el('TD', 'Monday')))))
  assert.equal(textToCopy(reply), 'Two things are due:\n\n- Pay rent\n- Call Ravi\n  - about the car\n\n1. First\n2. Second\n\nName | Day\nRavi | Monday')
})

test('what is ticked on My today stays there, done, and is not counted', () => {
  const now = new Date(2027, 0, 4, 10)
  const t = (id: number, more: Partial<Task>) => ({ id, description: `to-do ${id}`, status: 'open', priority: 'normal', due_date: null, list_id: null, created_at: '', ...more }) as Task
  const late = t(1, { due_date: '2027-01-02' })
  const daily = t(2, { due_date: '2027-01-04', repeat: 'daily' })
  const other = t(3, { due_date: '2027-01-04' })
  // As the server has them after the ticks: the late one is done, the daily one has moved to tomorrow.
  const d = myDay([{ ...late, status: 'done' }, { ...daily, due_date: '2027-01-05' }, other], [], [], now, new Map([[1, late], [2, daily]]))
  assert.deepEqual([d.late, d.loose].map((x) => x.map((y) => [y.task!.id, y.task!.status])), [[[1, 'done']], [[2, 'done'], [3, 'open']]])
  assert.deepEqual([d.count, d.done, d.all, d.tomorrow.map((x) => x.task!.status).join()], [1, 1, 2, 'open'])
  assert.equal(daySentence(d), '1 to-do today.')
})
