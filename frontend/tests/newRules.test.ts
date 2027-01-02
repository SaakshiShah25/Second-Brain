import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeMessages, newConversation, titleOf } from '../src/lib/conversations.ts'
import { playerFor } from '../src/lib/embed.ts'
import { plainText } from '../src/lib/plainText.ts'

test('only known players are put on the page', () => {
  assert.match(playerFor('https://youtu.be/dQw4w9WgXcQ')!.src, /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\/dQw4w9WgXcQ/)
  for (const bad of ['https://evil.example/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'not a link']) assert.equal(playerFor(bad), null)
})
test('markdown marks are not shown in lists', () => {
  assert.equal(plainText('# Goa\n- [ ] **book** hotel\n> see [this](https://x.co)'), 'Goa\nbook hotel\nsee this')
  assert.equal(plainText('2 * 3 * 4 and snake_case_name'), '2 * 3 * 4 and snake_case_name')
})
test('a chat is named by its first question and merging loses nothing', () => {
  const c = newConversation()
  assert.ok(c.id)
  const said = (content: string, at: string) => ({ role: 'user' as const, content, at }) as never
  assert.equal(titleOf([said('Plan Goa trip', '1')]), 'Plan Goa trip')
  assert.equal(mergeMessages([said('a', '2026-01-01T00:00:00Z'), said('b', '2026-01-01T00:01:00Z')], [said('a', '2026-01-01T00:00:00Z'), said('c', '2026-01-01T00:02:00Z')]).length, 3)
})
