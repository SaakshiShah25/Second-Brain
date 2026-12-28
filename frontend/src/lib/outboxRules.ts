// The rules of the queue of offline changes (lib/outbox.ts), with nothing of the browser in them.
import type { Interaction, Repeat, Task } from '../api/types'

export type OpKind = 'add_task' | 'add_note' | 'edit_task' | 'edit_note' | 'message'
// waiting: to be sent. sent: carried out, shown until the lists have been loaded again. The rest wait for the person:
// conflict: somebody changed the same thing meanwhile. refused / gone / unsure: see components/OutboxStrip.tsx.
export type OpState = 'waiting' | 'sent' | 'conflict' | 'refused' | 'gone' | 'unsure'

export interface Op {
  id: string
  kind: OpKind
  state: OpState
  at: string
  written_on: string // the day on this phone: "tomorrow" in it counts from here
  label: string // what it is about, in the person's own words
  fields: Record<string, unknown>
  before: Record<string, unknown>
  target?: number // what is changed: the server's id
  target_op?: string // ... or the change that added it, when that was offline too
  temp?: number // something added here: the id it goes by until the server gives it one (always below zero)
  now?: Record<string, unknown> // conflict: how it is on the server
  message?: string // refused: why
  chat?: number | null // a message typed in a chat: that space's, null = Home's; absent for the to-do page's box
}

const HELD: OpState[] = ['waiting', 'sent']

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Where a repeating to-do moves when it is ticked. The server works it out again (date_utils.next_occurrence); this is what is shown until then. */
export function nextOccurrence(due: string | null, repeat: Repeat | string, today: string): string {
  const [y, m, day] = (due ?? today).split('-').map(Number)
  let d = new Date(y, m - 1, day)
  const months = (n: number) => {
    const first = new Date(d.getFullYear(), d.getMonth() + n, 1)
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
    return new Date(first.getFullYear(), first.getMonth(), Math.min(day, last))
  }
  do {
    if (repeat === 'monthly') d = months(1)
    else if (repeat === 'yearly') d = months(12)
    else {
      d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (repeat === 'weekly' ? 7 : 1))
      if (repeat === 'weekdays') while (d.getDay() === 0 || d.getDay() === 6) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
    }
  } while (iso(d) <= today)
  return iso(d)
}

/** Is this queued change about the thing with this id? */
const about = (op: Op, id: number, ops: Op[]) => (op.target !== undefined ? op.target === id : ops.find((o) => o.id === op.target_op)?.temp === id)

function changed<T extends { id: number }>(row: T, kind: OpKind, ops: Op[], how: (row: T, op: Op) => T): T {
  return ops.reduce((r, op) => (op.kind === kind && HELD.includes(op.state) && about(op, row.id, ops) ? how(r, op) : r), row)
}

function tick(t: Task, op: Op): Task {
  if (op.fields.status === 'done' && t.repeat) {
    // Already moved on (the list was loaded again after it was carried out): leave it.
    if ('due_date' in op.before && (t.due_date ?? null) !== (op.before.due_date ?? null)) return t
    return { ...t, due_date: nextOccurrence(t.due_date, t.repeat, op.written_on) }
  }
  return { ...t, ...(op.fields as Partial<Task>) }
}

/** The to-dos as they will be once everything queued has been carried out. */
export function withTasks(rows: Task[], ops: Op[]): Task[] {
  if (!ops.some((o) => o.kind === 'add_task' || o.kind === 'edit_task')) return rows
  const added = ops
    .filter((o) => o.kind === 'add_task' && HELD.includes(o.state) && !(o.target && rows.some((r) => r.id === o.target)))
    .map((o): Task => ({ id: o.temp!, interaction_id: null, due_date: null, status: 'open', owner: 'me', created_at: o.at, ...(o.fields as { description: string }) }))
  return [...added, ...rows].map((t) => changed(t, 'edit_task', ops, tick))
}

export function withNotes(rows: Interaction[], ops: Op[], spaces: { id: number; name: string; color: string | null }[]): Interaction[] {
  if (!ops.some((o) => o.kind === 'add_note' || o.kind === 'edit_note')) return rows
  const space = (id: unknown) => spaces.find((s) => s.id === id) ?? null
  const added = ops
    .filter((o) => o.kind === 'add_note' && HELD.includes(o.state) && !(o.target && rows.some((r) => r.id === o.target)))
    .map((o): Interaction => {
      const text = String(o.fields.raw_text)
      const id = (o.fields.initiative_id as number | null) ?? null
      return {
        id: o.temp!, initiative_id: id, initiative: space(id), raw_text: text, date: o.written_on, location: null, summary: text.slice(0, 120), topics: [],
        created_at: o.at, geo_lat: null, geo_lng: null, geo_address: null, maps_url: null, decisions: [], concerns: [],
      }
    })
  return [...added, ...rows].map((n) =>
    changed(n, 'edit_note', ops, (row, op) => ({ ...row, ...(op.fields as Partial<Interaction>), ...('initiative_id' in op.fields ? { initiative: space(op.fields.initiative_id) } : {}) })),
  )
}

export interface Answer {
  op: string
  status: 'done' | 'busy' | 'conflict' | 'gone' | 'refused' | 'again' | 'unsure'
  id?: number | null
  now?: Record<string, unknown>
  message?: string
}

/** The queue after the server's answers. Nothing leaves it except what was carried out. */
export function settle(ops: Op[], answers: Answer[]): Op[] {
  const made = new Map(answers.filter((a) => a.id && a.status === 'done').map((a) => [a.op, a.id!]))
  return ops.map((op) => {
    const a = answers.find((x) => x.op === op.id)
    if (op.target_op && made.has(op.target_op)) op = { ...op, target: made.get(op.target_op), target_op: undefined } // what it changes has its real id now
    if (!a || a.status === 'busy') return op
    if (a.status === 'done' || a.status === 'again') return { ...op, state: 'sent', ...(a.id && !op.target ? { target: a.id } : {}) }
    return { ...op, state: a.status, now: a.now, message: a.message }
  })
}

/** What to send next, in the order it was done: a message goes alone, other changes together. A change to something that is still
 *  waiting for the person (its own add was refused, say) is sent too; the server answers that it isn't there. */
export function nextBatch(ops: Op[], most = 20): Op[] {
  const waiting = ops.filter((o) => o.state === 'waiting')
  if (!waiting.length) return []
  if (waiting[0].kind === 'message') return [waiting[0]]
  const end = waiting.findIndex((o) => o.kind === 'message')
  return waiting.slice(0, Math.min(most, end < 0 ? waiting.length : end))
}

/** Is it a question? One typed offline is answered from what is on the phone; anything else is kept to be sorted later. */
export function looksLikeQuestion(text: string): boolean {
  const t = text.trim().toLowerCase()
  return /\?\s*$/.test(t) || (!t.includes('\n') && /^(what|when|where|who|whom|whose|which|why|how|is|are|was|were|do i|does|did|show me|find my|kab|kahan|kaun)\b/.test(t))
}
