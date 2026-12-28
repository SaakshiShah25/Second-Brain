// Spaces that exist only on this phone. Run: cd frontend && node --experimental-strip-types --test tests/*.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { lockBackup, openBackup } from '../src/lib/phoneBackup.ts'
import { asSpaces, notesOf, restore, todosOf, type PhoneItem, type PhoneSpace } from '../src/lib/phoneRules.ts'

const item = (id: string, more: Partial<PhoneItem> = {}): PhoneItem => ({ id, kind: 'todo', text: id, due: null, done: false, added: '2026-12-01', changed: '2026-12-01', ...more })
const space = (id: string, items: PhoneItem[], more: Partial<PhoneSpace> = {}): PhoneSpace => ({ id, name: id, changed: '2026-12-01', items, ...more })

test('open to-dos come by date, those without one after them, done ones last', () => {
  const s = space('Diary', [item('none'), item('done', { done: true, due: '2026-01-01' }), item('late', { due: '2027-02-01' }), item('soon', { due: '2026-12-30' }), item('n', { kind: 'note' })])
  assert.deepEqual(todosOf(s).map((i) => i.id), ['soon', 'late', 'none', 'done'])
  assert.deepEqual(notesOf(s).map((i) => i.id), ['n'])
})

test('putting a backup back removes nothing and keeps the newer of two', () => {
  const here = [space('a', [item('same', { text: 'newer', changed: '2026-12-20' }), item('mine')], { name: 'Old name' }), space('b', [])]
  const kept = [space('a', [item('same', { text: 'older' }), item('gone')], { name: 'New name', changed: '2026-12-10' }), space('c', [item('x')])]
  const now = restore(here, kept)
  assert.deepEqual(now.map((s) => [s.id, s.name, s.items.map((i) => i.text)]), [['a', 'New name', ['newer', 'mine', 'gone']], ['b', 'b', []], ['c', 'c', ['x']]])
  assert.deepEqual(restore(now, kept), now)
})

test('a backup opens with its password only, and shows nothing without it', async () => {
  const spaces = [space('Diary', [item('i', { kind: 'note', text: 'Sagte: „नमस्ते“ 🙂' })])]
  const file = await lockBackup(spaces, 'correct horse')
  assert.ok(!file.includes('Diary') && !file.includes('Sagte'))
  assert.deepEqual(await openBackup(file, 'correct horse'), spaces)
  await assert.rejects(openBackup(file, 'wrong horse'), /Check the password/)
  await assert.rejects(openBackup('{"kind":"other"}', 'x'), /isn’t a MyConfía backup/)
  await assert.rejects(openBackup('hello', 'x'), /isn’t a MyConfía backup/)
})

test('anything that isn’t a list of spaces is refused whole', () => {
  assert.equal(asSpaces([{ id: 'a', name: 'A', changed: 'x', items: [{ id: 1 }] }]), null)
  assert.equal(asSpaces({}), null)
  assert.ok(asSpaces([space('a', [item('i')])]))
})

test('nothing that handles these spaces can make a request', () => {
  const files = ['lib/phoneRules.ts', 'lib/phoneBackup.ts', 'lib/phoneSpaces.ts', 'lib/vault.ts', 'pages/PhoneSpacePage.tsx', 'components/phone/OnThisPhone.tsx', 'components/phone/BackupSheet.tsx']
  for (const f of files) {
    const code = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
    assert.ok(!/\bfetch\(|\/api\/|api\/client|supabase|XMLHttpRequest|sendBeacon|track\(|WebSocket/.test(code), f)
  }
})
