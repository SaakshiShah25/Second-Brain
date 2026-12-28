import { useState } from 'react'
import { Lock } from 'lucide-react'
import type { DocumentItem } from '../../api/documents'
import { isAppLockEnabled, verifyPin } from '../../lib/appLock'
import Button from '../Button'
import { PasswordInput } from '../fields'
import Sheet from '../Sheet'

// A second lock on ID papers and locked files, for people who set an app PIN: the phone may be open in someone else's hands.
// One right PIN is good for two minutes.
let until = 0
const OPEN_FOR = 2 * 60_000

type Kept = Pick<DocumentItem, 'locked' | 'category'>
export const needsPin = (doc: Kept) => (doc.locked || doc.category === 'Identity') && isAppLockEnabled() && Date.now() > until

export function useUnlock() {
  const [waiting, setWaiting] = useState<(() => void) | null>(null)
  const [pin, setPin] = useState('')
  const [wrong, setWrong] = useState(false)

  function guard(docs: Kept[], run: () => void) {
    if (!docs.some(needsPin)) return run()
    setPin('')
    setWrong(false)
    setWaiting(() => run)
  }

  const sheet = waiting && (
    <Sheet onClose={() => setWaiting(null)} title="Enter your app PIN" zIndex={70}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!(await verifyPin(pin))) {
            setWrong(true)
            setPin('')
            return
          }
          until = Date.now() + OPEN_FOR
          setWaiting(null)
          waiting()
        }}
      >
        <p className="mb-3 flex items-center gap-2 text-[0.9375rem] text-text-muted">
          <Lock size={16} strokeWidth={2} /> IDs and locked files ask for it again.
        </p>
        <PasswordInput autoFocus inputMode="numeric" autoComplete="off" aria-label="App PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
        {wrong && <p role="alert" className="mt-2 text-sm text-danger">That PIN isn’t right.</p>}
        <Button type="submit" variant="primary" block className="mt-4" disabled={!pin}>
          Open
        </Button>
      </form>
    </Sheet>
  )
  return { guard, sheet }
}
