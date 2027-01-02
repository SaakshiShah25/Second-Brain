import { useNavigate } from 'react-router-dom'
import type { Task } from '../api/types'
import { spacePath, type SpacePart } from './initiativeFilter'
import { itemPath } from './items'
import { taskInitiativeId } from './taskOptions'
import { isSavedLink } from './taskLink'

// Take the user into a space - its notes, to-dos and lists. `null` is Others. `part` picks what to open on, and `at` the one thing in it
// that was tapped: it is scrolled to and glows, so it is never lost among the others.
export function useOpenSpace() {
  const navigate = useNavigate()
  return (spaceId: number | null, part?: SpacePart, at?: number) => navigate(spacePath(spaceId ?? -1, part, at))
}

/** Where one item is shown: a to-do on My to-dos, a list entry in its list, a saved link among the links of its space. */
export function placeOf(t: Task): string {
  const space = taskInitiativeId(t) ?? -1
  if (isSavedLink(t)) return spacePath(space, 'links', t.id)
  return t.list_id ? spacePath(space, 'lists', t.id) : itemPath(t.id)
}
