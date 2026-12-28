// What a person reads when something fails is a sentence, never a program's own words (src/lib/plainWords.ts).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { DROPPED, PlainError, plainDetail, saySignInError, sayError } from '../src/lib/plainWords.ts'

const typeError = (words: string) => new TypeError(words)

test('a dropped connection is said as one, in every browser’s wording', () => {
  for (const words of ['network error', 'Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) assert.equal(sayError(typeError(words)), DROPPED)
})

test('a program’s own message is never shown', () => {
  assert.equal(sayError(typeError("Cannot read properties of undefined (reading 'map')"), 'Couldn’t save that.'), 'Couldn’t save that.')
  assert.equal(sayError('whatever'), "That didn't work. Please try again.")
  assert.equal(sayError(new PlainError('Turn reminders on first.')), 'Turn reminders on first.')
})

test('the server’s sentences are kept, its developer notes are not', () => {
  assert.equal(plainDetail(400, 'Write the person’s name.'), 'Write the person’s name.')
  for (const said of ['Internal Server Error', undefined, [{ msg: 'field required' }], "status must be 'open' or 'done'", 'run scripts/migration_52_people.sql', 'due_date must be YYYY-MM-DD', "KeyError: 'x'"]) {
    const shown = plainDetail(500, said)
    if (said !== 'Internal Server Error') assert.equal(shown, 'Something went wrong on our side. Please try again in a minute.')
  }
  assert.equal(plainDetail(403, 'invite_only'), 'invite_only') // a signal for the app, not words for a person
})

test('signing in has its own plain answers', () => {
  assert.match(saySignInError(new Error('Invalid login credentials')), /don't match/)
  assert.equal(saySignInError(typeError('Failed to fetch')), DROPPED)
  assert.match(saySignInError(new Error('Password should be at least 8 characters.')), /stronger password/)
  assert.match(saySignInError(new Error('{}')), /try again/)
})

test('no screen shows an error’s raw message', () => {
  const root = decodeURIComponent(new URL('../src', import.meta.url).pathname)
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/lib\/(errorReporting|errorDialog|plainWords)\.ts$/.test(f))
  for (const f of files) {
    const code = readFileSync(join(root, f), 'utf8')
    assert.doesNotMatch(code, /String\((?:e|err|error)\)|instanceof (?:Api)?Error[^\n?]*\? \w+(?:\.error)?\.message/, f)
  }
})
