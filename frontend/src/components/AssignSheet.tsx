import { useState } from 'react'
import { Check, UserPlus } from 'lucide-react'
import { useInitiatives } from '../api/initiatives'
import { useAssign, useSharing } from '../api/sharing'
import { useUpdateTaskFields } from '../api/tasks'
import type { Task } from '../api/types'
import { sayError } from '../lib/plainWords'
import { taskInitiativeId } from '../lib/taskOptions'
import Button from './Button'
import { ListGroup } from './ListGroup'
import ShareSheet from './sharing/ShareSheet'
import Sheet from './Sheet'
import { toast } from './Toast'

// Who does this to-do. People come from the spaces that are shared; choosing one from another space moves the to-do there first,
// because someone can only be given what is in a space they are in.
export default function AssignSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const { data: sharing } = useSharing()
  const { data: initiatives = [] } = useInitiatives()
  const assign = useAssign()
  const update = useUpdateTaskFields()
  const [inviting, setInviting] = useState<{ id: number; name: string } | null>(null)
  const here = taskInitiativeId(task)
  const shared = initiatives.filter((i) => sharing?.spaces[i.id]?.length).sort((a, b) => Number(b.id === here) - Number(a.id === here))
  const space = initiatives.find((i) => i.id === here)
  const busy = assign.isPending || update.isPending

  async function give(spaceId: number, who: string | null, name: string) {
    try {
      if (spaceId !== here) await update.mutateAsync({ taskId: task.id, fields: { initiative_id: spaceId } })
      await assign.mutateAsync({ spaceId, taskId: task.id, who })
      toast(who ? `Given to ${name}. The reminder goes to them` : 'Yours again')
      onClose()
    } catch (e) {
      toast(sayError(e, 'Couldn’t save that. Please try again.'))
    }
  }
  const row = (key: string, name: string, on: boolean, run: () => void) => (
    <button key={key} type="button" aria-pressed={on} disabled={busy || on} onClick={run} className="pressable flex min-h-12 w-full items-center justify-between px-4 text-left text-base">
      {name}
      {on && <Check size={18} strokeWidth={2.4} className="text-accent" />}
    </button>
  )

  if (inviting) return <ShareSheet spaceId={inviting.id} spaceName={inviting.name} onClose={() => setInviting(null)} />
  return (
    <Sheet onClose={onClose} title="Who does this?">
      {task.assignee && here && <ListGroup>{row('me', 'Me', false, () => give(here, null, ''))}</ListGroup>}
      {shared.map((s) => (
        <ListGroup key={s.id} title={s.name} footer={s.id === here ? undefined : `Moves the to-do to ${s.name}, where everyone in it can see it.`}>
          {sharing!.spaces[s.id].map((m) => row(m.id, m.name, s.id === here && task.assignee === m.id, () => give(s.id, m.id, m.name)))}
        </ListGroup>
      ))}
      {space && space.privacy !== 'private' ? (
        <Button block onClick={() => setInviting({ id: space.id, name: space.name })}>
          <UserPlus size={17} strokeWidth={2} /> Invite someone to {space.name}
        </Button>
      ) : (
        !shared.length && <p className="text-[0.9375rem] leading-relaxed text-text-muted">{space ? `${space.name} is Private, so nobody is asked into it from here. Move this to-do to another space first.` : 'Put this to-do in a space first. Then you can invite someone to that space and give it to them.'}</p>
      )}
    </Sheet>
  )
}
