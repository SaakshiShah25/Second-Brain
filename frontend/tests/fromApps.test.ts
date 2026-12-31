import assert from 'node:assert/strict'
import test from 'node:test'
import type { Found } from '../src/api/apps.ts'
import { noteFrom, todoFrom } from '../src/lib/fromApps.ts'

const mail: Found = { source: 'gmail', id: '1', title: 'Rent  *due*', who: 'Ravi', date: '2026-12-31T10:00:00Z', text: 'short', url: 'https://mail.google.com/x' }

test('an email becomes a titled note with a way back', () => {
  assert.equal(noteFrom(mail, 'Pay by 5th'), '# Rent \\*due\\*\n\nRavi · 2026-12-31 · [Open in Gmail](https://mail.google.com/x)\n\nPay by 5th')
})
test('nothing in it can load a picture or pose as a link', () => {
  const note = noteFrom({ ...mail, url: 'javascript:alert(1)' }, '![x](https://evil.example/t.png) [bank](https://evil.example)')
  assert.ok(!/(?<!\\)\]\(/.test(note) && !/(?<!\\)!?\[/.test(note.replace('!\\[', '')) && !note.includes('javascript'))
})
test('a to-do says what to do', () => {
  assert.equal(todoFrom(mail), 'Reply to Ravi: Rent *due*')
  assert.equal(todoFrom({ ...mail, source: 'slack', text: 'send\nthe deck' }), 'send the deck')
  assert.equal(todoFrom({ ...mail, source: 'slack', text: 'x'.repeat(500) }).length, 200)
})
