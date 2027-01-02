import { useState, type ReactNode } from 'react'
import { Check, ChevronRight, Plus, type LucideIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useLogOnCard, type BoardCard, type CardKind } from '../../api/boards'
import { useDocuments } from '../../api/documents'
import { usePeople } from '../../api/people'
import type { Task } from '../../api/types'
import { friendlyDate, shortDate } from '../../lib/dates'
import { noteTitle } from '../../lib/noteText'
import { byDue, todayIso } from '../../lib/items'
import { inListOrder, inOrder } from '../../lib/order'
import { docName } from '../../lib/documentShare'
import type { Kind } from '../../lib/kinds'
import { isSavedLink } from '../../lib/taskLink'
import { KindTile } from '../IconTile'
import Celebrate from '../Celebrate'
import Tick from '../Tick'
import { useSeenOpen } from '../../lib/useSeenOpen'
import ItemSheet from '../ItemSheet'
import { linkFacts, LinkPicture } from '../LinkCard'
import LinkChip from '../LinkChip'
import QuickAdd from '../QuickAdd'
import WhenLine from '../WhenLine'
import type { SpaceStuff } from './BoardView'

export const CARD_KIND: Record<CardKind, Kind> = {
  todos: 'todo', list: 'list', upcoming: 'reminder', habit: 'habit', counter: 'counter', tracker: 'tracker', countdown: 'countdown',
  notes: 'note', people: 'person', birthdays: 'birthday', question: 'ask', documents: 'document', links: 'link',
}

const openItems = (items: Task[]) => items.filter((t) => t.status === 'open')
export const cardItems = (card: BoardCard, space: SpaceStuff): Task[] => {
  if (card.kind === 'list') return space.items.filter((t) => t.list_id === card.settings.list_id)
  if (card.kind === 'todos') return space.items.filter((t) => !t.list_id && t.repeat !== 'yearly')
  if (card.kind === 'links') return openItems(space.items).filter(isSavedLink)
  if (card.kind === 'upcoming') return openItems(space.items).filter((t) => t.due_date && t.due_date >= todayIso()).sort(byDue)
  return []
}
// A card with nothing to show yet stays off the board (it is still there while arranging). Cards you log on always show.
export function isEmptyCard(card: BoardCard, space: SpaceStuff, papers: number, people: number): boolean {
  if (card.kind === 'todos') return false // always there, to add the first one
  if (card.kind === 'list') return openItems(cardItems(card, space)).length === 0
  if (card.kind === 'upcoming' || card.kind === 'links') return cardItems(card, space).length === 0
  if (card.kind === 'notes') return space.notes.length === 0
  if (card.kind === 'birthdays') return !space.items.some((t) => t.status === 'open' && t.repeat === 'yearly' && t.due_date)
  if (card.kind === 'documents') return papers === 0
  if (card.kind === 'people') return people === 0
  return false
}
export const reading = (values: number[], unit?: string) => values.join('/') + (unit ? ` ${unit}` : '')

// The last readings as a small line. Two numbers a reading (blood pressure) draw two lines.
export function Trend({ rows, height = 34 }: { rows: { value: number[] }[]; height?: number }) {
  if (rows.length < 2) return null
  const all = rows.flatMap((r) => r.value)
  const low = Math.min(...all)
  const span = Math.max(...all) - low || 1
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="mt-2 w-full text-accent" style={{ height }} role="img" aria-label={`Last ${rows.length} readings`}>
      {rows[0].value.map((_, k) => (
        <polyline
          key={k}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          opacity={k ? 0.45 : 1}
          points={rows.map((r, i) => `${(i / (rows.length - 1)) * 100},${height - 3 - (((r.value[k] ?? low) - low) / span) * (height - 6)}`).join(' ')}
        />
      ))}
    </svg>
  )
}

export default function CardFace({ card, space, onOpen, cardId }: { card: BoardCard; space: SpaceStuff; onOpen: () => void; cardId: () => Promise<number | null> }) {
  const log = useLogOnCard()
  const count = card.kind === 'todos' || card.kind === 'list' ? openItems(cardItems(card, space)).length : 0
  const quick = async (values: number[]) => {
    const id = await cardId()
    if (id) log.mutate({ id, values })
  }
  return (
    <article className="relative flex h-full flex-col rounded-2xl border border-border bg-bg-card p-3.5">
      {/* The whole card opens it; the round button on a habit or a counter sits above this. */}
      <button type="button" onClick={onOpen} aria-label={`Open ${card.title}`} className="pressable absolute inset-0 rounded-2xl" />
      <h3 className="pointer-events-none flex items-center gap-2 text-[0.875rem] font-semibold">
        <KindTile kind={CARD_KIND[card.kind]} size="xs" />
        <span className="min-w-0 flex-1 truncate">{card.title}</span>
        {count > 0 && <span className="font-medium text-text-muted tabular-nums">{count} open</span>}
        {card.kind === 'notes' && space.notes.length > 0 && <span className="font-medium text-text-muted tabular-nums">{space.notes.length} {space.notes.length === 1 ? 'note' : 'notes'}</span>}
        {(card.kind === 'todos' || card.kind === 'notes' || card.kind === 'links') && <ChevronRight size={16} strokeWidth={2.2} className="-mr-1 -ml-1 flex-shrink-0 text-text-faint" />}
      </h3>
      <div className="pointer-events-none mt-2 flex min-h-0 flex-1 flex-col">
        <Body card={card} space={space} busy={log.isPending} onQuick={quick} onAll={onOpen} />
      </div>
    </article>
  )
}

// Under the first few of something: how many there are in all, and the way to them.
function SeeAll({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="pressable pointer-events-auto relative mt-1 flex min-h-10 items-center gap-0.5 self-start text-[0.875rem] font-medium text-accent">
      {children} <ChevronRight size={15} strokeWidth={2.3} />
    </button>
  )
}

// A to-do that can be ticked and opened right on the page: its ring has the colour of its priority, and under it is when it is due and
// when it reminds you. The rest of the card opens all of them.
function TodoLine({ task, onOpen }: { task: Task; onOpen: (t: Task) => void }) {
  const done = task.status === 'done'
  return (
    <li className="flex items-start gap-2.5 py-0.5">
      <Tick task={task} small className="pointer-events-auto relative -my-1 -ml-2 h-10 w-9" />
      <button type="button" onClick={() => onOpen(task)} className={`pressable pointer-events-auto relative -ml-2 min-w-0 flex-1 py-1 text-left text-[0.9375rem] leading-snug ${done ? 'text-text-faint line-through' : ''}`}>
        <span className="line-clamp-2">{task.description}</span>
        {!done && <WhenLine item={task} className="mt-0.5" />}
      </button>
      {task.link && !done && <LinkChip url={task.link.url} label={linkFacts(task.link)} small className="pointer-events-auto relative" />}
    </li>
  )
}

const Big = ({ children }: { children: React.ReactNode }) => <p className="text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums">{children}</p>
const Quiet = ({ children }: { children: React.ReactNode }) => <p className="mt-1 line-clamp-2 text-[0.8125rem] leading-snug text-text-muted">{children}</p>

function Body({ card, space, busy, onQuick, onAll }: { card: BoardCard; space: SpaceStuff; busy: boolean; onQuick: (values: number[]) => void; onAll: () => void }) {
  const navigate = useNavigate()
  const { data: people } = usePeople()
  const { data: papers } = useDocuments()
  const [taskId, setTaskId] = useState<number | null>(null)
  const kept = useSeenOpen(space.items.map((t) => ({ id: t.id, open: t.status === 'open' }))) // ticked while looking: they stay, with their green tick
  const s = card.settings
  const button = (label: string, on: boolean, onClick: () => void, Icon: LucideIcon) => (
    <button
      type="button"
      aria-label={label}
      disabled={busy}
      onClick={onClick}
      className={`pressable pointer-events-auto relative ml-auto flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full disabled:opacity-50 ${on ? 'bg-accent text-accent-contrast' : 'bg-accent-soft text-accent'}`}
    >
      <Icon size={20} strokeWidth={2.4} />
    </button>
  )
  if (card.kind === 'todos' || card.kind === 'list') {
    const all = cardItems(card, space).filter((t) => t.status === 'open' || kept.has(t.id)).sort(card.kind === 'list' ? inListOrder : inOrder(todayIso()))
    const rows = all.slice(0, card.size === 'full' ? 6 : 4)
    const task = space.items.find((t) => t.id === taskId)
    return (
      <>
        <Celebrate items={all.map((t) => ({ id: t.id, done: t.status === 'done' }))} />
        {rows.length === 0 ? (
          <Quiet>{card.kind === 'list' ? 'Nothing on it yet' : 'Nothing to do'}</Quiet>
        ) : (
      <ul className="-my-1">
        {rows.map((t) => (
          <TodoLine key={t.id} task={t} onOpen={(x) => setTaskId(x.id)} />
        ))}
      </ul>
        )}
        {all.length > rows.length && <SeeAll onClick={onAll}>See all {openItems(all).length}</SeeAll>}
        <div className="pointer-events-auto relative mt-auto pt-1">
          <QuickAdd bare dates={card.kind === 'todos'} listId={card.settings.list_id ?? null} initiativeId={space.spaceId || null} placeholder={card.kind === 'list' ? 'Add' : 'Add a to-do'} />
        </div>
        {task && <ItemSheet task={task} onClose={() => setTaskId(null)} />}
      </>
    )
  }
  if (card.kind === 'upcoming') {
    const rows = cardItems(card, space).slice(0, 3)
    if (!rows.length) return <Quiet>Nothing with a date yet.</Quiet>
    return (
      <ul className="flex flex-col gap-1">
        {rows.map((t) => (
          <li key={t.id} className="flex items-baseline gap-2 text-[0.9375rem]">
            <span className="min-w-0 flex-1 truncate">{t.description}</span>
            <span className="flex-shrink-0 text-[0.75rem] text-text-faint">{friendlyDate(t.due_date)}</span>
          </li>
        ))}
      </ul>
    )
  }
  if (card.kind === 'habit') {
    return (
      <>
        <div className="flex items-start">
          <div>
            <Big>{card.log?.streak ?? 0}</Big>
            <Quiet>{card.log?.streak === 1 ? 'day in a row' : 'days in a row'}</Quiet>
          </div>
          {button(card.log?.done_today ? `${card.title}: done today` : `Mark ${card.title} done today`, !!card.log?.done_today, () => !card.log?.done_today && onQuick([]), Check)}
        </div>
        <div className="mt-auto flex gap-1 pt-2" aria-hidden="true">
          {(card.log?.week ?? []).map((d) => (
            <span key={d.date} className={`h-1.5 flex-1 rounded-full ${d.done ? 'bg-accent' : 'bg-bg-hover'}`} />
          ))}
        </div>
      </>
    )
  }
  if (card.kind === 'counter') {
    const n = card.log?.today ?? 0
    const goal = s.goal ?? 1
    return (
      <>
        <div className="flex items-start">
          <div>
            <Big>
              {n}
              <span className="text-[1rem] text-text-faint">/{goal}</span>
            </Big>
            <Quiet>{s.unit || 'today'}</Quiet>
          </div>
          {button(`Add one to ${card.title}`, n >= goal, () => onQuick([1]), Plus)}
        </div>
        <div className="mt-auto pt-2" aria-hidden="true">
          <span className="block h-1.5 overflow-hidden rounded-full bg-bg-hover">
            <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (n / goal) * 100)}%` }} />
          </span>
        </div>
      </>
    )
  }
  if (card.kind === 'tracker') {
    const rows = card.log?.last ?? []
    const last = rows[rows.length - 1]
    if (!last) return <Quiet>No reading yet. Tap to add one, or say “{card.title} {(s.fields ?? ['']).map((_, i) => (i ? 85 : 130)).join('/')}”.</Quiet>
    return (
      <>
        <p className="text-[1.375rem] leading-none font-semibold tracking-tight tabular-nums">
          {last.value.join('/')} <span className="text-[0.8125rem] font-medium text-text-faint">{s.unit}</span>
        </p>
        <Quiet>{friendlyDate(last.logged_on)}</Quiet>
        <Trend rows={rows} />
      </>
    )
  }
  if (card.kind === 'countdown') {
    const days = Math.round((new Date(`${s.date}T00:00`).getTime() - new Date(`${todayIso()}T00:00`).getTime()) / 86_400_000)
    return (
      <>
        <Big>{Math.abs(days)}</Big>
        <Quiet>{days === 0 ? 'It is today' : `${Math.abs(days) === 1 ? 'day' : 'days'} ${days > 0 ? 'to go' : 'ago'} · ${shortDate(s.date)}`}</Quiet>
      </>
    )
  }
  if (card.kind === 'notes') {
    const latest = [...space.notes].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.id - a.id).slice(0, 4)
    if (!latest.length) return <Quiet>No notes here yet.</Quiet>
    return (
      <>
        <ul className="-mx-3.5 divide-y divide-border border-t border-border">
          {latest.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => navigate(`/note/${n.id}`)} className="pressable pointer-events-auto relative flex min-h-11 w-full items-center gap-2 px-3.5 py-1.5 text-left text-[0.9375rem] lg:hover:bg-bg-hover">
                <span className="min-w-0 flex-1 truncate">{noteTitle(n, space.items.filter((t) => t.interaction_id === n.id))}</span>
                <span className="flex-shrink-0 text-[0.75rem] text-text-faint">{shortDate(n.date)}</span>
                {card.size === 'full' && <ChevronRight size={15} strokeWidth={2} className="flex-shrink-0 text-text-faint" />}
              </button>
            </li>
          ))}
        </ul>
        {space.notes.length > latest.length && (
          <div className="-mx-3.5 border-t border-border px-3.5 -mb-2.5">
            <SeeAll onClick={onAll}>See all {space.notes.length} notes</SeeAll>
          </div>
        )}
      </>
    )
  }
  if (card.kind === 'people') {
    const rows = people?.people ?? []
    return rows.length ? (
      <>
        <Big>{rows.length}</Big>
        <Quiet>{rows.slice(0, 3).map((p) => p.name.split(' ')[0]).join(', ')}</Quiet>
      </>
    ) : (
      <Quiet>People you mention show up here.</Quiet>
    )
  }
  if (card.kind === 'documents') {
    const rows = (papers?.documents ?? []).filter((d) => (d.initiative_id ?? 0) === space.spaceId)
    return rows.length ? (
      <>
        <Big>{rows.length}</Big>
        <Quiet>{rows.slice(0, 3).map(docName).join(', ')}</Quiet>
      </>
    ) : (
      <Quiet>Passports, tickets, papers. Tap to add one.</Quiet>
    )
  }
  if (card.kind === 'links') {
    const rows = cardItems(card, space).slice(0, 3)
    if (!rows.length) return <Quiet>Paste or share a link and it waits here.</Quiet>
    return (
      <ul className="flex flex-col gap-2">
        {rows.map((t) => (
          <li key={t.id} className="flex items-center gap-2.5">
            <LinkPicture src={t.link!.image} className="h-10 w-14 flex-shrink-0 rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.875rem] font-medium">{t.description}</span>
              <span className="block truncate text-[0.75rem] text-text-faint">{linkFacts(t.link!)}</span>
            </span>
          </li>
        ))}
      </ul>
    )
  }
  if (card.kind === 'birthdays') {
    const next = space.items.filter((t) => t.status === 'open' && t.repeat === 'yearly' && t.due_date).sort(byDue)[0]
    return next ? (
      <>
        <p className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold">{next.description}</p>
        <Quiet>{friendlyDate(next.due_date)}</Quiet>
      </>
    ) : (
      <Quiet>Say “Mom’s birthday is 21 June”.</Quiet>
    )
  }
  return <Quiet>{s.question}</Quiet>
}
