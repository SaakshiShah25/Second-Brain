import { useState, type FormEvent } from 'react'
import { LayoutGrid } from 'lucide-react'
import { useCreateInitiative, useInitiatives } from '../api/initiatives'
import { colorForNewInitiative } from '../lib/initiativeStyle'
import { spaceHue } from '../lib/kinds'
import Button from './Button'
import { ColorPicker } from './InitiativesManager'
import IconTile, { SpaceIcon } from './IconTile'
import Sheet from './Sheet'
import { Input } from './fields'

// "New space": a name and (optionally) a color. Spaces are also made automatically from notes; this is the way to
// make one by hand, so it is there to put things in before any note exists.
export default function NewSpaceSheet({ onClose }: { onClose: () => void }) {
  const create = useCreateInitiative()
  const [name, setName] = useState('')
  const [color, setColor] = useState<string | null>(null)
  const [error, setError] = useState('')
  const { data: spaces } = useInitiatives()
  const trimmed = name.trim()
  const auto = colorForNewInitiative(trimmed, spaces ?? [])

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!trimmed) return
    setError('')
    create.mutate(
      { name: trimmed, color: color ?? auto },
      {
        onSuccess: onClose,
        onError: () => setError("Couldn't make that space - it may already exist. Please try another name."),
      },
    )
  }

  return (
    <Sheet onClose={create.isPending ? undefined : onClose} title="New space">
      <form onSubmit={submit}>
        {/* The space as it will look in the list: the icon follows the name, the colour follows the choice. */}
        <div className="flex items-center gap-3">
          {trimmed ? <SpaceIcon space={{ name: trimmed, color: color ?? auto }} size="lg" /> : <IconTile icon={LayoutGrid} size="lg" quiet={!color} color={color ? spaceHue(color) : undefined} />}
          <Input autoFocus value={name} maxLength={60} placeholder="Name, e.g. Fitness" aria-label="Name of the space" enterKeyHint="done" onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="mt-4">
          <ColorPicker value={color} auto={trimmed ? auto : null} onChange={setColor} />
        </div>
        {error && <p className="mt-2 text-[0.8125rem] text-danger">{error}</p>}
        <Button type="submit" variant="primary" block className="mt-4" disabled={create.isPending || !trimmed}>
          {create.isPending ? 'Creating…' : 'Create space'}
        </Button>
      </form>
    </Sheet>
  )
}
