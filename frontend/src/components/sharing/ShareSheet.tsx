import { useState } from 'react'
import { Link2, Share2, UserPlus, X } from 'lucide-react'
import { useCancelInvite, useInvite, useRemoveMember, useSetRole, useShareSettings, useStopSharing, type Member, type Role } from '../../api/sharing'
import { sayError } from '../../lib/plainWords'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import CopyButton from '../CopyButton'
import Segmented from '../Segmented'
import Sheet from '../Sheet'
import { toast } from '../Toast'

const ROLES: { value: Role; label: string }[] = [
  { value: 'edit', label: 'Edit' },
  { value: 'view', label: 'View only' },
]
const roleName = (role: Role) => ROLES.find((r) => r.value === role)!.label
const HEADING = 'mb-2 px-1 text-[0.8125rem] font-semibold text-text-muted'

// The owner's side of sharing a space: a link for each person, who is in, and one button that ends it all.
export default function ShareSheet({ spaceId, spaceName, onClose }: { spaceId: number; spaceName: string; onClose: () => void }) {
  const { data, isError, refetch } = useShareSettings(spaceId)
  const invite = useInvite(spaceId)
  const cancel = useCancelInvite(spaceId)
  const setRole = useSetRole(spaceId)
  const remove = useRemoveMember(spaceId)
  const stop = useStopSharing(spaceId)
  const [role, setNewRole] = useState<Role>('edit')
  const [link, setLink] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const [stopping, setStopping] = useState(false)
  const failed = (e: unknown) => toast(sayError(e))

  function send(url: string) {
    const text = `Join “${spaceName}” on MyConfía`
    if (navigator.share) void navigator.share({ title: text, text, url }).catch(() => undefined)
    else void navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => toast('Copy the link from the box'))
  }

  const shared = !!data && (data.members.length > 0 || data.invites.length > 0)
  return (
    <>
      <Sheet onClose={onClose} title={`Share “${spaceName}”`} drawer>
        {!data ? (
          <div className="py-6 text-center text-[0.9375rem] text-text-muted">
            {isError ? <><p className="mb-3">Couldn’t load this.</p><Button size="sm" onClick={() => refetch()}>Try again</Button></> : 'Loading…'}
          </div>
        ) : (
          <>
            <p className="mb-4 text-[0.9375rem] leading-relaxed text-text-muted">
              They’ll see everything in this space, and whatever you add later.{data.keeps_documents && ' Locked and Drive documents stay yours alone.'}
            </p>

            {link ? (
              <div className="mb-6">
                <div className="flex items-center gap-2 rounded-xl border border-border-strong bg-bg-card py-1 pr-1 pl-3">
                  <span className="min-w-0 flex-1 truncate text-[0.875rem] select-all">{link}</span>
                  <CopyButton text={link} />
                </div>
                <p className="mt-2 px-1 text-[0.8125rem] text-text-muted">Works once, for one person.</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="primary" className="flex-1" onClick={() => send(link)}><Share2 size={16} strokeWidth={2.2} /> Send</Button>
                  <Button className="flex-1" onClick={() => setLink(null)}>New link</Button>
                </div>
              </div>
            ) : (
              <div className="mb-6">
                <Segmented value={role} onChange={setNewRole} options={ROLES} className="mb-3" />
                <Button variant="primary" size="lg" block disabled={invite.isPending} onClick={() => invite.mutate(role, { onSuccess: (r) => setLink(r.link), onError: failed })}>
                  <UserPlus size={18} strokeWidth={2.2} /> {invite.isPending ? 'Making a link…' : 'Invite'}
                </Button>
              </div>
            )}

            {data.members.length > 0 && (
              <section className="mb-5">
                <h3 className={HEADING}>People</h3>
                <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                  {data.members.map((m) => (
                    <div key={m.id} className="flex items-center gap-2 py-2.5 pr-2 pl-4">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.9375rem] font-medium">{m.name}</span>
                        <span className="block truncate text-[0.8125rem] text-text-muted">{m.email}</span>
                      </span>
                      <select
                        value={m.role}
                        aria-label={`What ${m.name} may do`}
                        disabled={setRole.isPending}
                        onChange={(e) => setRole.mutate({ id: m.id, role: e.target.value as Role }, { onError: failed })}
                        className="rounded-lg bg-bg-elevated px-2 py-1.5 text-base lg:text-[0.875rem]"
                      >
                        {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
                      <button type="button" onClick={() => setRemoving(m)} aria-label={`Remove ${m.name}`} className="pressable flex h-9 w-9 items-center justify-center rounded-full text-text-faint">
                        <X size={18} strokeWidth={2} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {data.invites.length > 0 && (
              <section className="mb-5">
                <h3 className={HEADING}>Not joined yet</h3>
                <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                  {data.invites.map((i) => (
                    <div key={i.id} className="flex items-center gap-3 px-4 py-2.5 text-[0.875rem]">
                      <Link2 size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
                      <span className="min-w-0 flex-1 text-text-muted">Link · {roleName(i.role)}</span>
                      <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(i.id, { onSuccess: () => setLink(null), onError: failed })} className="pressable text-[0.875rem] font-medium text-danger">Cancel</button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {shared && (
              <Button variant="danger" size="lg" block onClick={() => setStopping(true)}>Stop sharing</Button>
            )}
          </>
        )}
      </Sheet>
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          message={`${removing.name} can’t open this space any more. What they added stays here, and their to-dos come back to you.`}
          confirmLabel="Remove"
          busy={remove.isPending}
          busyLabel="Removing…"
          onCancel={() => setRemoving(null)}
          onConfirm={() => remove.mutate(removing.id, { onError: failed, onSettled: () => setRemoving(null) })}
        />
      )}
      {stopping && (
        <ConfirmDialog
          title={`Stop sharing “${spaceName}”?`}
          message="Nobody else can open it from now on, and its links stop working. What people added stays here."
          confirmLabel="Stop sharing"
          busy={stop.isPending}
          busyLabel="Stopping…"
          onCancel={() => setStopping(false)}
          onConfirm={() =>
            stop.mutate(undefined, {
              onSuccess: () => {
                setLink(null)
                toast('Only you can see it now')
              },
              onError: failed,
              onSettled: () => setStopping(false),
            })
          }
        />
      )}
    </>
  )
}
