import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useRatingPrompt, useSendFeedback } from '../api/feedback'
import { isOffline } from '../lib/connection'
import { onWentWell } from '../lib/wentWell'
import FeedbackSheet, { FACES } from './FeedbackSheet'

const AFTER_MS = 1400 // the tick or the saved note is seen first
const STAYS_MS = 12_000

// "How is MyConfía working for you?": a slim card at the top, right after something went well. The server decides whether it is
// time (api/routers/feedback.py: not before the person has looked around, and rarely after that). It covers nothing that is being
// used, goes by itself, and is shown once while the app is open. Left alone, it counts as "not now".
export default function FeedbackMoment() {
  const prompt = useRatingPrompt()
  const send = useSendFeedback()
  const [shown, setShown] = useState(false)
  const [rating, setRating] = useState<number | null>(null)
  const asked = useRef(false)

  const refetch = useRef(prompt.refetch)
  refetch.current = prompt.refetch
  useEffect(() => {
    let timer: number | undefined
    const stop = onWentWell(() => {
      window.clearTimeout(timer)
      if (asked.current || isOffline()) return
      timer = window.setTimeout(async () => {
        const { data } = await refetch.current()
        // Not over something that has just been opened, or while a sentence is being typed.
        if (!data?.ask || asked.current || document.querySelector('[role="dialog"]') || document.activeElement?.matches('textarea:not(:placeholder-shown)')) return
        asked.current = true
        setShown(true)
      }, AFTER_MS)
    })
    return () => {
      stop()
      window.clearTimeout(timer)
    }
  }, [])

  const notNow = useRef(() => {})
  notNow.current = () => {
    setShown(false)
    send.mutate({ kind: 'snooze' })
  }
  useEffect(() => {
    if (!shown) return
    const timer = window.setTimeout(() => notNow.current(), STAYS_MS)
    return () => window.clearTimeout(timer)
  }, [shown])

  return (
    <>
      {shown && (
        <div className="pt-safe pointer-events-none fixed inset-x-0 top-0 z-[45] flex justify-center px-4 lg:justify-end lg:px-8">
          <div role="status" className="pointer-events-auto mt-2 w-full max-w-[26rem] rounded-2xl border border-border bg-bg-card py-3 pr-2 pl-4 shadow-card" style={{ animation: 'fade-in 0.25s ease-out' }}>
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 text-[0.9375rem] font-medium">How is MyConfía working for you?</p>
              <button type="button" onClick={() => notNow.current()} aria-label="Not now" className="pressable flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-text-faint">
                <X size={18} strokeWidth={2} />
              </button>
            </div>
            <div className="mt-1 flex gap-2">
              {FACES.map((f) => (
                <button
                  key={f.rating}
                  type="button"
                  aria-label={f.label}
                  title={f.label}
                  onClick={() => {
                    setShown(false)
                    setRating(f.rating)
                  }}
                  className="pressable flex h-11 w-11 items-center justify-center rounded-full bg-bg-elevated text-[1.5rem] leading-none"
                >
                  {f.emoji}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {rating !== null && <FeedbackSheet initialRating={rating} onClose={() => setRating(null)} />}
    </>
  )
}
