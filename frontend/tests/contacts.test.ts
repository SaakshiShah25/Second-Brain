import assert from 'node:assert/strict'
import test from 'node:test'
import { byLetter } from '../src/lib/contacts.ts'

test('people are listed A to Z by first letter, whatever the case or accent, the rest last', () => {
  const out = byLetter(['रोहन', 'priya', 'Asha', 'Élodie', 'Anita', 'Priya Shah', '9 to 5 club'].map((name) => ({ name })))
  assert.deepEqual(out.map((g) => [g.letter, g.people.map((p) => p.name)]).slice(0, 3), [['A', ['Anita', 'Asha']], ['E', ['Élodie']], ['P', ['priya', 'Priya Shah']]])
  assert.equal(out.at(-1)!.letter, '#')
  assert.equal(out.at(-1)!.people.length, 2)
})
