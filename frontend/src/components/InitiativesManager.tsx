import { useState } from 'react'
import { Check, ChevronDown, ChevronUp, Plus, Trash2, X } from 'lucide-react'
import {
  useCreateInitiative,
  useInitiatives,
  useReorderInitiatives,
  useUpdateInitiative,
} from '../api/initiatives'
import { colorForNewInitiative, OFFERED_COLORS } from '../lib/initiativeStyle'
import { spaceHue } from '../lib/kinds'
import Button from './Button'
import DeleteSpaceDialog from './DeleteSpaceDialog'
import { Input } from './fields'
import { sayError } from '../lib/plainWords'
import { SpaceIcon } from './IconTile'

// One row of colours in the same soft tones the icons are drawn in. `auto` is what the space gets if nothing is picked, shown as chosen,
// so there is no separate "automatic" button to understand.
export function ColorPicker({ value, auto = null, onChange }: { value: string | null; auto?: string | null; onChange: (color: string) => void }) {
  const chosen = value ?? auto
  const offered = chosen && !OFFERED_COLORS.some((c) => c.color === chosen) ? [{ color: chosen, name: 'Its own' }, ...OFFERED_COLORS] : OFFERED_COLORS
  return (
    <div role="radiogroup" aria-label="Colour" className="flex max-w-sm justify-between">
      {offered.map((c) => (
        <button
          key={c.color}
          type="button"
          role="radio"
          aria-checked={chosen === c.color}
          aria-label={c.name}
          title={c.name}
          onClick={() => onChange(c.color)}
          className="pressable flex h-11 w-9 items-center justify-center"
        >
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-full text-bg-card ${chosen === c.color ? 'ring-2 ring-text-muted ring-offset-[3px] ring-offset-bg-card' : ''}`}
            style={{ background: spaceHue(c.color) }}
          >
            {chosen === c.color && <Check size={13} strokeWidth={3} />}
          </span>
        </button>
      ))}
    </div>
  )
}

// Initiative CRUD (add/rename/delete) - lives on the Notes page as its
// own tab rather than buried in Settings, since initiatives are exactly
// the spaces the Notes page's own filter chips use. Settings is for
// config you set up once and forget; this is something the user is
// expected to come back to regularly as their notes evolve.
export default function InitiativesManager() {
  const { data: initiatives } = useInitiatives()
  const createInitiative = useCreateInitiative()
  const updateInitiative = useUpdateInitiative()
  const reorder = useReorderInitiatives()

  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<number | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [renameColor, setRenameColor] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)

  const deleting = initiatives?.find((i) => i.id === confirmDeleteId)

  function startRename(id: number, currentName: string, currentColor: string | null) {
    setRenamingId(id)
    setRenameDraft(currentName)
    setRenameColor(currentColor)
  }

  function moveInitiative(from: number, to: number) {
    if (!initiatives) return
    const ids = initiatives.map((x) => x.id)
    ;[ids[from], ids[to]] = [ids[to], ids[from]]
    reorder.mutate(ids)
  }

  function saveRename(id: number) {
    const name = renameDraft.trim()
    if (name) updateInitiative.mutate({ id, fields: { name, color: renameColor } })
    setRenamingId(null)
  }

  return (
    <div>
      <p className="mb-3 px-1 text-[0.9375rem] leading-relaxed text-text-muted">
        Your own spaces — Job, Fitness, Personal, anything. New notes are sorted into them automatically. Use the arrows to put them in the order you like.
      </p>

      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card empty:hidden">
        {initiatives?.map((i, index) => {
          return (
            <div key={i.id} className="px-4 py-2.5">
              {renamingId === i.id ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <Input
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && saveRename(i.id)}
                      className="flex-1"
                    />
                    <Button onClick={() => saveRename(i.id)} disabled={updateInitiative.isPending}>
                      <Check size={14} strokeWidth={1.6} />
                    </Button>
                    <Button onClick={() => setRenamingId(null)}>
                      <X size={14} strokeWidth={1.6} />
                    </Button>
                  </div>
                  <ColorPicker value={renameColor} onChange={setRenameColor} />
                </div>
              ) : (
                <div className="flex min-h-10 items-center gap-3">
                  <SpaceIcon space={i} size="sm" />
                  <button
                    type="button"
                    onClick={() => startRename(i.id, i.name, i.color)}
                    className="pressable flex-1 truncate py-1 text-left text-base text-text"
                    title="Click to rename or change color"
                  >
                    {i.name}
                  </button>
                  {/* Move up / down - the chip row and Notes follow this order. */}
                  <div className="flex flex-shrink-0 items-center">
                    {([-1, 1] as const).map((step) => {
                      const target = index + step
                      const Icon = step < 0 ? ChevronUp : ChevronDown
                      return (
                        <button
                          key={step}
                          type="button"
                          disabled={target < 0 || target >= initiatives.length}
                          onClick={() => moveInitiative(index, target)}
                          aria-label={`Move ${i.name} ${step < 0 ? 'up' : 'down'}`}
                          className="pressable flex h-10 w-9 items-center justify-center rounded-full text-text-muted disabled:opacity-25"
                        >
                          <Icon size={18} strokeWidth={2} />
                        </button>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(i.id)}
                    aria-label={`Delete ${i.name}`}
                    className="pressable flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-text-faint"
                    title="Delete initiative"
                  >
                    <Trash2 size={15} strokeWidth={1.6} />
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          const name = newName.trim()
          if (!name) return
          createInitiative.mutate(
            { name, color: newColor ?? undefined },
            { onSuccess: () => { setNewName(''); setNewColor(null) } },
          )
        }}
        className="mt-4 flex flex-col gap-2.5"
      >
        <div className="flex gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New initiative…"
            className="flex-1"
          />
          <Button type="submit" variant="primary" className="!h-auto aspect-square" disabled={!newName.trim() || createInitiative.isPending} aria-label="Add initiative">
            <Plus size={20} strokeWidth={2} />
          </Button>
        </div>
        {newName.trim() && <ColorPicker value={newColor} auto={colorForNewInitiative(newName.trim(), initiatives ?? [])} onChange={setNewColor} />}
      </form>
      {createInitiative.isError && (
        <p className="mt-2 text-xs text-danger">
          {sayError(createInitiative.error, 'Could not add that.')}
        </p>
      )}

      {deleting && <DeleteSpaceDialog space={deleting} onClose={() => setConfirmDeleteId(null)} />}
    </div>
  )
}
