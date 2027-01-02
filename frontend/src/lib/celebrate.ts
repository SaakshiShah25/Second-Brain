// A little confetti when the last to-do of a section, or the last thing on a list, is ticked. Drawn with the browser's own animations, in
// the app's own colours, and gone by itself. Nothing moves for people who asked their device for less motion.
const HUES = ['red', 'orange', 'sun', 'green', 'teal', 'sky', 'blue', 'violet', 'pink']
let last = 0

export function celebrate(size = 1) {
  const now = Date.now()
  if (now - last < 1500 || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  last = now
  const box = document.createElement('div')
  box.setAttribute('aria-hidden', 'true')
  box.dataset.confetti = ''
  box.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:80'
  const count = Math.min(110, 50 + size * 10)
  const { innerWidth: w, innerHeight: h } = window
  for (let i = 0; i < count; i++) {
    const bit = document.createElement('span')
    const left = i % 2 === 0
    const long = Math.random() < 0.6
    bit.style.cssText = `position:absolute;top:${h * 0.62}px;left:${left ? -12 : w}px;width:${long ? 7 : 9}px;height:${long ? 14 : 9}px;border-radius:${long ? 2 : 9}px;background:var(--sb-fun-${HUES[i % HUES.length]})`
    box.append(bit)
    // Thrown up from both sides towards the middle, then falling.
    const across = (left ? 1 : -1) * w * (0.1 + Math.random() * 0.6)
    const up = -h * (0.25 + Math.random() * 0.4)
    const spin = (Math.random() - 0.5) * 1400
    bit.animate(
      [
        { transform: 'translate(0,0) rotate(0)', opacity: 1, easing: 'cubic-bezier(.15,.7,.4,1)' },
        { transform: `translate(${across}px,${up}px) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.35, easing: 'cubic-bezier(.5,0,.8,.6)' },
        { transform: `translate(${across * 1.15}px,${h * 0.45}px) rotate(${spin}deg)`, opacity: 0 },
      ],
      { duration: 1900 + Math.random() * 900, delay: Math.random() * 180, fill: 'both' },
    )
  }
  document.body.append(box)
  window.setTimeout(() => box.remove(), 3200)
}
