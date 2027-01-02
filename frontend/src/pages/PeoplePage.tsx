import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Plus, Search } from 'lucide-react'
import { useAddPerson, useAnswerPerson, usePeople } from '../api/people'
import type { PeopleResponse, PersonRow, PersonUpcoming } from '../api/types'
import { aboutLine, byLetter } from '../lib/contacts'
import { friendlyDate, midSentence } from '../lib/dates'
import { useIsDesktop } from '../lib/useIsDesktop'
import Avatar, { personColor } from '../components/Avatar'
import Button from '../components/Button'
import Chip from '../components/Chip'
import EmptyState from '../components/EmptyState'
import PageHeader from '../components/PageHeader'
import { upcomingTile, whenUpcoming } from '../components/people/ComingUp'
import PersonConfirmCard from '../components/people/PersonConfirmCard'
import PersonQuestionCard from '../components/people/PersonQuestionCard'
import Sheet from '../components/Sheet'
import { Input, Label } from '../components/fields'
import { sayError } from '../lib/plainWords'
import { useKept } from '../lib/useTrail'

// People: what is coming up with whom, then everyone your notes and to-dos involve, a tile each.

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
          className="flex h-[1.125rem] w-6 items-center justify-center text-[0.75rem] font-semibold text-accent"
        >
          {l}
        </button>
      ))}
    </div>
  )
}

const soft = (id: number) => ({ background: `color-mix(in srgb, ${personColor(id)} 14%, var(--sb-bg-card))` })
const GRID = 'grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:gap-3 xl:grid-cols-4'

// One person, in their own colour: who they are to you, and where things stand with them.
function PersonTile({ person: p, id }: { person: PersonRow; id?: string }) {
  const todos = p.open_tasks ? `${p.open_tasks} ${p.open_tasks === 1 ? 'to-do' : 'to-dos'}` : ''
  const last = p.last_noted ? `Last note ${midSentence(friendlyDate(p.last_noted))}` : 'No notes yet'
  return (
    <Link id={id} to={`/people/${p.id}`} className="pressable flex min-h-[9.25rem] min-w-0 scroll-mt-2 flex-col rounded-2xl p-3.5" style={soft(p.id)}>
      <span className="flex items-start justify-between gap-2">
        <Avatar id={p.id} name={p.name} />
        {todos && <span className="rounded-full bg-bg-card px-2 py-1 text-[0.75rem] leading-none font-semibold whitespace-nowrap">{todos}</span>}
      </span>
      <span className="mt-3 truncate text-[1rem] leading-tight font-semibold tracking-[-0.01em]">{p.name}</span>
      <span className="mt-0.5 truncate text-[0.8125rem] text-text-muted">{aboutLine(p) || ' '}</span>
      <span className="mt-auto truncate pt-2 text-[0.8125rem] text-text-muted">{last}</span>
    </Link>
  )
}

// What is next with whom, soonest first: a birthday, a to-do, somebody back from a trip.
function ComingUpWith({ people }: { people: (PersonRow & { next: PersonUpcoming })[] }) {
  return (
    <section aria-label="Coming up" className="mb-5">
      <h2 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">Coming up</h2>
      <div className="no-scrollbar -mx-4 flex gap-2.5 overflow-x-auto px-4">
        {people.map((p) => (
          <Link key={p.id} to={`/people/${p.id}`} className="pressable flex w-[15rem] flex-shrink-0 items-center gap-3 rounded-2xl border border-border bg-bg-card p-3">
            <span className="relative mr-1 flex-shrink-0">
              <Avatar id={p.id} name={p.name} />
              <span className="absolute -right-2.5 -bottom-2.5 rounded-lg ring-2 ring-bg-card">{upcomingTile(p.next.kind, 'xs')}</span>
            </span>
            <span className="min-w-0 flex-1">
              {!p.next.label.includes(p.name.split(' ')[0]) && <span className="block truncate text-[0.8125rem] text-text-muted">{p.name}</span>}
              <span className="line-clamp-2 text-[0.9375rem] leading-snug font-medium">{p.next.label}</span>
              <span className="mt-0.5 block text-[0.8125rem] font-medium text-accent">{whenUpcoming(p.next)}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}

type Order = 'recent' | 'az'
const STRIP_FROM = 12 // a short list needs no letters down the side

export default function PeoplePage() {
  const desktop = useIsDesktop()
  const { data, isLoading, isError } = usePeople()
  const [adding, setAdding] = useState(false)
  const [sorting, setSorting] = useState(false)
  const [query, setQuery] = useKept('query', '')
  const [order, setOrder] = useKept<Order>('order', 'recent')

  const people = data?.people ?? []
  const pending = data?.pending ?? []
  const wanted = query.trim().toLowerCase()
  const shown = wanted ? people.filter((p) => [p.name, ...p.aliases, aboutLine(p)].join(' ').toLowerCase().includes(wanted)) : people
  const letters = byLetter(shown)
  const strip = !desktop && order === 'az' && shown.length >= STRIP_FROM
  const coming = people.filter((p): p is PersonRow & { next: PersonUpcoming } => !!p.next).sort((a, b) => a.next.in_days - b.next.in_days).slice(0, 8)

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
        <label className="mb-4 flex h-11 items-center gap-2 rounded-xl bg-bg-elevated px-3 focus-within:ring-2 focus-within:ring-accent/25">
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
        <button type="button" onClick={() => setSorting(true)} className="pressable mb-4 flex min-h-12 items-center gap-2 rounded-2xl bg-accent-soft px-4 text-left text-[0.9375rem] font-medium text-link">
          <span className="min-w-0 flex-1">{pending.length === 1 ? '1 name to sort out' : `${pending.length} names to sort out`}</span>
          <ChevronRight size={18} strokeWidth={2} className="flex-shrink-0" />
        </button>
      )}
      {data?.supported && people.length === 0 && (
        <EmptyState title="No one here yet" body="Mention someone in a note - “Met Priya today, she likes golf” - and they appear here." />
      )}
      {people.length > 0 && shown.length === 0 && <p className="py-8 text-center text-text-muted">Nobody matches that.</p>}
      {coming.length > 0 && !wanted && <ComingUpWith people={coming} />}
      {people.length > 0 && !wanted && (
        <div className="mb-2.5 flex items-center justify-between gap-3">
          <h2 className="px-1 text-[0.875rem] font-semibold text-text-muted">Everyone · {people.length}</h2>
          {people.length > 4 && (
            <div className="flex gap-1.5" role="group" aria-label="Order">
              {([['recent', 'Recent'], ['az', 'A to Z']] as const).map(([value, label]) => (
                <Chip key={value} active={order === value} aria-pressed={order === value} onClick={() => setOrder(value)} className="!h-8 !min-w-0 !px-3">
                  {label}
                </Chip>
              ))}
            </div>
          )}
        </div>
      )}
      <div className={`${GRID} ${strip ? 'pr-4' : ''}`}>
        {order === 'recent'
          ? shown.map((p) => <PersonTile key={p.id} person={p} />)
          : letters.flatMap(({ letter, people: list }) =>
              // The first of each letter is where the strip at the side jumps to.
              list.map((p, i) => <PersonTile key={p.id} person={p} id={i === 0 ? `people-${letter}` : undefined} />),
            )}
      </div>
      {strip && <LetterStrip letters={letters.map((l) => l.letter)} />}
      {adding && <AddPerson onClose={() => setAdding(false)} />}
      {sorting && pending.length > 0 && <ToSortOut pending={pending} onClose={() => setSorting(false)} />}
    </div>
  )
}
