import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spaceIn, spacePath } from '../src/lib/initiativeFilter.ts'

test('a space, its part and one thing in it have an address', () => {
  assert.equal(spacePath(null), '/notes')
  assert.equal(spacePath(5), '/notes?space=5')
  assert.equal(spacePath(5, 'lists', 12), '/notes?space=5&part=lists&at=12')
  assert.equal(spacePath(5, null, 12), '/notes?space=5')
  for (const space of [null, -1, 7]) {
    const [path, search = ''] = spacePath(space, 'notes').split(/(?=\?)/)
    assert.equal(spaceIn(path, search), space)
  }
  assert.equal(spaceIn('/people', '?space=5'), null)
  assert.equal(spaceIn('/notes', '?space=abc'), null)
})
