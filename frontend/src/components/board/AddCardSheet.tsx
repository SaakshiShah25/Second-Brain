import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { useAddCard, useDescribeCard, type BoardCard, type CardKind, type NewCard } from '../../api/boards'
import { ApiError } from '../../api/client'
import { fullDate } from '../../lib/dates'
import Button from '../Button'
import { Input } from '../fields'
import Sheet from '../Sheet'
import type { SpaceStuff } from './BoardView'
import { CARD_ICONS } from './CardFace'

const SAY = ['A tracker for Dad’s BP', '8 glasses of water a day', 'Meditate every day', 'Countdown to the trip on 14 February']
const VIEWS: { kind: CardKind; title: string }[] = [
  { kind: 'todos', title: 'To-dos' },
  { kind: 'upcoming', title: 'Coming up' },
  { kind: 'notes', title: 'Notes' },
  { kind: 'people', title: 'People' },
  { kind: 'birthdays', title: 'Birthdays' },
]

function explain(card: NewCard): string {
  const s = card.settings
  switch (card.kind) {
    case 'tracker':
      return `Notes ${(s.fields ?? []).join(' and ').toLowerCase()}${s.unit ? ` in ${s.unit}` : ''} and shows how it changes.`
    case 'counter':
      return `Counts up to ${s.goal} ${s.unit ?? ''} each day.`
    case 'habit':
      return s.days === 'weekdays' ? 'Tick it off every weekday.' : 'Tick it off every day.'
    case 'countdown':
      return `Days left until ${fullDate(s.date)}.`
    case 'question':
      return `Asks “${s.question}” when you tap it.`
    default:
      return 'Shows what is saved in this space.'
  }
}

// Describe a card in words, see it, then add it; or pick one that shows what the space already holds.
export default function AddCardSheet({ space, cards, onClose }: { space: SpaceStuff; cards: BoardCard[]; onClose: () => void }) {
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<NewCard | null>(null)
  const describe = useDescribeCard()
  const add = useAddCard(space.spaceId)
  const problem = describe.error ?? add.error
  const has = (kind: CardKind) => cards.some((c) => c.kind === kind)
  const lists = space.lists.filter((l) => !cards.some((c) => c.kind === 'list' && c.settings.list_id === l.id))
  const save = (card: NewCard) => add.mutate(card, { onSuccess: onClose })
  const see = (words: string) => {
    if (words.trim().length > 1 && !describe.isPending) describe.mutate(words.trim(), { onSuccess: setPreview })
  }
  const PreviewIcon = preview ? CARD_ICONS[preview.kind] : Sparkles
  return (
    <Sheet onClose={onClose} title={`Add a card to ${space.spaceName}`} tall>
      {preview ? (
        <>
          <div className="mb-4 flex items-start gap-3 rounded-2xl border border-border bg-bg-elevated p-4">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <PreviewIcon size={19} strokeWidth={2} />
            </span>
            <div className="min-w-0 flex-1">
              <Input aria-label="Card name" value={preview.title} maxLength={40} onChange={(e) => setPreview({ ...preview, title: e.target.value })} />
              <p className="mt-2 text-[0.875rem] text-text-muted">{explain(preview)}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="primary" block disabled={add.isPending || !preview.title.trim()} onClick={() => save(preview)}>
              {add.isPending ? 'Adding…' : 'Add this card'}
            </Button>
            <Button onClick={() => setPreview(null)}>Change</Button>
          </div>
        </>
      ) : (
        <>
          <form
            className="mb-3 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              see(text)
            }}
          >
            <Input autoFocus value={text} maxLength={300} placeholder="Describe it: a tracker for…" aria-label="Describe a card" onChange={(e) => setText(e.target.value)} />
            <Button type="submit" variant="primary" className="flex-shrink-0 whitespace-nowrap" disabled={text.trim().length < 2 || describe.isPending}>
              {describe.isPending ? '…' : 'See it'}
            </Button>
          </form>
          <div className="mb-5 flex flex-wrap gap-2">
            {SAY.map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => {
                  setText(x)
                  see(x)
                }}
                className="pressable rounded-full border border-border bg-bg-card px-3 py-1.5 text-[0.8125rem] text-text-muted"
              >
                {x}
              </button>
            ))}
          </div>
          <h3 className="mb-2 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">Already in this space</h3>
          <div className="grid grid-cols-2 gap-2">
            {[
              ...VIEWS.filter((v) => !has(v.kind)).map((v) => ({ ...v, settings: {} })),
              ...lists.map((l) => ({ kind: 'list' as const, title: l.name, settings: { list_id: l.id } })),
            ].map((c) => {
              const Icon = CARD_ICONS[c.kind]
              return (
                <button
                  key={`${c.kind}${c.title}`}
                  type="button"
                  disabled={add.isPending}
                  onClick={() => save(c)}
                  className="pressable flex min-h-12 items-center gap-2 rounded-2xl border border-border bg-bg-card px-3 text-left text-[0.9375rem] disabled:opacity-50"
                >
                  <Icon size={17} strokeWidth={2} className="flex-shrink-0 text-accent" />
                  <span className="truncate">{c.title}</span>
                </button>
              )
            })}
          </div>
        </>
      )}
      {problem && <p className="mt-3 text-[0.875rem] text-danger">{problem instanceof ApiError ? problem.message : 'Something went wrong. Please try again.'}</p>}
    </Sheet>
  )
}
