import { useEffect, useRef } from 'react'

// Back (the phone's button, a swipe, the browser's arrow) closes the pop-up that is open, as in any phone app, and not the page under it.
// While pop-ups are open there is one extra step each in the browser's history, marked `sheet`; closing one any other way takes its
// step out again. The marked steps have the page's own address and router key, so to the router nothing moves.
interface Open {
  close: () => void
}
const open: Open[] = []
const WAIT = 30 // one pop-up may close as the next opens, or as the page changes: look at what is left after that
let leaving = false // a step back of our own is on its way
let timer: number | undefined

const marked = () => Number((window.history.state as { sheet?: number } | null)?.sheet) || 0

function settle() {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    if (leaving) return
    const have = marked()
    for (let n = have + 1; n <= open.length; n++) window.history.pushState({ ...window.history.state, sheet: n }, '')
    if (have > open.length) {
      leaving = true
      window.history.go(open.length - have)
    }
  }, WAIT)
}

/** One step back to the page before, also from inside a pop-up. */
export function goBack() {
  const steps = leaving ? 1 : 1 + marked()
  leaving = true
  window.history.go(-steps)
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    const ours = leaving
    leaving = false
    if (!ours) for (const o of open.slice(marked()).reverse()) o.close()
    settle() // also steps over a mark whose pop-up is long gone, and puts one back for a pop-up that could not close
  })
  if (marked()) settle() // the page was reloaded with a pop-up open
}

export function useBackCloses(close: (() => void) | undefined, when = true) {
  const now = useRef(close)
  now.current = close
  useEffect(() => {
    if (!when) return
    const mine: Open = { close: () => now.current?.() }
    open.push(mine)
    settle()
    return () => {
      open.splice(open.indexOf(mine), 1)
      settle()
    }
  }, [when])
}
