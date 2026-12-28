import { useState } from 'react'
import { MessageSquareText } from 'lucide-react'
import { useLastConversation } from '../../api/people'
import type { PersonRow } from '../../api/types'
import { friendlyDate } from '../../lib/dates'
import Button from '../Button'
import Sheet from '../Sheet'

// "Last conversation": one tap on a person shows when the newest note about them was and what it said about them -
// nothing else. The note is only fetched when the sheet opens.

export function ago(days: number | null | undefined): string {
  if (days == null) return ''
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 31) return `${days} days ago`
  if (days < 365) return `${Math.round(days / 30)} months ago`
  return `${Math.round(days / 365)} year${days >= 548 ? 's' : ''} ago`
}

function LastConversationSheet({ person, onClose, onOpen }: { person: PersonRow; onClose: () => void; onOpen: () => void }) {
  const { data, isLoading, isError } = useLastConversation(person.id, true)
  return (
    <Sheet onClose={onClose} title={`Last conversation with ${person.name}`}>
      {isLoading && <p className="py-4 text-text-muted">Loading…</p>}
      {isError && <p className="py-4 text-text-muted">Couldn't load that just now.</p>}
      {data && !data.found && <p className="py-2 text-[0.9375rem] text-text-muted">No note has anything about {person.name} yet.</p>}
      {data?.found && (
        <div className="flex flex-col gap-3">
          <p className="text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-text-muted">
            {[data.date ? friendlyDate(data.date) : 'Undated', ago(data.days_ago), data.space].filter(Boolean).join(' · ')}
          </p>
          <ul className="list-disc space-y-1.5 pl-5 text-[0.9375rem] leading-snug marker:text-text-faint">
            {data.lines?.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          <Button block onClick={onOpen}>
            See everything about {person.name.split(' ')[0]}
          </Button>
        </div>
      )}
    </Sheet>
  )
}

export default function LastConversationButton({ person, onOpen }: { person: PersonRow; onOpen: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Last conversation with ${person.name}`}
        title="Last conversation"
        className="pressable flex h-full min-h-[3.5rem] w-12 flex-shrink-0 items-center justify-center border-l border-border text-text-muted"
      >
        <MessageSquareText size={18} strokeWidth={1.9} />
      </button>
      {open && <LastConversationSheet person={person} onClose={() => setOpen(false)} onOpen={onOpen} />}
    </>
  )
}
