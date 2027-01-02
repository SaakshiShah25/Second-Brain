import { useRef } from 'react'

// The to-dos that were open at some time since this page was opened. One of those that is done now was ticked while looking, so it keeps its
// place with its green tick until the page is left, whichever way it was ticked (on its row, or in its sheet).
export function useSeenOpen(items: { id: number; open: boolean }[]): ReadonlySet<number> {
  const seen = useRef(new Set<number>())
  for (const t of items) if (t.open) seen.current.add(t.id)
  return seen.current
}
