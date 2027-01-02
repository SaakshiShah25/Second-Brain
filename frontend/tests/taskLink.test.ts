import assert from 'node:assert/strict'
import test from 'node:test'
import type { Task } from '../src/api/types.ts'
import { isSavedLink, lift, urlsIn, withLink } from '../src/lib/taskLink.ts'

const FORM = 'https://docs.google.com/forms/d/e/1FAIp/viewform?usp=share_link&token=A9'
const task = (more: Partial<Task>) => ({ id: 1, description: 'Buy milk', status: 'open', ...more }) as Task

test('a link typed with a to-do is taken out of its words, as on the server', () => {
  assert.deepEqual(lift(`Fill the passport form ${FORM}`), { words: 'Fill the passport form', detail: null, url: FORM })
  assert.deepEqual(lift(`Fill the passport form: ${FORM} by Friday`), { words: 'Fill the passport form by Friday', detail: null, url: FORM })
  assert.deepEqual(lift(`Pay the bill at (${FORM}).`), { words: 'Pay the bill.', detail: null, url: FORM })
  assert.deepEqual(lift(FORM), { words: 'Open docs.google.com', detail: null, url: FORM })
  assert.deepEqual(lift('Renew passport', `Take the old one. Form here: ${FORM}`), { words: 'Renew passport', detail: 'Take the old one. Form', url: FORM })
  assert.deepEqual(lift('Call Mom', 'before 8'), { words: 'Call Mom', detail: 'before 8', url: null })
})

test('an older to-do with a link in its words shows it as a link', () => {
  const shown = withLink(task({ description: `Fill the form ${FORM}` }))
  assert.equal(shown.description, 'Fill the form')
  assert.equal(shown.link?.source, 'docs.google.com')
  assert.equal(withLink(task({ link: 'www.x.org/a' as never })).link?.url, 'www.x.org/a')
  const plain = task({})
  assert.equal(withLink(plain), plain)
})

test('only what was saved to watch or read counts as a saved link', () => {
  assert.equal(isSavedLink(withLink(task({ description: `Pay ${FORM}` }))), false)
  assert.equal(isSavedLink(task({ link: { url: 'https://youtu.be/a', title: '', image: null, source: 'YouTube', kind: 'watch', minutes: 3, by: null } })), true)
  assert.deepEqual(urlsIn('see https://a.org/x, and www.b.org.'), ['https://a.org/x', 'https://www.b.org'])
})
