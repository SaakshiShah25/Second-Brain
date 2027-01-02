import type { Interaction } from '../api/types'
import { notePoints } from './initiativeFilter.ts'
import { plainText } from './plainText.ts'

// A note is stored as Markdown in raw_text. These turn it into what a list, a card or a search result shows.

type Note = Pick<Interaction, 'raw_text' | 'summary'> & { decisions?: string[] }

const LONGEST = 70
/** The first sentence, cut at a word when it is long. */
function opening(text: string): string {
  const line = text.split(/(?<=[.!?])\s/)[0].trim()
  if (line.length <= LONGEST) return line.replace(/[.,;:]$/, '')
  return `${line.slice(0, LONGEST).replace(/\s+\S*$/, '').replace(/[\s.,;:–-]+$/, '')}…`
}

/** What a note is called. Its own title (a first line written as a heading), else what it is about: its first key point, decision or
 *  to-do; else its first words. Never blank: a note that was only a to-do has no key points, as they would say the same thing twice. */
export function noteTitle(note: Note, todos: { description: string }[] = []): string {
  const raw = (note.raw_text ?? '').trim()
  const heading = raw.match(/^#\s+(.+)/)
  if (heading && plainText(heading[1])) return plainText(heading[1])
  const text = plainText(raw)
  // A note typed by hand keeps its first 120 letters as its summary: those are no key points.
  const own = text.replace(/\s+/g, ' ').startsWith((note.summary ?? '').replace(/\s+/g, ' ').trim())
  const point = own ? undefined : notePoints(note.summary)[0]
  return point ?? note.decisions?.[0] ?? todos[0]?.description ?? (opening(text.split('\n').find((l) => l.trim())?.trim() ?? '') || 'Empty note')
}

/** A note's title and the line under it. */
export function noteHead(note: Note, todos: { description: string }[] = []): { title: string; preview: string } {
  const raw = (note.raw_text ?? '').trim()
  const title = noteTitle(note, todos)
  const lines = plainText(raw).split('\n').map((l) => l.trim()).filter(Boolean)
  if (/^#\s+/.test(raw)) return { title, preview: lines.slice(1).join(' ') }
  const rest = lines.join(' ')
  return { title, preview: rest.replace(/[.,;:]$/, '') === title ? '' : rest }
}
