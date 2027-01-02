import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allJustDone } from '../src/lib/allJustDone.ts'

const of = (s: string) => s.split(' ').filter(Boolean).map((w) => ({ id: parseInt(w), done: w.endsWith('x') }))
test('confetti only when the last open one of the same things was ticked', () => {
  const say = (a: string, b: string) => allJustDone(of(a), of(b))
  assert.equal(say('1x 2', '1x 2x'), true)
  assert.equal(say('1', '1x'), true)
  assert.equal(say('1 2', '1x 2'), false) // one still open
  assert.equal(say('1x 2', '1x'), false) // the open one was deleted or moved
  assert.equal(say('1x 2x', '1x 2x'), false) // done already
  assert.equal(say('1', '2x'), false) // another search
  assert.equal(say('', ''), false)
  assert.equal(say('1x 2x', '1x 2'), false) // taken back
})
