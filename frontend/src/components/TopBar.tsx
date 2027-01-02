import { useEffect, useState, type ReactNode } from 'react'
import BackLink from './BackLink'

// The line at the top of a page opened from another one: the way back, and what can be done here. It stays in sight down a long page, and
// says the page's name once the big one has scrolled away, so you always know where you are and how to leave.
export default function TopBar({ backTo, backLabel, title, actions }: { backTo: string; backLabel: string; title?: string; actions?: ReactNode }) {
  const [down, setDown] = useState(false)
  useEffect(() => {
    const el = document.getElementById('app-scroll')
    if (!el) return
    const look = () => setDown(el.scrollTop > 84)
    look()
    el.addEventListener('scroll', look, { passive: true })
    return () => el.removeEventListener('scroll', look)
  }, [])
  const named = down && !!title
  return (
    <div className={`sticky top-0 z-20 -mx-4 flex h-11 items-center gap-2 bg-bg px-4 ${down ? 'shadow-[0_1px_0_var(--sb-border)]' : ''}`}>
      <BackLink to={backTo} label={backLabel} className={named ? '!max-w-[40%] flex-shrink-0' : ''} />
      <span aria-hidden="true" className={`min-w-0 flex-1 truncate text-right text-[0.9375rem] font-semibold transition-opacity ${named ? 'opacity-100' : 'opacity-0'}`}>
        {title}
      </span>
      {actions}
    </div>
  )
}
