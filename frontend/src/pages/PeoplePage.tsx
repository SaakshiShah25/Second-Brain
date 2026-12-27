import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Plus, X } from 'lucide-react'
import { useAddPerson, useAnswerPerson, usePeople } from '../api/people'
import type { PersonRow } from '../api/types'
import { friendlyDate, midSentence } from '../lib/dates'
import Avatar from '../components/Avatar'
import Button from '../components/Button'
import EmptyState from '../components/EmptyState'
import PageHeader from '../components/PageHeader'
import LastConversationButton from '../components/people/LastConversation'
import PersonConfirmCard from '../components/people/PersonConfirmCard'
import PersonQuestionCard from '../components/people/PersonQuestionCard'
import Sheet from '../components/Sheet'
import { Input, Label } from '../components/fields'

// People: everyone your notes and to-dos involve, most recently noted first.

const about = (p: PersonRow) => [p.relation, p.role, p.company].filter(Boolean).join(' · ')

function AddPerson({ onClose }: { onClose: () => void }) {
  const add = useAddPerson()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [relation, setRelation] = useState('')
  const [error, setError] = useState('')

  async function save() {
    if (!name.trim() || add.isPending) return
    setError('')
    try {
      const person = await add.mutateAsync({ name: name.trim(), relation: relation.trim() })
      navigate(`/people/${person.id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add them - please try again.")
    }
  }

  return (
    <Sheet onClose={onClose} title="Add a person">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div>
          <Label>Name</Label>
          <Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label>How you know them (optional)</Label>
          <Input value={relation} maxLength={40} placeholder="Sister, client, college friend" onChange={(e) => setRelation(e.target.value)} />
        </div>
        {error && <p className="text-[0.8125rem] text-danger">{error}</p>}
        <Button type="submit" size="lg" block variant="primary" disabled={!name.trim() || add.isPending}>
          {add.isPending ? 'Adding…' : 'Add person'}
        </Button>
      </form>
    </Sheet>
  )
}

export default function PeoplePage() {
  const navigate = useNavigate()
  const { data, isLoading, isError } = usePeople()
  const answer = useAnswerPerson()
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')

  const people = data?.people ?? []
  const wanted = query.trim().toLowerCase()
  const shown = wanted ? people.filter((p) => [p.name, ...p.aliases, about(p)].join(' ').toLowerCase().includes(wanted)) : people
  const questions = data?.pending.filter((q) => q.kind === 'ask') ?? []
  const offers = data?.pending.filter((q) => q.kind === 'offer') ?? []
  const confirms = data?.pending.filter((q) => q.kind === 'confirm') ?? []

  return (
    <div className="flex flex-col">
      <PageHeader
        title="People"
        subtitle="Who your notes and to-dos involve"
        showProfile
        actions={
          data?.supported ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus size={16} strokeWidth={2.4} /> Add
            </Button>
          ) : undefined
        }
      />
      {isLoading && <p className="py-8 text-center text-text-muted">Loading…</p>}
      {isError && <p className="py-8 text-center text-text-muted">Couldn't load your people just now.</p>}
      {data && !data.supported && (
        <EmptyState title="People isn't switched on yet" body="It needs a database update first: run scripts/migration_52_people.sql in Supabase." />
      )}
      {data?.supported && (
        <div className="flex flex-col gap-3">
          {questions.map((q) => (
            <PersonQuestionCard key={q.pending_id} question={q} />
          ))}
          {confirms.map((q) => (
            <PersonConfirmCard key={q.pending_id} question={q} />
          ))}
          {offers.length > 0 && (
            <div>
              <p className="mb-1.5 text-[0.8125rem] font-medium text-text-muted">Mentioned, not added</p>
              <div className="flex flex-wrap gap-2">
                {offers.map((o) => (
                  <span key={o.pending_id} className="flex items-center rounded-full border border-border-strong bg-bg-card">
                    <button
                      type="button"
                      disabled={answer.isPending}
                      onClick={() => answer.mutate({ pendingId: o.pending_id, action: 'create' })}
                      className="pressable flex h-9 items-center gap-1.5 pl-3 pr-1.5 text-sm font-medium"
                    >
                      <Plus size={14} strokeWidth={2.4} /> {o.name}
                    </button>
                    <button
                      type="button"
                      disabled={answer.isPending}
                      onClick={() => answer.mutate({ pendingId: o.pending_id, action: 'dismiss' })}
                      aria-label={`Don't suggest ${o.name}`}
                      className="pressable flex h-9 w-9 items-center justify-center rounded-full text-text-faint"
                    >
                      <X size={14} strokeWidth={2.2} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          {people.length > 6 && <Input type="search" value={query} placeholder="Find a person" onChange={(e) => setQuery(e.target.value)} />}
          {people.length === 0 && (
            <EmptyState title="No one here yet" body="Mention someone in a note - “Met Priya today, she likes golf” - and they appear here." />
          )}
          {people.length > 0 && shown.length === 0 && <p className="py-6 text-center text-text-muted">Nobody matches that.</p>}
          {shown.length > 0 && (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
              {shown.map((p) => (
                <li key={p.id} className="flex items-stretch">
                  <Link to={`/people/${p.id}`} className="pressable flex min-w-0 flex-1 items-center gap-3 px-3.5 py-3">
                    <Avatar id={p.id} name={p.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.9375rem] font-semibold">{p.name}</span>
                      <span className="block truncate text-[0.8125rem] text-text-muted">
                        {about(p) || (p.last_noted ? `Last noted ${midSentence(friendlyDate(p.last_noted))}` : 'Nothing noted yet')}
                      </span>
                    </span>
                    {!!p.open_tasks && (
                      <span className="flex-shrink-0 text-[0.8125rem] text-text-muted">{p.open_tasks === 1 ? '1 to-do' : `${p.open_tasks} to-dos`}</span>
                    )}
                    <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
                  </Link>
                  <LastConversationButton person={p} onOpen={() => navigate(`/people/${p.id}`)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {adding && <AddPerson onClose={() => setAdding(false)} />}
    </div>
  )
}
