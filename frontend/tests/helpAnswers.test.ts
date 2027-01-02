import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HELP, MOST_QUESTIONS, MOST_WORDS } from '../src/lib/helpAnswers.ts'

test('Help stays short enough to be read', () => {
  const all = HELP.flatMap((s) => s.items)
  assert.ok(all.length <= MOST_QUESTIONS, `${all.length} questions`)
  for (const { q, a } of all) assert.ok(a.split(/\s+/).length <= MOST_WORDS, `“${q}” is answered in ${a.split(/\s+/).length} words`)
})
