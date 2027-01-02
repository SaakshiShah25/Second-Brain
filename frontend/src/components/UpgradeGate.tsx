import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { usePlan, usedPercent } from '../api/billing'
import { shortDate } from '../lib/dates'
import { showError } from '../lib/errorDialog'
import { isPhoneApp } from '../lib/phoneApp'
import { carryOn, forgetWaiting, onLimit, stopped } from '../lib/upgrade'
import Button from './Button'
import PlanPicker from './PlanPicker'
import Sheet from './Sheet'
import { toast } from './Toast'

const TOLD = 'confia_ai_80'

// One quiet line at 80% of the month's AI, once; and at 100% this sheet, in place of an error. After paying, what the person
// was doing is done.
export default function UpgradeGate() {
  const { data: mine } = usePlan()
  const [message, setMessage] = useState<string | null>(null)
  const [keeping, setKeeping] = useState(false)
  const queryClient = useQueryClient()
  const on = !!mine && (mine.on || mine.can_ask)

  useEffect(() => {
    onLimit(on ? setMessage : null)
    return () => onLimit(null)
  }, [on])

  const percent = mine ? usedPercent(mine) : 0
  const resets = mine?.ai.resets
  useEffect(() => {
    if (!on || percent < 80 || percent >= 100 || !resets) return
    try {
      if (localStorage.getItem(TOLD) === resets) return
      localStorage.setItem(TOLD, resets)
    } catch {
      return // can't remember that it was said, so don't risk saying it over and over
    }
    toast(`You’ve used ${percent}% of this month’s AI`, 6000)
  }, [on, percent, resets])

  if (!message || !mine) return null
  const full = /storage/i.test(message)
  const minutes = /meeting time/i.test(message)
  const today = /today/i.test(message)
  const close = () => {
    forgetWaiting()
    setMessage(null)
  }
  async function keep() {
    const what = stopped()
    if (!what) return close()
    setKeeping(true)
    try {
      await api.post('/api/notes', { raw_text: what.text })
      queryClient.invalidateQueries({ queryKey: ['notes'] })
      what.onKept()
      toast('Saved as a plain note, in Others')
      close()
    } catch (e) {
      showError(e)
    } finally {
      setKeeping(false)
    }
  }
  return (
    <Sheet onClose={close} title={full ? 'Your storage is full' : minutes ? 'You’ve used this month’s meeting time' : today ? 'That’s today’s AI used up' : 'You’ve used this month’s AI'} tall>
      <p className="mb-4 text-[0.9375rem] leading-relaxed text-text-muted">{message}</p>
      <PlanPicker
        mine={mine}
        onPaid={() => {
          setMessage(null)
          toast('You’re all set')
          carryOn()
        }}
      />
      {!full && !minutes && (
        <Button variant="secondary" block className="mt-3" disabled={keeping} onClick={keep}>
          {keeping ? 'Saving…' : 'Keep it as a plain note'}
        </Button>
      )}
      <Button variant="ghost" block className="mt-2" onClick={close}>
        {isPhoneApp() || full ? 'Close' : today ? 'Wait until tomorrow' : `Wait until ${shortDate(mine.ai.resets)}`}
      </Button>
    </Sheet>
  )
}
