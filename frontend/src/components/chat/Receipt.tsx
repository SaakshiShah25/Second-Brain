import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, Undo2 } from 'lucide-react'
import type { CreatedItem } from '../../api/types'
import { itemPath } from '../../lib/items'
import { PRIORITIES } from '../../lib/taskOptions'
import { useOpenSpace } from '../../lib/useOpenSpace'
import ConfirmDialog from '../ConfirmDialog'
import WhenLine from '../WhenLine'

// What a capture just saved as items, one tappable line per item, looking as it will on the to-dos page: a ring in the colour of its
// priority, its words, and under them when it is due and when it reminds you. A tap goes to where it is.
export default function Receipt({ items, spaceId }: { items: CreatedItem[]; spaceId?: number | null }) {
  const navigate = useNavigate()
  const openSpace = useOpenSpace()
  if (items.length === 0) return null
  return (
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-bg">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          // Inside a space's reply a tap goes to that space's tools; elsewhere it opens the item itself.
          onClick={() => (spaceId !== undefined ? openSpace(spaceId, item.list_emoji || item.list_name ? 'lists' : 'todos', item.id) : navigate(itemPath(item.id)))}
          className="pressable flex w-full items-start gap-3 px-3 py-2.5 text-left lg:hover:bg-bg-hover"
        >
          {item.list_emoji ? (
            <span className="w-5 flex-shrink-0 text-center text-[1rem] leading-[1.3125rem]">{item.list_emoji}</span>
          ) : (
            <span className="flex h-[1.3125rem] w-5 flex-shrink-0 items-center justify-center" aria-hidden="true">
              <span
                className="h-[1.125rem] w-[1.125rem] rounded-full border-2 border-text-faint"
                style={item.priority && item.priority !== 'normal' ? { borderColor: PRIORITIES.find((p) => p.value === item.priority)?.color } : undefined}
              />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-[0.9375rem] leading-snug">{item.description}</span>
            {item.list_name && <span className="mt-0.5 block text-[0.8125rem] text-text-muted">{item.list_name}</span>}
            <WhenLine item={item} className="mt-1" />
          </span>
          <ChevronRight size={16} strokeWidth={2} className="mt-[0.1875rem] flex-shrink-0 text-text-faint" />
        </button>
      ))}
    </div>
  )
}

// Takes the whole capture back (its items and any note it made).
export function UndoButton({ what, onUndo }: { what: string; onUndo: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [asking, setAsking] = useState(false)
  async function undo() {
    setBusy(true)
    setFailed(false)
    try {
      await onUndo()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
      setAsking(false)
    }
  }
  return (
    <>
      {asking && (
        <ConfirmDialog
          title="Are you sure?"
          message={`This will delete ${what}. This cannot be undone.`}
          confirmLabel="Yes, undo it"
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={undo}
        />
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => setAsking(true)}
        aria-label={`Undo: delete ${what}`}
        className="pressable flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full bg-accent-soft pr-3.5 pl-3 text-[0.875rem] font-semibold text-accent disabled:opacity-50"
      >
        <Undo2 size={16} strokeWidth={2.3} />
        {busy ? 'Undoing…' : 'Undo'}
      </button>
      {failed && <p className="min-w-0 text-[0.8125rem] leading-tight text-danger">Couldn't undo that - please try again.</p>}
    </>
  )
}
