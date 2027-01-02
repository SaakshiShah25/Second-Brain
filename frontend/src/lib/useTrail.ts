import { useEffect, useLayoutEffect, useState } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { arrive, keep, keptAt, landingNow, nameHere, noteTop, saveTrail, topNow } from './trail'

const box = () => document.getElementById('app-scroll')
const PATIENCE = 2500 // how long a page may take to draw itself before we stop bringing it back to its place

// For the frame around every page (Layout): a new page starts at its top, and a page come back to is where it was left.
export function useTrail(person: string | undefined) {
  const { key, pathname, search } = useLocation()
  arrive(key, pathname + search, useNavigationType(), person)
  useLayoutEffect(() => {
    const el = box()
    if (!el) return
    let frame = 0
    let busy = false
    const note = () => {
      if (!busy) noteTop(el.scrollTop)
    }
    const stop = () => {
      busy = false
      cancelAnimationFrame(frame)
    }
    if (landingNow() === 'top') el.scrollTo({ top: 0 })
    else if (landingNow() === 'back') {
      const top = topNow()
      const until = performance.now() + PATIENCE
      let still = 0
      busy = true
      const put = () => {
        if (Math.abs(el.scrollTop - top) > 1) {
          el.scrollTo({ top })
          still = 0
        } else still++
        if (still > 20 || performance.now() > until) return stop()
        frame = requestAnimationFrame(put)
      }
      put()
    }
    el.addEventListener('scroll', note, { passive: true })
    const own = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const // the person scrolls: theirs from here
    for (const e of own) window.addEventListener(e, stop, { passive: true })
    return () => {
      stop()
      el.removeEventListener('scroll', note)
      for (const e of own) window.removeEventListener(e, stop)
    }
  }, [key])
  useEffect(() => {
    window.addEventListener('pagehide', saveTrail)
    return () => window.removeEventListener('pagehide', saveTrail)
  }, [])
}

/** What this page is called on the Back button of the page opened from it. */
export function useNameHere(name: string | undefined) {
  const { key } = useLocation()
  useLayoutEffect(() => {
    if (name) nameHere(name)
  }, [name, key])
}

/** useState that is as you left it when you come back to this page. */
export function useKept<T>(what: string, first: T) {
  const { key } = useLocation()
  const [state, setState] = useState(() => ({ key, value: (keptAt(key, what) as T | undefined) ?? first }))
  let now = state
  if (state.key !== key) {
    now = { key, value: (keptAt(key, what) as T | undefined) ?? state.value }
    setState(now)
  }
  const { value } = now
  useEffect(() => keep(key, what, value), [key, what, value])
  const set = (to: T | ((was: T) => T)) => setState((s) => ({ ...s, value: typeof to === 'function' ? (to as (was: T) => T)(s.value) : to }))
  return [value, set] as const
}
