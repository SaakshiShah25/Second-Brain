import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Wifi, WifiOff } from 'lucide-react'
import { useConnection } from '../lib/connection'
import { canQueue, flushOutbox } from '../lib/outbox'

// A thin strip at the top of the app: "You're offline" while there is no connection, then a green
// "Back online" for a few seconds once it returns. Silent while everything is fine.
export default function ConnectionBanner() {
  const { offline, unreachable } = useConnection()
  const queryClient = useQueryClient()
  const down = offline || unreachable
  const wasDown = useRef(false)
  const [showBack, setShowBack] = useState(false)

  useEffect(() => {
    if (down) {
      wasDown.current = true
      setShowBack(false)
      return
    }
    if (!wasDown.current) return
    wasDown.current = false
    setShowBack(true)
    void flushOutbox().finally(() => queryClient.invalidateQueries()) // first what was done here goes out, then everything loads again
    const timer = window.setTimeout(() => setShowBack(false), 3500)
    return () => window.clearTimeout(timer)
  }, [down, queryClient])

  if (!down && !showBack) return null
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-shrink-0 items-center justify-center gap-2 px-4 py-2 text-[0.8125rem] font-medium text-white ${
        down ? 'bg-text-muted' : 'bg-success'
      }`}
    >
      {down ? <WifiOff size={15} strokeWidth={2.2} /> : <Wifi size={15} strokeWidth={2.2} />}
      {down
        ? offline
          ? canQueue()
            ? "You're offline - what you add is kept on this phone"
            : "You're offline - changes won't be saved"
          : "Can't reach the server - trying again…"
        : 'Back online'}
    </div>
  )
}
