import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useMemory } from '../api/people'
import FactRow from '../components/people/FactRow'
import PageHeader from '../components/PageHeader'
import { matchesAll, tokens } from '../lib/search'
import { useKept } from '../lib/useTrail'

// Every fact that is remembered, in plain sentences, by person. Tap one for the note it came from, to change it or forget it.
export default function MemoryPage() {
  const { data, isError } = useMemory()
  const navigate = useNavigate()
  const [query, setQuery] = useKept('query', '')
  const words = tokens(query)
  const people = (data ?? [])
    .map((p) => ({ ...p, facts: p.facts.filter((f) => !words.length || matchesAll(words, [f.text, p.name, p.relation])) }))
    .filter((p) => p.facts.length)
  const total = (data ?? []).reduce((n, p) => n + p.facts.length, 0)
  return (
    <div>
      <PageHeader backTo="/you" backLabel="You" title="My memory" subtitle={total ? `${total} ${total === 1 ? 'thing' : 'things'}. Tap one to see where it came from, change it or forget it.` : undefined} />
      {total > 8 && (
        <label className="mb-4 flex min-h-11 items-center gap-2 rounded-[1.4rem] border border-border-strong bg-bg-card px-4 focus-within:border-accent">
          <Search size={17} strokeWidth={2} className="text-text-faint" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find something" aria-label="Find something remembered" className="min-w-0 flex-1 bg-transparent text-base focus:outline-none" />
        </label>
      )}
      {people.map((p) => (
        <section key={p.id} className="mb-5">
          <h2 className="mb-1.5 px-1 text-[0.9375rem] font-semibold">
            <button type="button" onClick={() => navigate(`/people/${p.id}`)} className="pressable">
              {p.name}
              {p.relation && <span className="ml-1.5 text-[0.8125rem] font-normal text-text-muted">{p.relation}</span>}
            </button>
          </h2>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
            {p.facts.map((f) => (
              <FactRow key={f.id} fact={f} onOpenNote={(id) => navigate(`/note/${id}`)} />
            ))}
          </ul>
        </section>
      ))}
      {data && !people.length && (
        <p className="py-10 text-center text-[0.9375rem] text-text-muted">{total ? `Nothing matches “${query}”.` : 'Nothing yet. Mention someone in a note, like “Rohan is vegetarian and works at Zenith”.'}</p>
      )}
      {isError && <p className="py-10 text-center text-[0.9375rem] text-text-muted">Couldn’t load this. Please try again.</p>}
      {!data && !isError && <p className="py-10 text-center text-[0.9375rem] text-text-muted">Loading…</p>}
    </div>
  )
}
