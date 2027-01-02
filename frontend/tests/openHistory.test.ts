import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatMessage } from '../src/api/types.ts'
import { openHistory } from '../src/lib/openHistory.ts'

const say = (role: 'user' | 'assistant', content: string, more = {}) => ({ role, content, ...more }) as ChatMessage
const chat = [
  say('user', 'What did the doctor say?'),
  say('assistant', 'To walk every day.', { sources: [{ kind: 'note', id: 1, title: 'Doctor', date: null, space_id: 7 }] }),
  say('user', 'When is the launch?'),
  say('assistant', 'On 2 February.', { sources: [{ kind: 'note', id: 2, title: 'Launch', date: null, space_id: 3 }] }),
]

test('an answer from a space that was made Private later is not sent with the next question', () => {
  assert.equal(openHistory(chat, new Set()).length, 4)
  assert.deepEqual(openHistory(chat, new Set([7])).map((m) => m.content), ['When is the launch?', 'On 2 February.'])
})

test('nor is a reply marked private, with the message before it', () => {
  assert.deepEqual(openHistory([say('user', 'a'), say('assistant', 'b', { private: true }), say('user', 'c')], new Set()).map((m) => m.content), ['c'])
})
