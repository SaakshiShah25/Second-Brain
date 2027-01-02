import { useState } from 'react'
import { Lock, Sparkles } from 'lucide-react'
import { useUpdateInitiative } from '../api/initiatives'
import type { Initiative } from '../api/types'
import Button from './Button'
import Sheet from './Sheet'

const LEVELS = [
  { value: 'smart', icon: Sparkles, title: 'Smart', body: 'AI sorts what you add and answers questions about it. Claude or ChatGPT can see it if you allow them to.' },
  { value: 'private', icon: Lock, title: 'Private', body: 'Nothing in it is ever sent to an AI or shown to a connected app. Simple rules file what you type, and you find things by their words. No voice.' },
] as const

// Who may read a space: AI (Smart), or no AI at all (Private).
export default function SpacePrivacySheet({ space, onClose }: { space: Initiative; onClose: () => void }) {
  const update = useUpdateInitiative()
  const now = space.privacy ?? 'smart'
  const [value, setValue] = useState(now)
  return (
    <Sheet onClose={update.isPending ? undefined : onClose} title={`Privacy of ${space.name}`}>
      <div role="radiogroup" aria-label="Privacy" className="flex flex-col gap-2.5">
        {LEVELS.map(({ value: v, icon: Icon, title, body }) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => setValue(v)}
            className={`pressable flex items-start gap-3 rounded-2xl border p-3.5 text-left ${value === v ? 'border-accent bg-accent-soft' : 'border-border bg-bg-card'}`}>
            <Icon size={19} strokeWidth={2} className={`mt-0.5 flex-shrink-0 ${value === v ? 'text-accent' : 'text-text-muted'}`} />
            <span className="min-w-0">
              <span className="block text-[0.9375rem] font-semibold">{title}</span>
              <span className="mt-0.5 block text-[0.875rem] leading-snug text-text-muted">{body}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="mt-3.5 text-[0.8125rem] leading-relaxed text-text-muted">
        {value === 'private' ? (
          <>
            It is still saved on our server, encrypted, so you have it on every device.
            {now === 'smart' && ' What AI read before stays read; from now on it gets nothing.'} On Home, start with “@{space.name}” or pick the space first: otherwise AI reads the message to work out where it goes. To keep something off our server too, make a space “Only on this phone” at the foot of Spaces.
          </>
        ) : now === 'private' ? (
          'Everything in it will be read by AI again: to search by meaning, to answer you, and to remember people.'
        ) : (
          'This is how spaces normally work.'
        )}
      </p>
      <Button variant="primary" size="lg" block className="mt-4" disabled={update.isPending}
        onClick={() => (value === now ? onClose() : update.mutate({ id: space.id, fields: { privacy: value } }, { onSuccess: onClose }))}>
        {update.isPending ? 'Saving…' : value === now ? 'Done' : value === 'private' ? 'Make it Private' : 'Make it Smart'}
      </Button>
    </Sheet>
  )
}
