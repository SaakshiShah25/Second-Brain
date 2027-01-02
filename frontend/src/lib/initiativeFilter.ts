import { useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

// The initiative the user is focused on. null = All, -1 = Others (no initiative), else an initiative id.
export type InitiativeFilter = null | -1 | number

// Two independent focuses. Which space is open on the Spaces page is in the address (/notes?space=5&part=notes), so Back goes from a
// note to the space's notes, to the space, to all spaces, one step at a time. My to-dos has its own, kept for going back and reloading.
export type FilterScope = 'spaces' | 'today'
export const SPACE_PARTS = ['todos', 'notes', 'lists', 'links'] as const
export type SpacePart = (typeof SPACE_PARTS)[number]

/** The address of a space (-1 = Others), of one part of it, and of one thing in that part (`at`), which is then shown to you. */
export function spacePath(space: InitiativeFilter, part?: SpacePart | null, at?: number): string {
  if (space === null) return '/notes'
  return `/notes?space=${space === -1 ? 'others' : space}${part ? `&part=${part}` : ''}${part && at ? `&at=${at}` : ''}`
}
export function spaceIn(pathname: string, search: string): InitiativeFilter {
  if (pathname !== '/notes') return null
  const said = new URLSearchParams(search).get('space')
  if (said === 'others') return -1
  const n = Number(said)
  return Number.isInteger(n) && n > 0 ? n : null
}

const TODAY = 'confia.todayFilter'
const listeners = new Set<() => void>()
let today: InitiativeFilter = (() => {
  try {
    const n = Number(sessionStorage.getItem(TODAY))
    return Number.isInteger(n) && (n === -1 || n > 0) ? n : null
  } catch {
    return null
  }
})()
export function setTodayFilter(value: InitiativeFilter) {
  today = value
  try {
    if (value === null) sessionStorage.removeItem(TODAY)
    else sessionStorage.setItem(TODAY, String(value))
  } catch {
    // Private mode etc. - the choice still holds for this session.
  }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useInitiativeFilter(scope: FilterScope = 'spaces'): [InitiativeFilter, (value: InitiativeFilter, options?: { replace?: boolean }) => void] {
  const ofToday = useSyncExternalStore(subscribe, () => today)
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  if (scope === 'today') return [ofToday, setTodayFilter]
  return [spaceIn(pathname, search), (value, options) => navigate(spacePath(value), options)]
}

/** Whether something tagged with `initiativeId` (null = none) passes the filter. */
export function matchesInitiative(filter: InitiativeFilter, initiativeId: number | null | undefined): boolean {
  if (filter === null) return true
  if (filter === -1) return initiativeId == null
  return initiativeId === filter
}

/** A note's summary as short points. New notes store "- point" lines;
 * older ones are a 1-3 sentence paragraph, split into sentences. */
export function notePoints(summary: string | null | undefined): string[] {
  const text = (summary ?? '').trim()
  if (!text) return []
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.some((l) => /^[-•*]\s/.test(l))) return lines.map((l) => l.replace(/^[-•*]\s+/, ''))
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9"“'])/).map((s) => s.trim()).filter(Boolean)
}
