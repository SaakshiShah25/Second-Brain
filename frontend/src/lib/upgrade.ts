// Reaching the end of the allowance (a 402 from the server). While plans are on, UpgradeGate shows a sheet instead of an error,
// and what the person was doing is kept here and done once a plan is on.

let handler: ((message: string) => void) | null = null
interface Waiting {
  run: () => void
  /** The words that were stopped, so they can be kept as a plain note instead. */
  text: string
  /** They were kept: clear them from where they were typed. */
  onKept: () => void
}
let waiting: Waiting | null = null

/** UpgradeGate is listening (only while plans are on). */
export function onLimit(h: ((message: string) => void) | null) {
  handler = h
}

export const upgradeShown = () => handler !== null

export function limitReached(message: string) {
  waiting = null
  handler?.(message)
}

export function whenUpgraded(w: Waiting) {
  waiting = w
}

export const stopped = () => waiting

export function carryOn() {
  const w = waiting
  waiting = null
  w?.run()
}

export function forgetWaiting() {
  waiting = null
}
