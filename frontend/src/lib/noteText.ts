import type { Interaction } from '../api/types'
import { notePoints } from './initiativeFilter'
import { plainText } from './plainText'

// A note is stored as Markdown in raw_text. These turn it into what a list, a card or a search result shows.

/** A note's title and the line under it. A title is a first line written as a heading; otherwise the first key point or line. */
export function noteHead(note: Pick<Interaction, 'raw_text' | 'summary'>): { title: string; preview: string } {
  const raw = (note.raw_text ?? '').trim()
  const heading = raw.match(/^#\s+(.+)/)
  const lines = plainText(raw).split('\n').map((l) => l.trim()).filter(Boolean)
  if (heading) return { title: plainText(heading[1]) || 'Untitled', preview: lines.slice(1).join(' ') }
  const title = notePoints(note.summary)[0] ?? lines[0] ?? 'Empty note'
  const rest = lines.join(' ')
  return { title, preview: rest === title ? '' : rest }
}
