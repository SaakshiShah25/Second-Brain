// The People page as a phone's contacts: by first letter, A to Z, anything else under "#" at the end.

export interface Letter<T> {
  letter: string
  people: T[]
}

export function byLetter<T extends { name: string }>(people: T[]): Letter<T>[] {
  const groups = new Map<string, T[]>()
  for (const p of [...people].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))) {
    const first = p.name.trim().normalize('NFD').charAt(0).toUpperCase()
    const letter = /[A-Z]/.test(first) ? first : '#'
    groups.set(letter, [...(groups.get(letter) ?? []), p])
  }
  return [...groups].map(([letter, list]) => ({ letter, people: list })).sort((a, b) => (a.letter === '#' ? 1 : b.letter === '#' ? -1 : a.letter.localeCompare(b.letter)))
}

/** "Colleague · Product manager · Acme": how you know them and what they do, without saying the same thing twice. */
export function aboutLine(p: { relation: string; role: string; company: string }): string {
  const parts = [p.relation, p.role, p.company].filter(Boolean)
  return parts.filter((x, i) => parts.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).join(' · ')
}
