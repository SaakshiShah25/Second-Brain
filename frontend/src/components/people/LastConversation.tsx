import { useLastConversation } from '../../api/people'
import type { PersonRow } from '../../api/types'
import { dayAndDate } from '../../lib/dates'
import Sheet from '../Sheet'

// "Last conversation": one tap on a person shows the day the newest note about them was logged and its summary -
// nothing twice, nothing else. The note is only fetched when the sheet opens.

export default function LastConversationSheet({ person, onClose, onOpen }: { person: PersonRow; onClose: () => void; onOpen: (noteId: number) => void }) {
  const { data, isLoading, isError } = useLastConversation(person.id, true)
  const logged = dayAndDate(data?.logged_at ?? data?.date)
  return (
    <Sheet onClose={onClose} title={`Last conversation with ${person.name}`}>
      {isLoading && <p className="py-4 text-text-muted">Loading…</p>}
      {isError && <p className="py-4 text-text-muted">Couldn't load that just now.</p>}
      {data && !data.found && <p className="py-2 text-[0.9375rem] text-text-muted">No note has anything about {person.name} yet.</p>}
      {data?.found && (
        <div className="flex flex-col gap-3">
          <p className="text-[0.875rem] text-text-muted">{[logged && `Logged ${logged}`, data.space].filter(Boolean).join(' · ')}</p>
          <ul className="list-disc space-y-1.5 pl-5 text-[0.9375rem] leading-snug marker:text-text-faint">
            {data.lines?.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          {data.note_id != null && (
            <button type="button" onClick={() => onOpen(data.note_id!)} className="pressable self-start py-1 text-[0.9375rem] font-medium text-link">
              Open the note
            </button>
          )}
        </div>
      )}
    </Sheet>
  )
}
