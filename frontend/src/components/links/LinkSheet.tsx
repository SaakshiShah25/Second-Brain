import { useState } from 'react'
import { Check, ExternalLink, Share2, Trash2, X } from 'lucide-react'
import { useEditLink } from '../../api/documents'
import { useInitiatives } from '../../api/initiatives'
import { useDeleteItem, useUpdateTaskStatus } from '../../api/tasks'
import type { Task } from '../../api/types'
import { playerFor } from '../../lib/embed'
import { taskInitiativeId } from '../../lib/taskOptions'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import { Input, Select } from '../fields'
import { linkFacts, LinkPicture } from '../LinkCard'
import Sheet from '../Sheet'

const SHAPE = { video: 'aspect-video w-full', tall: 'mx-auto aspect-[9/16] max-h-[60dvh]', audio: 'h-[152px] w-full' }

// A saved link: play it here when it can be played, say why you kept it, tag it, share it.
export default function LinkSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const link = task.link!
  const player = playerFor(link.url)
  const { data: spaces } = useInitiatives()
  const edit = useEditLink()
  const setStatus = useUpdateTaskStatus()
  const remove = useDeleteItem()
  const [why, setWhy] = useState(task.detail ?? '')
  const [tag, setTag] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [copied, setCopied] = useState(false)
  const tags = link.tags ?? []
  const done = task.status === 'done'

  const setTags = (next: string[]) => edit.mutate({ taskId: task.id, tags: next })
  function addTag() {
    const clean = tag.trim().replace(/^#/, '').slice(0, 30)
    setTag('')
    if (clean && !tags.some((t) => t.toLowerCase() === clean.toLowerCase())) setTags([...tags, clean])
  }
  async function share() {
    try {
      if (navigator.share) return await navigator.share({ title: task.description, text: task.detail ? `${task.description} - ${task.detail}` : task.description, url: link.url })
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
    } catch {
      // closed without sharing
    }
  }
  const close = () => {
    if (why.trim() !== (task.detail ?? '')) edit.mutate({ taskId: task.id, why: why.trim() })
    onClose()
  }

  return (
    <Sheet onClose={close} tall drawer>
      {player ? (
        <iframe
          title={task.description}
          src={player.src}
          className={`${SHAPE[player.shape]} mb-4 rounded-2xl bg-bg-elevated`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation"
          allowFullScreen
        />
      ) : (
        link.image && <LinkPicture src={link.image} className="mb-4 aspect-video w-full rounded-2xl" />
      )}
      <h2 className="text-lg leading-snug font-semibold">{task.description}</h2>
      <p className="mt-1 mb-4 text-[0.875rem] text-text-muted">{linkFacts(link)}</p>
      <div className="mb-5 flex gap-2">
        <a href={link.url} target="_blank" rel="noopener noreferrer" className="pressable flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-accent text-[0.9375rem] font-semibold text-accent-contrast">
          <ExternalLink size={17} strokeWidth={2} /> Open
        </a>
        <Button className="flex-1" onClick={share}>
          <Share2 size={17} strokeWidth={2} /> {copied ? 'Copied' : 'Share'}
        </Button>
      </div>
      <label className="mb-4 block">
        <span className="mb-1.5 block text-[0.875rem] text-text-muted">Why you kept it</span>
        <Input value={why} maxLength={300} placeholder="e.g. Rohan said watch this" onChange={(e) => setWhy(e.target.value)} />
      </label>
      <div className="mb-4">
        <span className="mb-1.5 block text-[0.875rem] text-text-muted">Tags</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((t) => (
            <button key={t} type="button" onClick={() => setTags(tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`} className="pressable flex h-9 items-center gap-1 rounded-full bg-accent-soft pr-2.5 pl-3.5 text-[0.875rem] font-medium text-accent">
              {t} <X size={13} strokeWidth={2.4} />
            </button>
          ))}
          <form
            className="min-w-32 flex-1"
            onSubmit={(e) => {
              e.preventDefault()
              addTag()
            }}
          >
            <Input value={tag} maxLength={31} placeholder="Add a tag" aria-label="Add a tag" enterKeyHint="done" onChange={(e) => setTag(e.target.value)} onBlur={addTag} />
          </form>
        </div>
      </div>
      <label className="mb-5 block">
        <span className="mb-1.5 block text-[0.875rem] text-text-muted">Space</span>
        <Select value={taskInitiativeId(task) ?? ''} onChange={(e) => edit.mutate({ taskId: task.id, space_id: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Others</option>
          {spaces?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </label>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => setStatus.mutate({ taskId: task.id, status: done ? 'open' : 'done' }, { onSuccess: close })}>
          <Check size={17} strokeWidth={2} /> {done ? 'Not done yet' : 'Done with it'}
        </Button>
        <Button variant="danger" aria-label="Delete this link" onClick={() => setConfirm(true)}>
          <Trash2 size={17} strokeWidth={2} />
        </Button>
      </div>
      {confirm && (
        <ConfirmDialog
          title="Delete this link?"
          message={`“${task.description}” will be deleted. This cannot be undone.`}
          confirmLabel="Delete"
          busy={remove.isPending}
          onCancel={() => setConfirm(false)}
          onConfirm={() => remove.mutate(task.id, { onSuccess: onClose, onSettled: () => setConfirm(false) })}
        />
      )}
    </Sheet>
  )
}
