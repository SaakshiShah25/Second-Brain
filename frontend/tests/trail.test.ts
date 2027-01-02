import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { arrive, before, clearTrail, keep, keptAt, landingNow, nameBefore, nameHere, noteTop, topNow } from '../src/lib/trail.ts'

beforeEach(() => {
  clearTrail()
  arrive('home', '/', 'POP')
})

test('a new page starts at its top, and Back names the page before it', () => {
  noteTop(900)
  arrive('todos', '/today?open=5', 'PUSH')
  assert.equal(landingNow(), 'top')
  assert.equal(nameBefore(), 'Home')
  arrive('todos2', '/today', 'REPLACE') // ?open is taken out of the address: still the same page
  assert.equal(landingNow(), 'keep')
  assert.equal(before()?.path, '/')
  arrive('home', '/', 'POP')
  assert.equal(landingNow(), 'back')
  assert.equal(topNow(), 900)
  assert.equal(nameBefore(), null)
})

test('the name a page gives itself is used', () => {
  arrive('p', '/people/3', 'PUSH')
  assert.equal(nameBefore(), 'Home')
  nameHere('Priya')
  arrive('n', '/note/9', 'PUSH')
  assert.equal(nameBefore(), 'Priya')
})

test('going back and then somewhere else forgets the way not taken', () => {
  arrive('a', '/notes', 'PUSH')
  arrive('b', '/notes?space=2', 'PUSH')
  arrive('a', '/notes', 'POP')
  arrive('c', '/you', 'PUSH')
  assert.equal(nameBefore(), 'Spaces')
  arrive('b', '/notes?space=2', 'POP') // not known any more: a fresh start, never a wrong name
  assert.equal(nameBefore(), null)
})

test('a new note keeps its place when it gets its own address', () => {
  arrive('n', '/note/new', 'PUSH')
  noteTop(40)
  keep('n', 'query', 'tea')
  arrive('n2', '/note/12', 'REPLACE')
  assert.equal(landingNow(), 'keep')
  assert.equal(topNow(), 40)
  assert.equal(keptAt('n2', 'query'), 'tea')
  arrive('m', '/meetings', 'REPLACE')
  assert.equal(landingNow(), 'top')
  assert.equal(nameBefore(), 'Home')
})

test('another person signing in starts a new trail', () => {
  arrive('x', '/you', 'PUSH', 'someone-else')
  assert.equal(nameBefore(), null)
})
