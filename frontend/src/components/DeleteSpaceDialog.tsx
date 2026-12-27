import { useDeleteInitiative } from '../api/initiatives'
import type { Initiative } from '../api/types'
import Button from './Button'
import ConfirmDialog from './ConfirmDialog'
import Sheet from './Sheet'

// Deleting a space moves what is in it to Others. AI may read Others, so for a Private space the person chooses.
export default function DeleteSpaceDialog({ space, onClose }: { space: Initiative; onClose: () => void }) {
  const remove = useDeleteInitiative()
  const go = (contents?: 'move' | 'delete') => remove.mutate({ id: space.id, contents }, { onSettled: onClose })
  if (space.privacy !== 'private')
    return (
      <ConfirmDialog
        title={`Delete “${space.name}”?`}
        message="Its notes, to-dos and lists are not deleted - they move to Others. The space itself can’t be brought back."
        confirmLabel="Delete space"
        busy={remove.isPending}
        busyLabel="Deleting…"
        onConfirm={() => go()}
        onCancel={onClose}
      />
    )
  return (
    <Sheet onClose={remove.isPending ? undefined : onClose}>
      <h3 className="mb-1.5 text-lg font-semibold tracking-tight">Delete “{space.name}”?</h3>
      <p className="mb-6 text-[0.9375rem] leading-relaxed text-text-muted">This space is Private. If you keep what is in it, it moves to Others, and AI may read it there. Neither can be undone.</p>
      <div className="flex flex-col gap-2">
        <Button size="lg" block disabled={remove.isPending} onClick={() => go('delete')} className="!border-transparent !bg-danger !text-white">
          Delete it and everything in it
        </Button>
        <Button size="lg" block disabled={remove.isPending} onClick={() => go('move')}>
          Delete it, move the rest to Others
        </Button>
        <Button size="lg" block variant="ghost" disabled={remove.isPending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  )
}
