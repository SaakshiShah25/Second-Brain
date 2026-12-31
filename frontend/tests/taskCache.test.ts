// The Now cards are kept under the same key as the to-do lists (['tasks', 'now']) and have no `tasks` in them. A change that didn't
// look for it first failed for everybody who had opened Home.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('every change to the kept to-do lists checks that it is one', () => {
  const code = readFileSync(new URL('../src/api/tasks.ts', import.meta.url), 'utf8')
  const changes = code.match(/old\.tasks\.(map|filter)/g) ?? []
  assert.equal(changes.length, 5)
  assert.equal((code.match(/old\?\.tasks \? \{ \.\.\.old, tasks: old\.tasks\.(map|filter)/g) ?? []).length, changes.length)
})
