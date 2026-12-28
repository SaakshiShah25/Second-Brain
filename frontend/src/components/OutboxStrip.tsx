import { useState } from 'react'
import { CloudUpload, TriangleAlert } from 'lucide-react'
import { useInitiatives } from '../api/initiatives'
import { useConnection } from '../lib/connection'
import { shortDate, timeLabel } from '../lib/dates'
import { dropOp, sendAgain, useOutbox } from '../lib/outbox'
import type { Op } from '../lib/outboxRules'
import Button from './Button'
import Sheet from './Sheet'

const NAMES: Record<string, string> = {
  description: 'Words', due_date: 'Date', due_time: 'Time', remind_on: 'Reminder day', remind_time: 'Reminder time', remind_before: 'Remind before', remind_email: 'Also by email', repeat: 'Repeats',
  detail: 'Detail', priority: 'Priority', initiative_id: 'Space', list_id: 'List', status: 'Done', raw_text: 'Text', summary: 'Summary', decisions: 'Decisions', concerns: 'Concerns',
}

// Under the connection strip: what is still only on this phone, and what needs the person.
export default function OutboxStrip() {
  const ops = useOutbox()
  const { offline, unreachable } = useConnection()
  const [open, setOpen] = useState(false)
  const waiting = ops.filter((o) => o.state === 'waiting')
  const stuck = ops.filter((o) => o.state !== 'waiting' && o.state !== 'sent')
  if (!waiting.length && !stuck.length) return null
  // For the second it takes with a connection, nothing is shown.
  if (!stuck.length && !offline && !unreachable && waiting.every((o) => Date.now() - Date.parse(o.at) < 10_000)) return null
  const n = stuck.length || waiting.length
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`pressable flex flex-shrink-0 items-center justify-center gap-2 border-b border-border px-4 py-2 text-[0.8125rem] font-medium ${stuck.length ? 'bg-accent-soft text-accent' : 'bg-bg-elevated text-text-muted'}`}>
        {stuck.length ? <TriangleAlert size={15} strokeWidth={2.2} /> : <CloudUpload size={15} strokeWidth={2.2} />}
        {stuck.length ? `${n} ${n === 1 ? 'change needs' : 'changes need'} you` : `${n} ${n === 1 ? 'thing' : 'things'} on this phone, waiting to be sent`}
      </button>
      {open && (
        <Sheet onClose={() => setOpen(false)} title={stuck.length ? 'Needs you' : 'Waiting to be sent'} tall>
          <ul className="flex flex-col gap-3">
            {[...stuck, ...waiting].map((op) => (
              <Row key={op.id} op={op} />
            ))}
          </ul>
        </Sheet>
      )}
    </>
  )
}

const WHAT: Record<Op['kind'], string> = { add_task: 'New to-do', add_note: 'New note', edit_task: 'Changed to-do', edit_note: 'Changed note', message: 'Written in the box' }

function Row({ op }: { op: Op }) {
  const { data: spaces = [] } = useInitiatives()
  const [busy, setBusy] = useState(false)
  const act = (work: () => Promise<unknown>) => async () => {
    setBusy(true)
    await work().finally(() => setBusy(false))
  }
  const say = (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return 'nothing'
    if (field === 'initiative_id') return spaces.find((s) => s.id === v)?.name ?? 'another space'
    if (field === 'status') return v === 'done' ? 'yes' : 'no'
    if (field.endsWith('_time')) return timeLabel(String(v))
    if (field === 'due_date' || field === 'remind_on') return shortDate(String(v))
    return Array.isArray(v) ? v.join('; ') : String(v)
  }
  return (
    <li className="rounded-2xl border border-border p-3.5">
      <p className="text-[0.75rem] text-text-faint">{WHAT[op.kind]} · {shortDate(op.written_on)}</p>
      <p className="mt-0.5 line-clamp-4 text-[0.9375rem] whitespace-pre-wrap">{op.label}</p>
      {op.state === 'conflict' && (
        <>
          <p className="mt-2 text-[0.8125rem] text-text-muted">This was also changed somewhere else meanwhile.</p>
          <dl className="mt-1.5 flex flex-col gap-1.5 text-[0.8125rem]">
            {Object.entries(op.now ?? {}).map(([field, now]) => (
              <div key={field} className="rounded-xl bg-bg-elevated p-2.5">
                <dt className="font-medium">{NAMES[field] ?? field}</dt>
                <dd className="mt-0.5">On this phone: {say(field, op.fields[field])}</dd>
                <dd className="mt-0.5">Now saved: {say(field, now)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {op.state === 'gone' && <p className="mt-2 text-[0.8125rem] text-text-muted">It was deleted somewhere else, so this change has nowhere to go.</p>}
      {op.state === 'unsure' && <p className="mt-2 text-[0.8125rem] text-text-muted">The connection dropped while this was being sorted. Look whether it is there; if it isn’t, send it again.</p>}
      {op.state === 'refused' && <p className="mt-2 text-[0.8125rem] text-text-muted">{op.message || 'It could not be saved.'}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {op.state === 'conflict' && <Button size="sm" variant="primary" disabled={busy} onClick={act(() => sendAgain(op.id))}>Use this phone’s</Button>}
        {(op.state === 'refused' || op.state === 'unsure') && <Button size="sm" variant="primary" disabled={busy} onClick={act(() => sendAgain(op.id))}>Send again</Button>}
        <Button size="sm" disabled={busy} onClick={act(() => dropOp(op.id))}>
          {op.state === 'conflict' ? 'Keep what is saved' : op.state === 'unsure' ? 'It is there' : op.state === 'waiting' ? 'Don’t send' : 'Remove'}
        </Button>
      </div>
    </li>
  )
}
