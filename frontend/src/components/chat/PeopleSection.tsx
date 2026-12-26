import { X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { useAnswerPerson, useUnlinkPerson } from '../../api/people'
import type { CapturedPeople, CapturedPerson } from '../../api/types'
import Avatar from '../Avatar'
import Button from '../Button'
import PersonConfirmCard from '../people/PersonConfirmCard'
import PersonQuestionCard from '../people/PersonQuestionCard'

// Under a saved note: who it involves, what was remembered about them, and anything the app needs asked. A wrong
// link is one tap to take off - the note itself is not touched.
export default function PeopleSection({ people, onChange }: { people: CapturedPeople; onChange: (people: CapturedPeople) => void }) {
  const navigate = useNavigate()
  const unlink = useUnlinkPerson()
  const answer = useAnswerPerson()

  const withPerson = (person?: CapturedPerson) => (person ? [...people.linked.filter((p) => p.id !== person.id), person] : people.linked)

  async function remove(person: CapturedPerson) {
    await unlink.mutateAsync({ id: person.id, noteIds: person.note_ids, taskIds: person.task_ids })
    if (person.new) await api.delete(`/api/people/${person.id}?only_if_unused=true`)
    onChange({ ...people, linked: people.linked.filter((p) => p.id !== person.id) })
  }

  const confirm = people.confirm ?? []
  if (!people.linked.length && !people.ask.length && !people.offer.length && !confirm.length) return null
  return (
    <section className="flex flex-col gap-2.5 border-t border-border pt-3">
      {people.linked.map((person) => (
        <div key={person.id} className="flex items-start gap-2.5">
          <Avatar id={person.id} name={person.name} size="sm" />
          <div className="min-w-0 flex-1">
            <button type="button" onClick={() => navigate(`/people/${person.id}`)} className="pressable flex items-center gap-2 text-left">
              <span className="truncate text-[0.9375rem] font-semibold underline decoration-current/30 underline-offset-4">{person.name}</span>
              {person.new && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[0.6875rem] font-semibold text-accent">Added to People</span>}
            </button>
            {person.facts.map((f) => (
              <p key={f.id} className="text-[0.8125rem] leading-snug text-text-muted">
                Remembered: {f.text}
              </p>
            ))}
          </div>
          <button
            type="button"
            disabled={unlink.isPending}
            onClick={() => remove(person)}
            aria-label={`Not about ${person.name}`}
            title={`Not about ${person.name}`}
            className="pressable flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-text-faint"
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>
      ))}
      {people.ask.map((q) => (
        <PersonQuestionCard
          key={q.pending_id}
          question={q}
          onAnswered={(person) => onChange({ ...people, linked: withPerson(person), ask: people.ask.filter((a) => a.pending_id !== q.pending_id) })}
        />
      ))}
      {confirm.map((q) => (
        <PersonConfirmCard key={q.pending_id} question={q} onAnswered={() => onChange({ ...people, confirm: confirm.filter((c) => c.pending_id !== q.pending_id) })} />
      ))}
      {people.offer.map((o) => {
        const done = (person?: CapturedPerson) => onChange({ ...people, linked: withPerson(person), offer: people.offer.filter((x) => x.pending_id !== o.pending_id) })
        return (
          <div key={o.pending_id} className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[0.875rem] text-text-muted">
              Add <span className="font-semibold text-text">{o.name}</span> to People?
            </p>
            <div className="flex gap-1.5">
              <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate({ pendingId: o.pending_id, action: 'dismiss' }, { onSuccess: () => done() })}>
                No
              </Button>
              <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate({ pendingId: o.pending_id, action: 'create' }, { onSuccess: (r) => done(r.person) })}>
                Add
              </Button>
            </div>
          </div>
        )
      })}
    </section>
  )
}
