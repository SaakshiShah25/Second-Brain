// Something the person set out to do has just worked: a note saved, a to-do ticked off. That is the moment to ask how the app is
// doing (components/FeedbackMoment.tsx), never in the middle of something and never after a failure.
const listeners = new Set<() => void>()

export function wentWell() {
  listeners.forEach((l) => l())
}

export function onWentWell(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
