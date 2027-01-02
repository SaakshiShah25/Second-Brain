type Item = { id: number; done: boolean }

/** The same things as a moment ago, and the last open one of them has just been ticked. Not when the last open one was deleted, moved away or
 *  filtered out, and not for a section that was all done already. */
export function allJustDone(before: Item[], now: Item[]): boolean {
  if (!now.length || before.length !== now.length || now.some((x) => !x.done) || before.every((x) => x.done)) return false
  const ids = new Set(before.map((x) => x.id))
  return now.every((x) => ids.has(x.id))
}
