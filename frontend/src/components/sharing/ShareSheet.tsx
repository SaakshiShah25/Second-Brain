import { useState } from 'react'
import { Link2, Share2, UserPlus, X } from 'lucide-react'
import { useCancelInvite, useInvite, useRemoveMember, useSetRole, useShareSettings, type Member, type Role } from '../../api/sharing'
import { friendlyDate, isoLocal, midSentence } from '../../lib/dates'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import CopyButton from '../CopyButton'
import Segmented from '../Segmented'
import Sheet from '../Sheet'
import { toast } from '../Toast'

const ROLES: { value: Role; label: string }[] = [
  { value: 'edit', label: 'Can add and edit' },
  { value: 'view', label: 'Can only look' },
]
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

// The owner's side of sharing a space: what people in it will see, a link for each person, and who is in.
export default function ShareSheet({ spaceId, spaceName, onClose }: { spaceId: number; spaceName: string; onClose: () => void }) {
  const { data, isError, refetch } = useShareSettings(spaceId)
  const invite = useInvite(spaceId)
  const cancel = useCancelInvite(spaceId)
  const setRole = useSetRole(spaceId)
  const remove = useRemoveMember(spaceId)
  const [role, setNewRole] = useState<Role>('edit')
  const [link, setLink] = useState<{ url: string; days: number } | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const failed = (e: unknown) => toast(e instanceof Error ? e.message : "That didn't work. Please try again.")

  function send(url: string) {
    const text = `Join “${spaceName}” on MyConfía`
    if (navigator.share) void navigator.share({ title: text, text, url }).catch(() => undefined)
    else void navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => toast('Copy the link from the box'))
  }

  const seen = data?.seen
  return (
    <>
      <Sheet onClose={onClose} title={`Share “${spaceName}”`} drawer>
        {!data ? (
          <div className="py-6 text-center text-[0.9375rem] text-text-muted">
            {isError ? <><p className="mb-3">Couldn’t load this.</p><Button size="sm" onClick={() => refetch()}>Try again</Button></> : 'Loading…'}
          </div>
        ) : (
          <>
            <div className="mb-4 rounded-2xl bg-bg-elevated p-3.5 text-[0.875rem] leading-relaxed">
              <p>
                <span className="font-semibold">Everyone in it will see {count(seen!.notes, 'note')}, {seen!.todos === 1 ? '1 to-do' : `${seen!.todos} to-dos and list entries`} and {count(seen!.documents, 'document')}</span>, including the ones from before they joined.
              </p>
              <p className="mt-1.5 text-text-muted">
                They never see your other spaces, or what you have saved about people.
                {seen!.hidden_documents > 0 && ` ${count(seen!.hidden_documents, 'locked or Drive document')} here ${seen!.hidden_documents === 1 ? 'stays' : 'stay'} yours alone.`}
              </p>
            </div>

            {link ? (
              <div className="mb-5 rounded-2xl border border-accent/40 bg-accent-soft p-3.5">
                <div className="flex items-center gap-2 rounded-xl border border-border bg-bg-card py-1 pr-1 pl-3">
                  <span className="min-w-0 flex-1 truncate text-[0.875rem] select-all">{link.url}</span>
                  <CopyButton text={link.url} />
                </div>
                <p className="mt-2 text-[0.8125rem] leading-relaxed text-text-muted">For one person, for {link.days} days. Whoever opens it first gets in, so send it to them directly.</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="primary" className="flex-1" onClick={() => send(link.url)}><Share2 size={16} strokeWidth={2.2} /> Send link</Button>
                  <Button className="flex-1" onClick={() => setLink(null)}>Invite another</Button>
                </div>
              </div>
            ) : (
              <div className="mb-5">
                <Segmented value={role} onChange={setNewRole} options={ROLES} className="mb-3" />
                <Button variant="primary" size="lg" block disabled={invite.isPending} onClick={() => invite.mutate(role, { onSuccess: (r) => setLink({ url: r.link, days: r.days }), onError: failed })}>
                  <UserPlus size={18} strokeWidth={2.2} /> {invite.isPending ? 'Making a link…' : 'Make an invite link'}
                </Button>
              </div>
            )}

            {data.members.length > 0 && (
              <section className="mb-5">
                <h3 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">In this space</h3>
                <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                  {data.members.map((m) => (
                    <div key={m.id} className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.9375rem] font-medium">{m.name}</span>
                          <span className="block truncate text-[0.8125rem] text-text-muted">{m.email}</span>
                        </span>
                        <select
                          value={m.role}
                          aria-label={`What ${m.name} may do`}
                          disabled={setRole.isPending}
                          onChange={(e) => setRole.mutate({ id: m.id, role: e.target.value as Role }, { onError: failed })}
                          className="rounded-lg border border-border-strong bg-bg-card px-2 py-1.5 text-base lg:text-[0.875rem]"
                        >
                          <option value="edit">Can edit</option>
                          <option value="view">Can look</option>
                        </select>
                        <button type="button" onClick={() => setRemoving(m)} aria-label={`Remove ${m.name}`} className="pressable -mr-2 flex h-9 w-9 items-center justify-center rounded-full text-text-faint">
                          <X size={18} strokeWidth={2} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {data.invites.length > 0 && (
              <section>
                <h3 className="mb-2 px-1 text-[0.8125rem] font-semibold uppercase tracking-wide text-text-faint">Links nobody has used yet</h3>
                <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg-card">
                  {data.invites.map((i) => (
                    <div key={i.id} className="flex items-center gap-3 px-4 py-2.5 text-[0.875rem]">
                      <Link2 size={16} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
                      <span className="min-w-0 flex-1 text-text-muted">{i.role === 'edit' ? 'Can edit' : 'Can look'} · until {midSentence(friendlyDate(isoLocal(new Date(i.expires_at))))}</span>
                      <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(i.id, { onError: failed })} className="pressable text-[0.875rem] font-medium text-danger">Cancel</button>
                    </div>
                  ))}
                </div>
              </section>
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
    </>
  )
}
