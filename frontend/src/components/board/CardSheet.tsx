import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useEditCard, useLogOnCard, useRemoveLog, type BoardCard } from '../../api/boards'
import { useDocuments } from '../../api/documents'
import { useUpdateTaskStatus } from '../../api/tasks'
import { friendlyDate } from '../../lib/dates'
import { useSeenOpen } from '../../lib/useSeenOpen'
import Button from '../Button'
import Celebrate from '../Celebrate'
import DocThumb from '../documents/DocThumb'
import DocumentSheet from '../documents/DocumentSheet'
import UploadSheet from '../documents/UploadSheet'
import { docName } from '../../lib/documentShare'
import { Input } from '../fields'
import ItemRow from '../ItemRow'
import ItemSheet from '../ItemSheet'
import QuickAdd from '../QuickAdd'
import Sheet from '../Sheet'
import type { SpaceStuff } from './BoardView'
import { cardItems, reading, Trend } from './CardFace'

// A card opened in place: tick and add to-dos, or log a reading and see the earlier ones.
export default function CardSheet({ card, space, onClose }: { card: BoardCard; space: SpaceStuff; onClose: () => void }) {
  const setStatus = useUpdateTaskStatus()
  const [taskId, setTaskId] = useState<number | null>(null)
  const items = cardItems(card, space)
  const kept = useSeenOpen(items.map((t) => ({ id: t.id, open: t.status === 'open' }))) // ticked while looking: they stay, with their green tick
  const open = items.filter((t) => t.status === 'open' || kept.has(t.id))
  const task = items.find((t) => t.id === taskId)
  const logged = card.kind === 'habit' || card.kind === 'counter' || card.kind === 'tracker'
  return (
    <Sheet onClose={onClose} title={card.title} tall={!logged}>
      {logged && <LogPart card={card} />}
      {(card.kind === 'todos' || card.kind === 'list') && (
        <QuickAdd listId={card.settings.list_id ?? null} initiativeId={space.spaceId || null} placeholder={card.kind === 'list' ? `Add to ${card.title}` : 'Add a to-do'} />
      )}
      {card.kind === 'documents' && <DocumentsPart space={space} />}
      {!logged && card.kind !== 'countdown' && card.kind !== 'documents' && (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          <Celebrate items={open.map((t) => ({ id: t.id, done: t.status === 'done' }))} />
          {open.map((t) => (
            <ItemRow key={t.id} task={t} compactDate swipe={false} onOpen={(x) => setTaskId(x.id)} onToggle={(x) => setStatus.mutate({ taskId: x.id, status: x.status === 'done' ? 'open' : 'done', repeats: !!x.repeat })} />
          ))}
          {open.length === 0 && <p className="px-4 py-6 text-center text-[0.9375rem] text-text-muted">Nothing here.</p>}
        </div>
      )}
      {card.kind === 'countdown' && <CountdownPart card={card} onClose={onClose} />}
      {task && <ItemSheet task={task} onClose={() => setTaskId(null)} />}
    </Sheet>
  )
}

function DocumentsPart({ space }: { space: SpaceStuff }) {
  const { data } = useDocuments()
  const [openId, setOpenId] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const rows = (data?.documents ?? []).filter((d) => (d.initiative_id ?? 0) === space.spaceId)
  const opened = rows.find((d) => d.id === openId)
  return (
    <>
      <div className="mb-4 divide-y divide-border overflow-hidden rounded-2xl border border-border">
        {rows.map((d) => (
          <button key={d.id} type="button" onClick={() => setOpenId(d.id)} className="pressable flex w-full items-center gap-3 px-3.5 py-2.5 text-left">
            <DocThumb doc={d} className="h-11 w-11 flex-shrink-0 rounded-xl" iconSize={20} />
            <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">{docName(d)}</span>
          </button>
        ))}
        {rows.length === 0 && <p className="px-4 py-6 text-center text-[0.9375rem] text-text-muted">No documents in this space yet.</p>}
      </div>
      <Button variant="primary" block onClick={() => setAdding(true)}>
        <Plus size={18} strokeWidth={2.3} /> Add a document
      </Button>
      {opened && <DocumentSheet doc={opened} onClose={() => setOpenId(null)} />}
      {adding && <UploadSheet spaceId={space.spaceId || null} onClose={() => setAdding(false)} />}
    </>
  )
}

function CountdownPart({ card, onClose }: { card: BoardCard; onClose: () => void }) {
  const edit = useEditCard()
  const [date, setDate] = useState(card.settings.date ?? '')
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (date) edit.mutate({ id: card.id, settings: { date } }, { onSuccess: onClose })
      }}
    >
      <Input type="date" aria-label="The day it counts down to" value={date} onChange={(e) => setDate(e.target.value)} />
      <Button type="submit" variant="primary" disabled={!date || edit.isPending || card.id < 0}>
        Save
      </Button>
    </form>
  )
}

function LogPart({ card }: { card: BoardCard }) {
  const log = useLogOnCard()
  const removeLog = useRemoveLog()
  const fields = card.kind === 'tracker' ? card.settings.fields ?? ['Value'] : card.kind === 'counter' ? [card.settings.unit || 'How many'] : []
  const [values, setValues] = useState<string[]>(fields.map(() => ''))
  const rows = [...(card.log?.last ?? [])].reverse()
  const numbers = values.map((v) => Number(v.replace(',', '.')))
  const ready = values.every((v) => v.trim() !== '') && numbers.every((n) => Number.isFinite(n))
  return (
    <>
      <form
        className="mb-4 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready || log.isPending || (card.kind === 'habit' && card.log?.done_today)) return
          log.mutate({ id: card.id, values: numbers }, { onSuccess: () => setValues(fields.map(() => '')) })
        }}
      >
        {fields.map((f, i) => (
          <label key={f} className="min-w-0 flex-1 text-[0.8125rem] text-text-muted">
            <span className="mb-1 block truncate">{f}</span>
            <Input inputMode="decimal" value={values[i]} onChange={(e) => setValues((v) => v.map((x, k) => (k === i ? e.target.value : x)))} />
          </label>
        ))}
        <Button type="submit" variant="primary" disabled={!ready || log.isPending || (card.kind === 'habit' && card.log?.done_today)}>
          {card.kind === 'habit' ? (card.log?.done_today ? 'Done today' : 'Done') : 'Log'}
        </Button>
      </form>
      <Trend rows={card.log?.last ?? []} height={80} />
      {rows.length > 0 && (
        <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-4 py-2 text-[0.9375rem]">
              <span className="flex-1 font-medium tabular-nums">{card.kind === 'habit' ? 'Done' : reading(r.value, card.settings.unit)}</span>
              <span className="text-[0.8125rem] text-text-faint">{friendlyDate(r.logged_on)}</span>
              <button type="button" aria-label="Remove this entry" disabled={removeLog.isPending} onClick={() => removeLog.mutate(r.id)} className="pressable -mr-2 flex h-9 w-9 items-center justify-center rounded-full text-text-faint">
                <Trash2 size={16} strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[0.8125rem] text-text-faint">You can also say it anywhere: “{card.kind === 'habit' ? `did ${card.title.toLowerCase()}` : `${card.title} ${fields.map((_, i) => (card.kind === 'counter' ? 2 : i ? 85 : 130)).join('/')}`}”.</p>
    </>
  )
}
