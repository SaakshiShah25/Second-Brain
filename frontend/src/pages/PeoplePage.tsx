import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Plus, Search } from 'lucide-react'
import { useAddPerson, useAnswerPerson, usePeople } from '../api/people'
import type { PeopleResponse } from '../api/types'
import { aboutLine, byLetter } from '../lib/contacts'
import { useIsDesktop } from '../lib/useIsDesktop'
import Avatar from '../components/Avatar'
import Button from '../components/Button'
import EmptyState from '../components/EmptyState'
import PageHeader from '../components/PageHeader'
import PersonConfirmCard from '../components/people/PersonConfirmCard'
import PersonQuestionCard from '../components/people/PersonQuestionCard'
import Sheet from '../components/Sheet'
import { Input, Label } from '../components/fields'
import { sayError } from '../lib/plainWords'

// People: everyone your notes and to-dos involve, laid out like the contacts on a phone.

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
      setError(sayError(e, "Couldn't add them - please try again."))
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

// Names that need a word from you: which of two people was meant, a birthday that changed, somebody mentioned but not added.
function ToSortOut({ pending, onClose }: { pending: PeopleResponse['pending']; onClose: () => void }) {
  const answer = useAnswerPerson()
  return (
    <Sheet onClose={onClose} title="Names to sort out">
      <div className="flex flex-col gap-3">
        {pending.map((q) =>
          q.kind === 'ask' ? (
            <PersonQuestionCard key={q.pending_id} question={q} />
          ) : q.kind === 'confirm' ? (
            <PersonConfirmCard key={q.pending_id} question={q} />
          ) : (
            <div key={q.pending_id} className="flex items-center gap-2 rounded-xl bg-bg-elevated p-3">
              <p className="min-w-0 flex-1 text-[0.9375rem]">
                Add <span className="font-bold">{q.name}</span>?
              </p>
              <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate({ pendingId: q.pending_id, action: 'dismiss' })}>
                No
              </Button>
              <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate({ pendingId: q.pending_id, action: 'create' })}>
                Add
              </Button>
            </div>
          ),
        )}
      </div>
    </Sheet>
  )
}

// The letters down the side of a long list: tap one, or slide along them.
function LetterStrip({ letters }: { letters: string[] }) {
  const last = useRef('')
  const go = (x: number, y: number) => {
    const letter = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-letter]')?.dataset.letter
    if (!letter || letter === last.current) return
    last.current = letter
    document.getElementById(`people-${letter}`)?.scrollIntoView({ block: 'start' })
  }
  return (
    <div
      className="fixed top-1/2 z-20 flex -translate-y-1/2 touch-none flex-col items-center py-1 select-none"
      style={{ right: 'max(0px, calc((100vw - 480px) / 2))' }}
      onPointerDown={(e) => {
        last.current = ''
        go(e.clientX, e.clientY)
      }}
      onPointerMove={(e) => e.buttons > 0 && go(e.clientX, e.clientY)}
    >
      {letters.map((l) => (
        <button
          key={l}
          type="button"
          data-letter={l}
          aria-label={`Go to ${l}`}
          onClick={() => document.getElementById(`people-${l}`)?.scrollIntoView({ block: 'start' })}
          className="flex h-[1.125rem] w-6 items-center justify-center text-[0.6875rem] font-semibold text-accent"
        >
          {l}
        </button>
      ))}
    </div>
  )
}

const STRIP_FROM = 12 // a short list needs no letters down the side

export default function PeoplePage() {
  const desktop = useIsDesktop()
  const { data, isLoading, isError } = usePeople()
  const [adding, setAdding] = useState(false)
  const [sorting, setSorting] = useState(false)
  const [query, setQuery] = useState('')

  const people = data?.people ?? []
  const pending = data?.pending ?? []
  const wanted = query.trim().toLowerCase()
  const shown = wanted ? people.filter((p) => [p.name, ...p.aliases, aboutLine(p)].join(' ').toLowerCase().includes(wanted)) : people
  const letters = byLetter(shown)
  const strip = !desktop && shown.length >= STRIP_FROM

  return (
    <div className="flex flex-col">
      <PageHeader
        title="My people"
        backTo="/you"
        backLabel="You"
        actions={
          data?.supported ? (
            <button type="button" onClick={() => setAdding(true)} aria-label="Add a person" className="pressable -mr-2 flex h-11 w-11 items-center justify-center rounded-full text-link">
              <Plus size={26} strokeWidth={2} />
            </button>
          ) : undefined
        }
      />
      {isLoading && <p className="py-8 text-center text-text-muted">Loading…</p>}
      {isError && !data && <p className="py-8 text-center text-text-muted">Couldn't load your people just now.</p>}
      {data && !data.supported && <EmptyState title="People isn't switched on yet" body="Please come back a little later." />}
      {data?.supported && people.length > 0 && (
        <label className="mb-2 flex h-11 items-center gap-2 rounded-xl bg-bg-elevated px-3 focus-within:ring-2 focus-within:ring-accent/25">
          <Search size={18} strokeWidth={2} className="flex-shrink-0 text-text-muted" />
          <input
            type="search"
            value={query}
            placeholder="Search"
            aria-label="Search people"
            onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-text-muted focus:outline-none"
          />
        </label>
      )}
      {pending.length > 0 && !wanted && (
        <button type="button" onClick={() => setSorting(true)} className="pressable flex items-center gap-2 px-1 py-2.5 text-left text-[0.9375rem] font-medium text-link">
          <span className="min-w-0 flex-1">{pending.length === 1 ? '1 name to sort out' : `${pending.length} names to sort out`}</span>
          <ChevronRight size={18} strokeWidth={2} className="flex-shrink-0" />
        </button>
      )}
      {data?.supported && people.length === 0 && (
        <EmptyState title="No one here yet" body="Mention someone in a note - “Met Priya today, she likes golf” - and they appear here." />
      )}
      {people.length > 0 && shown.length === 0 && <p className="py-8 text-center text-text-muted">Nobody matches that.</p>}
      {letters.map(({ letter, people: list }) => (
        <section key={letter} id={`people-${letter}`} aria-label={letter} className={strip ? 'pr-5' : ''}>
          <h2 className="sticky -top-px z-10 bg-bg px-1 pt-3 pb-1 text-[0.8125rem] font-semibold text-text-muted">{letter}</h2>
          <ul>
            {list.map((p, i) => (
              <li key={p.id}>
                <Link to={`/people/${p.id}`} className="pressable flex items-center gap-3 pl-1">
                  <Avatar id={p.id} name={p.name} size="contact" />
                  <span className={`flex min-h-[3.75rem] min-w-0 flex-1 flex-col justify-center py-2 ${i > 0 ? 'border-t border-border' : ''}`}>
                    <span className="block truncate text-base font-medium">{p.name}</span>
                    {aboutLine(p) && <span className="block truncate text-[0.8125rem] text-text-muted">{aboutLine(p)}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!wanted && people.length > 0 && <p className="py-6 text-center text-[0.8125rem] text-text-faint">{people.length === 1 ? '1 person' : `${people.length} people`}</p>}
      {strip && <LetterStrip letters={letters.map((l) => l.letter)} />}
      {adding && <AddPerson onClose={() => setAdding(false)} />}
      {sorting && pending.length > 0 && <ToSortOut pending={pending} onClose={() => setSorting(false)} />}
    </div>
  )
}
