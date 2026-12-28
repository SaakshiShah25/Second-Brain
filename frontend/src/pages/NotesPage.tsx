import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, LayoutGrid, Mic, Plus, Search, X } from 'lucide-react'
import { useInitiatives } from '../api/initiatives'
import { useNotes } from '../api/notes'
import { useLists } from '../api/lists'
import { useTasks, useUpdateTaskStatus } from '../api/tasks'
import type { Interaction, ItemList, Task } from '../api/types'
import Button from '../components/Button'
import EmptyState from '../components/EmptyState'
import InitiativeBar from '../components/InitiativeBar'
import { InitiativeView } from '../components/InitiativePage'
import NewSpaceSheet from '../components/NewSpaceSheet'
import SpaceGrid from '../components/SpaceGrid'
import SpaceTile from '../components/SpaceTile'
import ItemRow from '../components/ItemRow'
import OnThisPhone, { PhoneHits, usePhoneHitCount } from '../components/phone/OnThisPhone'
import SharedWithYou from '../components/sharing/SharedWithYou'
import ItemSheet from '../components/ItemSheet'
import InteractionCard from '../components/InteractionCard'
import PageHeader from '../components/PageHeader'
import { useConnection } from '../lib/connection'
import { useInitiativeFilter } from '../lib/initiativeFilter'
import { getInitiativeStyle } from '../lib/initiativeStyle'
import { matchesAll, rank, tokens } from '../lib/search'
import { taskInitiativeId } from '../lib/taskOptions'
import { useIsDesktop } from '../lib/useIsDesktop'

// Spaces: everything is organised by initiative (a "space"), not by date - its notes, to-dos and things
// it collects. Each space reads as
// one page (its points in sections). "All" shows a
// block per initiative; picking one opens its page. Searching shows the
// matching notes themselves.
export default function NotesPage() {
  const { data: notes, error, refetch, isFetching } = useNotes()
  const desktop = useIsDesktop()
  const connection = useConnection()
  const offline = connection.offline || connection.unreachable
  const { data: initiatives } = useInitiatives()
  const [newSpace, setNewSpace] = useState(false)
  const { data: taskData } = useTasks('all')
  const { data: allLists } = useLists()
  const [filter, setFilter] = useInitiativeFilter()
  const [query, setQuery] = useState('')
  // ?open=<note id> (from a task's "View the note") opens that note straight away.
  const [searchParams, setSearchParams] = useSearchParams()
  const openNote = notes?.find((n) => n.id === (Number(searchParams.get('open')) || -1)) ?? null

  // Notes grouped by initiative id, 0 = Others.
  const groups = useMemo(() => {
    const map = new Map<number, { notes: Interaction[] }>()
    for (const n of notes ?? []) {
      const id = n.initiative_id ?? 0
      ;(map.get(id) ?? map.set(id, { notes: [] }).get(id)!).notes.push(n)
    }
    return map
  }, [notes])

  // The to-dos and list entries that belong to each initiative (0 = Others) - the other half of what it holds.
  const itemGroups = useMemo(() => {
    const map = new Map<number, Task[]>()
    for (const t of taskData?.tasks ?? []) {
      // Everything, ticked or not: a to-do you just ticked has to stay on screen (struck through) until it is swiped
      // away, and the space page itself decides what to show. Counts below only count what is still open.
      const id = taskInitiativeId(t) ?? 0
      ;(map.get(id) ?? map.set(id, []).get(id)!).push(t)
    }
    return map
  }, [taskData])

  const counts = useMemo(() => {
    const map = new Map<number, number>()
    const ids = new Set([...groups.keys(), ...itemGroups.keys()])
    for (const id of ids) {
      const n = (groups.get(id)?.notes.length ?? 0) + (itemGroups.get(id)?.filter((t) => t.status === 'open').length ?? 0)
      if (n) map.set(id === 0 ? -1 : id, n)
    }
    return map
  }, [groups, itemGroups])

  // Inside a space (a tile opened), the search looks only in that space - a box that searched everything from in
  // there would answer a question nobody asked. On the list of spaces it searches everything.
  const focusId = filter === null ? null : filter === -1 ? 0 : filter
  const focusInitiative = focusId ? initiatives?.find((i) => i.id === focusId) ?? null : null
  const focusName = focusId === null ? null : focusId === 0 ? 'Others' : focusInitiative?.name ?? 'this space'
  const inFocus = (id: number | null | undefined) => focusId === null || (id ?? 0) === focusId

  const q = query.trim()
  // Results are listed from the top (Spaces first); if the page was scrolled down, show them instead of the tail end.
  useEffect(() => {
    if (q) document.getElementById('app-scroll')?.scrollTo({ top: 0 })
  }, [q])
  const words = tokens(query)
  const spaceName = (id: number | null | undefined) => (id ? (initiatives ?? []).find((i) => i.id === id)?.name : 'Others')
  // Everything the search looks through: space names, list names (and the space they sit in), to-dos and list
  // entries (their wording, detail, list and space), and notes (summary, full text, space).
  const spaceHits = words.length && focusId === null
    ? (initiatives ?? []).filter((i) => matchesAll(words, [i.name])).sort((a, b) => rank(words, b.name) - rank(words, a.name))
    : []
  const listHits = words.length
    ? (allLists ?? []).filter((l) => inFocus(l.initiative_id) && matchesAll(words, [l.name, spaceName(l.initiative_id)])).sort((a, b) => rank(words, b.name) - rank(words, a.name))
    : []
  const itemHits = words.length
    ? (taskData?.tasks ?? [])
        .filter((t) => inFocus(taskInitiativeId(t)) && matchesAll(words, [t.description, t.detail, t.item_list?.name, spaceName(taskInitiativeId(t))]))
        .sort((a, b) => (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1) || rank(words, b.description) - rank(words, a.description))
    : []
  const searchResults = words.length
    ? (notes ?? []).filter((n) => inFocus(n.initiative_id) && matchesAll(words, [n.summary, n.raw_text, n.initiative?.name, n.initiative_id ? undefined : 'others']))
    : []
  const phoneHits = usePhoneHitCount(focusId === null ? words : [])
  const nothingFound = phoneHits + spaceHits.length + listHits.length + itemHits.length + searchResults.length === 0
  const updateStatus = useUpdateTaskStatus()
  const [openItemId, setOpenItemId] = useState<number | null>(null)
  const openItem = (taskData?.tasks ?? []).find((t) => t.id === openItemId) ?? null
  const goToSpace = (id: number | null | undefined) => {
    setFilter(id ? id : -1)
    setQuery('')
    document.getElementById('app-scroll')?.scrollTo({ top: 0 })
  }
  const heading = (text: string, n: number) => (
    <h3 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">
      {text}
      <span className="font-medium normal-case tracking-normal opacity-80"> · {n}</span>
    </h3>
  )
  const hitRow = (key: string, leading: React.ReactNode, title: string, sub: string, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} className="pressable flex w-full items-center gap-3 px-4 py-3 text-left">
      <span className="flex w-6 flex-shrink-0 items-center justify-center text-[1.125rem]">{leading}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9375rem]">{title}</span>
        {sub && <span className="block truncate text-[0.8125rem] text-text-muted">{sub}</span>}
      </span>
      <ChevronRight size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
    </button>
  )

  // Initiatives with something in them, in the user's own order; Others last.
  // Labels (lists) by the space they were made for; one with no home yet sits under Others.
  const labelGroups = useMemo(() => {
    const map = new Map<number, ItemList[]>()
    for (const l of allLists ?? []) {
      const id = l.initiative_id ?? 0
      ;(map.get(id) ?? map.set(id, []).get(id)!).push(l)
    }
    return map
  }, [allLists])
  const has = (id: number) =>
    !!groups.get(id)?.notes.length || !!itemGroups.get(id)?.some((t) => t.status === 'open' || t.list_id) || !!labelGroups.get(id)?.length
  const blocks = [
    ...(initiatives ?? []).map((i) => ({ id: i.id, initiative: i })),
    ...(has(0) ? [{ id: 0, initiative: null }] : []),
  ]

  const empty = { notes: [] as Interaction[] }

  const hasSomething = !!notes && (notes.length > 0 || (initiatives?.length ?? 0) > 0 || (taskData?.tasks.length ?? 0) > 0)
  const inSpace = filter !== null
  const navigate = useNavigate()
  const [searchingHere, setSearchingHere] = useState(false)
  useEffect(() => setSearchingHere(false), [focusId])
  // Inside a space the box at the foot talks to that space (its own chat); the magnifier turns it into a search.
  const askBar = focusId === null ? null : (
    <div className="flex items-center gap-2 lg:mt-6">
      <button type="button" onClick={() => setSearchingHere(true)} aria-label={`Search in ${focusName}`} className="pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-border-strong bg-bg-card shadow-card">
        <Search size={18} strokeWidth={2} />
      </button>
      <div className="flex min-h-11 min-w-0 flex-1 items-center rounded-[1.4rem] border border-border-strong bg-bg-card shadow-card">
        <button type="button" onClick={() => navigate(`/spaces/${focusId}/chat`)} className="pressable min-w-0 flex-1 truncate py-2.5 pl-4 text-left text-base text-text-faint">
          Ask or add in {focusName}
        </button>
        {initiatives?.find((i) => i.id === focusId)?.privacy !== 'private' && <button type="button" onClick={() => navigate(`/spaces/${focusId}/chat?mic=1`)} aria-label={`Talk to ${focusName}`} className="pressable m-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast">
          <Mic size={18} strokeWidth={2.1} />
        </button>}
      </div>
    </div>
  )
  // At the foot of the screen on a phone (under the thumb); at the top of the page on a laptop.
  const searchBar = hasSomething ? (
          // The same field as the composer on Home and Today (height, outline, rounding, shadow), so every page's box at the
          // foot of the screen looks alike.
          <div className="flex items-center gap-2">
            {/* One way back to all the tiles, shown once a space is open (or a search is under way). */}
            {(focusId !== null || q) && (
              <button
                type="button"
                onClick={() => {
                  setFilter(null)
                  setQuery('')
                  document.getElementById('app-scroll')?.scrollTo({ top: 0 })
                }}
                className="pressable flex min-h-11 flex-shrink-0 items-center gap-1.5 rounded-[1.4rem] border border-border-strong bg-bg-card px-3.5 text-[0.9375rem] font-semibold shadow-card lg:hidden"
              >
                <LayoutGrid size={16} strokeWidth={2.1} />
                All
              </button>
            )}
          <div className="flex min-h-11 min-w-0 flex-1 items-center rounded-[1.4rem] border border-border-strong bg-bg-card shadow-card focus-within:border-accent">
            <Search size={18} strokeWidth={2} className="pointer-events-none ml-4 flex-shrink-0 text-text-faint" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={focusName ? `Search in ${focusName}` : 'Search spaces, lists, to-dos and notes'}
              className="block min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base leading-6 text-text placeholder:text-text-faint focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="pressable mr-2 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-text-faint"
              >
                <X size={16} strokeWidth={2} />
              </button>
            )}
          </div>
          </div>
  ) : null

  return (
    <div className="flex flex-1 flex-col">
      {/* Inside a space its own card is the heading, under "‹ All spaces": a "Spaces" title above that only said the same
          thing twice. A laptop searches from the sidebar there, so the page's own search box is for the list of spaces. */}
      {inSpace ? !desktop && <PageHeader showProfile /> : <PageHeader title="Spaces" showProfile />}
      {desktop && !inSpace && searchBar && <div className="mb-5 lg:max-w-2xl">{searchBar}</div>}

      {openNote && (
        // The note's sheet floats above the page, so the card itself can stay out of sight.
        <div hidden>
          <InteractionCard
            key={openNote.id}
            interaction={openNote}
            autoOpen
            onClosed={() =>
              setSearchParams(
                (prev) => {
                  prev.delete('open')
                  return prev
                },
                { replace: true },
              )
            }
          />
        </div>
      )}

      {!notes && (
        <div className="py-8 text-center">
          {error ? (
            <>
              <p className="mb-3 text-[0.9375rem] text-text-muted">
                {offline ? "You're offline, so your notes can't load right now." : "Couldn't load your notes."}
              </p>
              <Button size="sm" onClick={() => refetch()} disabled={isFetching}>
                {isFetching ? 'Trying…' : 'Try again'}
              </Button>
            </>
          ) : (
            <p className="text-[0.9375rem] text-text-muted">
              {offline ? "You're offline. Your notes will appear when you're back online." : 'Loading…'}
            </p>
          )}
        </div>
      )}
      {notes?.length === 0 && taskData && itemGroups.size === 0 && (
        <EmptyState
          title="No notes yet"
          body="Head to Home and jot something down — it's filed under its initiative, with any tasks ready to tick."
          to="/"
          cta="Log your first note"
        />
      )}

      {q ? (
        <div>
          {focusName && <p className="mb-3 px-1 text-[0.8125rem] font-medium text-text-muted">Searching in {focusName}</p>}
          {nothingFound && <p className="py-10 text-center text-[0.9375rem] text-text-muted">Nothing matches “{query}”{focusName ? ` in ${focusName}` : ''}.</p>}
          {spaceHits.length > 0 && (
            <section className="mb-5">
              {heading('Spaces', spaceHits.length)}
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                {spaceHits.map((i) => {
                  const style = getInitiativeStyle(i)
                  const count = (groups.get(i.id)?.notes.length ?? 0) + (itemGroups.get(i.id)?.filter((t) => t.status === 'open').length ?? 0)
                  return hitRow(
                    `s${i.id}`,
                    style ? <style.Icon size={18} strokeWidth={2.2} style={{ color: style.color }} /> : null,
                    i.name,
                    count ? `${count} ${count === 1 ? 'thing' : 'things'}` : 'Empty',
                    () => goToSpace(i.id),
                  )
                })}
              </div>
            </section>
          )}
          {listHits.length > 0 && (
            <section className="mb-5">
              {heading('Lists', listHits.length)}
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                {listHits.map((l) =>
                  hitRow(`l${l.id}`, l.emoji ?? '📋', l.name, `in ${spaceName(l.initiative_id)}`, () => goToSpace(l.initiative_id)),
                )}
              </div>
            </section>
          )}
          {itemHits.length > 0 && (
            <section className="mb-5">
              {heading('To-dos and list entries', itemHits.length)}
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                {itemHits.slice(0, 30).map((t) => (
                  <ItemRow
                    key={t.id}
                    task={t}
                    compactDate
                    showList
                    onToggle={(x) => updateStatus.mutate({ taskId: x.id, status: x.status === 'done' ? 'open' : 'done', repeats: !!x.repeat })}
                    onOpen={(x) => setOpenItemId(x.id)}
                  />
                ))}
              </div>
            </section>
          )}
          {searchResults.length > 0 && (
            <section>
              {heading('Notes', searchResults.length)}
              <div className="flex flex-col gap-2.5">
                {searchResults.map((n) => (
                  <InteractionCard key={n.id} interaction={n} />
                ))}
              </div>
            </section>
          )}
          {phoneHits > 0 && <PhoneHits words={words} />}
          {openItem && <ItemSheet task={openItem} onClose={() => setOpenItemId(null)} />}
        </div>
      ) : focusId !== null ? (
        <>
        <InitiativeView
          key={focusId}
          onCollapse={() => setFilter(null)}
          id={focusId}
          initiative={focusInitiative}
          notes={(groups.get(focusId) ?? empty).notes}
          items={itemGroups.get(focusId) ?? []}
          labels={labelGroups.get(focusId) ?? []}
        />
        {desktop && askBar}
        </>
      ) : (
        <SpaceGrid
          blocks={blocks}
          trailing={
            <button
              type="button"
              onClick={() => setNewSpace(true)}
              className="pressable flex h-full min-h-[10.5rem] w-full flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-border-strong p-3.5 text-text-muted"
            >
              <Plus size={26} strokeWidth={2} />
              <span className="text-[0.9375rem] font-semibold">New space</span>
            </button>
          }
          all={initiatives ?? []}
          renderTile={(b) => (
            <SpaceTile
              initiative={b.initiative}
              notes={groups.get(b.id)?.notes ?? []}
              items={itemGroups.get(b.id) ?? []}
              lists={labelGroups.get(b.id)?.length ?? 0}
              onOpen={() => {
                setFilter(b.id === 0 ? -1 : b.id)
                document.getElementById('app-scroll')?.scrollTo({ top: 0 })
              }}
            />
          )}
        />
      )}

      {!q && focusId === null && <SharedWithYou />}
      {!q && focusId === null && <OnThisPhone />}

      {newSpace && <NewSpaceSheet onClose={() => setNewSpace(false)} />}

      <InitiativeBar counts={counts} hideChips search={desktop ? null : inSpace && !searchingHere && !q ? askBar : searchBar} />
    </div>
  )
}
