import { useEffect, useRef, useState, type RefObject } from 'react'

// A panel on the left that follows the finger: a swipe to the right anywhere on `page` pulls it in, a swipe to the left pushes it back.
// While a finger is down the panel is moved directly (no drawing of the screen for every pixel).
export function useSwipeDrawer(page: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>, scrim: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false)
  const isOpen = useRef(open)
  isOpen.current = open
  useEffect(() => {
    const areas = [page.current, panel.current, scrim.current].filter((x): x is HTMLElement => !!x)
    let from: { x: number; y: number; at: number } | null = null
    let sideways = false
    let shift = 0
    const width = () => panel.current?.offsetWidth ?? 320
    const paint = (x: number | null) => {
      if (!panel.current || !scrim.current) return
      panel.current.style.transition = scrim.current.style.transition = x === null ? '' : 'none'
      panel.current.style.transform = x === null ? '' : `translateX(${x - width()}px)`
      panel.current.style.visibility = x === null ? '' : 'visible'
      scrim.current.style.opacity = x === null ? '' : String(x / width())
    }
    // A row that scrolls sideways, or text being typed or selected, keeps its own swipe.
    const taken = (el: Element | null, stop: Element) => {
      if (el?.closest('input, textarea, [contenteditable="true"]') || String(window.getSelection() ?? '')) return true
      for (let n = el; n && n !== stop; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true
      return false
    }
    const start = (e: TouchEvent) => {
      const t = e.touches[0]
      from = e.touches.length === 1 && !taken(e.target as Element, e.currentTarget as Element) ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null
      sideways = false
    }
    const move = (e: TouchEvent) => {
      if (!from) return
      const dx = e.touches[0].clientX - from.x
      const dy = e.touches[0].clientY - from.y
      if (!sideways) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (from = null) // scrolling
        if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.4 || dx > 0 === isOpen.current) return
        sideways = true
      }
      shift = dx
      paint(Math.max(0, Math.min(width(), (isOpen.current ? width() : 0) + dx)))
    }
    const end = (e: TouchEvent) => {
      if (from && sideways) {
        const fast = Math.abs(shift) / Math.max(1, e.timeStamp - from.at) > 0.4
        paint(null)
        if (fast || Math.abs(shift) > width() / 3) setOpen(shift > 0)
      }
      from = null
    }
    const cancel = () => {
      if (sideways) paint(null)
      from = null
    }
    for (const a of areas) {
      a.addEventListener('touchstart', start, { passive: true })
      a.addEventListener('touchmove', move, { passive: true })
      a.addEventListener('touchend', end)
      a.addEventListener('touchcancel', cancel)
    }
    return () => {
      for (const a of areas) {
        a.removeEventListener('touchstart', start)
        a.removeEventListener('touchmove', move)
        a.removeEventListener('touchend', end)
        a.removeEventListener('touchcancel', cancel)
      }
    }
  }, [page, panel, scrim])
  return [open, setOpen] as const
}
