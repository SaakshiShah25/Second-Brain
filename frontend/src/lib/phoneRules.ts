// Spaces that exist only on this phone: what one is, and the rules for changing, ordering and restoring them. Nothing of the browser here.

export interface PhoneItem {
  id: string
  kind: 'note' | 'todo'
  text: string
  due: string | null // a day; to-dos only
  done: boolean
  added: string
  changed: string // which of two copies is newer, when a backup is put back
}

export interface PhoneSpace {
  id: string
  name: string
  changed: string
  items: PhoneItem[]
}

export const change = (spaces: PhoneSpace[], id: string, how: (s: PhoneSpace) => PhoneSpace) => spaces.map((s) => (s.id === id ? how(s) : s))

/** Open to-dos by date (those without one last), then the ones that are done, newest first. */
export function todosOf(space: PhoneSpace): PhoneItem[] {
  return space.items
    .filter((i) => i.kind === 'todo')
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.done ? b.changed.localeCompare(a.changed) : (a.due ?? '9').localeCompare(b.due ?? '9') || a.added.localeCompare(b.added)))
}

export const notesOf = (space: PhoneSpace) => space.items.filter((i) => i.kind === 'note').sort((a, b) => b.added.localeCompare(a.added))

/** Puts a backup back into what is here. Nothing here is removed; of something that is in both, the newer one stays. */
export function restore(here: PhoneSpace[], backup: PhoneSpace[]): PhoneSpace[] {
  const newer = <T extends { changed: string }>(a: T, b: T) => (b.changed > a.changed ? b : a)
  const joined = here.map((s) => {
    const b = backup.find((x) => x.id === s.id)
    if (!b) return s
    const old = new Map(b.items.map((i) => [i.id, i]))
    const items = s.items.map((i) => (old.has(i.id) ? newer(i, old.get(i.id)!) : i))
    const known = new Set(s.items.map((i) => i.id))
    return { ...newer(s, b), items: [...items, ...b.items.filter((i) => !known.has(i.id))] }
  })
  return [...joined, ...backup.filter((b) => !here.some((s) => s.id === b.id))]
}

const text = (v: unknown) => typeof v === 'string'

/** What was read from a file, or null when it isn't a list of spaces: then nothing of it is used. */
export function asSpaces(v: unknown): PhoneSpace[] | null {
  if (!Array.isArray(v)) return null
  const fine = v.every(
    (s) =>
      s && text(s.id) && text(s.name) && text(s.changed) && Array.isArray(s.items) &&
      s.items.every((i: PhoneItem) => i && text(i.id) && (i.kind === 'note' || i.kind === 'todo') && text(i.text) && (i.due === null || text(i.due)) && typeof i.done === 'boolean' && text(i.added) && text(i.changed)),
  )
  return fine ? (v as PhoneSpace[]) : null
}
