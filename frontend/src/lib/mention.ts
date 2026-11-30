// "@Space" in the input bar: say which space a note or to-do belongs to, so nothing has to guess.
import { fold } from './search'

interface Named {
  id: number
  name: string
}

/** The "@query" being typed right at the end of `before` (the text up to the caret), or null. An "@" only counts at the
 *  start or after whitespace (so an email address never opens it), and the query may hold spaces ("@Synapse Part"). */
export function activeMention(before: string): { query: string; start: number } | null {
  const at = before.lastIndexOf('@')
  if (at < 0) return null
  if (at > 0 && !/\s/.test(before[at - 1])) return null
  const query = before.slice(at + 1)
  if (/[\n]/.test(query) || /^\s/.test(query) || query.length > 40) return null
  return { query, start: at }
}

/** Spaces matching what was typed after "@": names that start with it first, then ones that contain it. */
export function matchSpaces<T extends Named>(spaces: T[], query: string): T[] {
  const q = fold(query).trim()
  if (!q) return spaces
  const starts = spaces.filter((s) => fold(s.name).startsWith(q))
  const contains = spaces.filter((s) => !starts.includes(s) && fold(s.name).includes(q))
  return [...starts, ...contains]
}

/** A message that begins with "@Space ..." (typed in full, no need to pick from the list): the space and the rest.
 *  The longest space name wins, so "@Home Loan pay EMI" goes to "Home Loan" rather than "Home". */
export function splitLeadingMention<T extends Named>(text: string, spaces: T[]): { space: T; rest: string } | null {
  const trimmed = text.trimStart()
  if (!trimmed.startsWith('@')) return null
  const body = fold(trimmed.slice(1))
  const hit = [...spaces]
    .sort((a, b) => b.name.length - a.name.length)
    .find((s) => {
      const name = fold(s.name).trim()
      return name && body.startsWith(name) && (body.length === name.length || /\s/.test(body[name.length]))
    })
  if (!hit) return null
  // fold() can change the length (accents), so cut by words rather than by characters (line breaks in the rest stay).
  let rest = trimmed.slice(1)
  for (let i = 0; i < hit.name.trim().split(/\s+/).length; i++) rest = rest.replace(/^\s*\S+/, '')
  return { space: hit, rest: rest.trim() }
}
