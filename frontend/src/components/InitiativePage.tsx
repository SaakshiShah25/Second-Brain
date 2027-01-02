import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ellipsis, Lock, LockOpen, Pencil, SlidersHorizontal, Trash2, UserPlus, UsersRound } from 'lucide-react'
import { useUpdateInitiative } from '../api/initiatives'
import { useSharing } from '../api/sharing'
import type { Initiative, Interaction, ItemList as ListLabel, Task } from '../api/types'
import { spacePath, type SpacePart } from '../lib/initiativeFilter'
import { useNameHere } from '../lib/useTrail'
import BoardView from './board/BoardView'
import Button from './Button'
import DeleteSpaceDialog from './DeleteSpaceDialog'
import { Input } from './fields'
import InitiativeThings from './InitiativeThings'
import LinksView from './links/LinksView'
import { ListGroup, ListRow } from './ListGroup'
import Sheet from './Sheet'
import ShareSheet from './sharing/ShareSheet'
import SpaceNotes from './SpaceNotes'
import SpacePrivacySheet from './SpacePrivacy'
import { SpaceIcon } from './IconTile'
import TodayIs from './TodayIs'
import TopBar from './TopBar'

const PART: Record<SpacePart, string> = { todos: 'To-dos', notes: 'Notes', lists: 'Lists', links: 'Links' }

interface Props {
  initiative: Initiative | null // null = Others
  notes: Interaction[]
  items?: Task[]
  labels?: ListLabel[] // lists made for this space, shown even while empty
  part: SpacePart | null // which of its parts is open; null = its own page
  at?: number // the one thing in that part to show
}

// One space is one page: its name on one line and its cards. Tapping a card opens all of that kind (every to-do, every note) in the
// same place, with a way back. Everything about the space itself is under "More".
export function InitiativeView({ initiative, notes, items = [], labels = [], part, at }: Props) {
  const navigate = useNavigate()
  const [arranging, setArranging] = useState(false)
  const [sheet, setSheet] = useState<'more' | 'rename' | 'share' | 'privacy' | 'delete' | null>(null)
  const { data: sharing } = useSharing()
  const members = (initiative && sharing?.spaces[initiative.id]) || []
  const spaceName = initiative?.name ?? 'Others'
  const isPrivate = initiative?.privacy === 'private'
  const here = initiative?.id ?? -1
  useNameHere(part ? `${spaceName}: ${PART[part]}` : spaceName)
  const go = (p: SpacePart) => {
    setArranging(false)
    navigate(spacePath(here, p))
  }

  return (
    <div>
      <TopBar backTo={part ? spacePath(here) : '/notes'} backLabel={part ? spaceName : 'All spaces'} title={part ? `${spaceName} / ${PART[part]}` : spaceName} />
      <header className="mb-3 flex min-h-11 items-center gap-1">
        <SpaceIcon space={initiative} size="sm" className="mr-1.5" />
        <div className="min-w-0">
          <div className="flex items-center">
            <h1 className="min-w-0 truncate text-[1.125rem] leading-snug font-semibold">
              {part && (
                <button type="button" onClick={() => navigate(spacePath(here))} className="pressable font-medium text-text-muted">
                  {spaceName}
                </button>
              )}
              {part && <span className="font-medium text-text-muted"> / </span>}
              {part ? PART[part] : spaceName}
            </h1>
            {isPrivate && <Lock size={15} strokeWidth={2.3} aria-label="Private: no AI reads this space" className="ml-1.5 flex-shrink-0 text-text-muted" />}
          </div>
          <TodayIs className="block truncate text-[0.8125rem] leading-snug text-text-muted" />
        </div>
        <span className="flex-1" />
        {members.length > 0 && (
          <button type="button" onClick={() => setSheet('share')} aria-label={`Shared with ${members.map((m) => m.name).join(', ')}`} className="pressable flex h-10 items-center gap-1 rounded-full px-2 text-[0.8125rem] font-medium text-text-muted">
            <UsersRound size={17} strokeWidth={2} /> {members.length + 1}
          </button>
        )}
        <button type="button" onClick={() => setSheet('more')} aria-label="More about this space" className="pressable -mr-2 flex h-11 w-11 items-center justify-center rounded-full text-text-muted">
          <Ellipsis size={22} strokeWidth={2} />
        </button>
      </header>

      {part === null && <BoardView space={{ spaceId: initiative?.id ?? 0, spaceName, notes, items, lists: labels }} arranging={arranging} onArranging={setArranging} onPart={go} />}
      {part === 'notes' && <SpaceNotes initiative={initiative} notes={notes} />}
      {(part === 'todos' || part === 'lists') && <InitiativeThings key={`${part}${at ?? ''}`} at={at} only={part} items={items} labels={labels} spaceId={initiative?.id ?? null} spaceName={spaceName} />}
      {part === 'links' && <LinksView key={at} at={at} spaceId={initiative?.id ?? 0} />}

      {sheet === 'more' && (
        <Sheet onClose={() => setSheet(null)} title={spaceName}>
          <ListGroup>
            {initiative && sharing?.ready && <ListRow icon={UserPlus} label="Share" detail={members.length ? `With ${members.map((m) => m.name).join(', ')}` : 'Invite people, and give them to-dos'} onClick={() => setSheet('share')} />}
            <ListRow
              icon={SlidersHorizontal}
              label="Arrange this page"
              onClick={() => {
                if (part) navigate(spacePath(here))
                setArranging(true)
                setSheet(null)
              }}
            />
            {initiative?.privacy && <ListRow icon={isPrivate ? Lock : LockOpen} label="Privacy" detail={isPrivate ? 'Private: no AI reads this' : 'Smart: AI helps in this space'} onClick={() => setSheet('privacy')} />}
            {initiative && <ListRow icon={Pencil} label="Rename" onClick={() => setSheet('rename')} />}
            {initiative && <ListRow icon={Trash2} danger label="Delete space" onClick={() => setSheet('delete')} />}
          </ListGroup>
        </Sheet>
      )}
      {sheet === 'rename' && initiative && <RenameSheet space={initiative} onClose={() => setSheet(null)} />}
      {sheet === 'privacy' && initiative && <SpacePrivacySheet space={initiative} onClose={() => setSheet(null)} />}
      {sheet === 'share' && initiative && <ShareSheet spaceId={initiative.id} spaceName={spaceName} onClose={() => setSheet(null)} />}
      {sheet === 'delete' && initiative && <DeleteSpaceDialog space={initiative} onClose={() => setSheet(null)} />}
    </div>
  )
}

function RenameSheet({ space, onClose }: { space: Initiative; onClose: () => void }) {
  const update = useUpdateInitiative()
  const [name, setName] = useState(space.name)
  const clean = name.trim()
  return (
    <Sheet onClose={update.isPending ? undefined : onClose} title="Rename space">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!clean || clean === space.name) return onClose()
          update.mutate({ id: space.id, fields: { name: clean } }, { onSuccess: onClose })
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Space name" maxLength={60} enterKeyHint="done" autoFocus />
        <Button type="submit" variant="primary" block className="mt-4" disabled={!clean || update.isPending}>
          {update.isPending ? 'Saving…' : 'Save'}
        </Button>
      </form>
    </Sheet>
  )
}
