import { useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useNavigate } from 'react-router-dom'
import { Check, Flag } from 'lucide-react'
import { useTasks, useUpdateTaskStatus } from '../../api/tasks'
import type { AnswerSource, CaptureSavedResult, ChatMessage } from '../../api/types'
import { friendlyDate } from '../../lib/dates'
import CopyButton from '../CopyButton'
import DocumentPicks from '../documents/DocumentPicks'
import LinkCard from '../LinkCard'
import { useOpenSpace } from '../../lib/useOpenSpace'
import CaptureReply from './CaptureReply'
import PrivateMatches from './PrivateMatches'
import { useConnection } from '../../lib/connection'
import { hue, KINDS } from '../../lib/kinds'
import { useOutbox } from '../../lib/outbox'

const SOURCE_KIND = { note: 'note', task: 'todo', person: 'person', document: 'document' } as const


// Where a tap on a source chip goes: a list entry or a note opens in its own space (Lists / Notes part), where it is stored;
// a to-do opens its sheet (Today), whichever space it is in.
export function Sources({ sources }: { sources: AnswerSource[] }) {
  const navigate = useNavigate()
  const openSpace = useOpenSpace()
  const go = (s: AnswerSource) => {
    if (s.kind === 'document') return navigate(`/documents?open=${s.id}`)
    if (s.kind === 'person') return navigate(`/people/${s.id}`)
    if (s.kind === 'task' && s.in_list && s.space_id !== undefined) return openSpace(s.space_id ?? null, 'lists')
    if (s.kind === 'task') return navigate(`/today?open=${s.id}`)
    if (s.space_id !== undefined) return openSpace(s.space_id ?? null, 'notes')
    navigate('/notes')
  }
  // A to-do in an answer can be ticked right here, without leaving the conversation.
  const { data } = useTasks('all')
  const setStatus = useUpdateTaskStatus()
  const todo = (s: AnswerSource) => (s.kind === 'task' && !s.in_list ? data?.tasks.find((t) => t.id === s.id) : undefined)
  return (
    <div className="no-scrollbar -mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4">
      {sources.map((s) => {
        const { icon: Icon, color } = KINDS[SOURCE_KIND[s.kind] ?? 'note']
        const label = s.kind === 'task' ? s.title.replace(/^Task · /, '') : s.title.replace(/^(Note|Follow-up) · /, '')
        const task = todo(s)
        if (task) {
          const done = task.status === 'done'
          return (
            <span key={s.ref} className="flex h-9 max-w-72 flex-shrink-0 items-center rounded-full border border-border bg-bg-card pr-3 text-xs">
              <button
                type="button"
                aria-label={done ? `${label}: done, tap to reopen` : `Mark ${label} done`}
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate({ taskId: task.id, status: done ? 'open' : 'done', repeats: !!task.repeat })}
                className="pressable flex h-9 w-9 flex-shrink-0 items-center justify-center"
              >
                <span className={`flex h-[1.125rem] w-[1.125rem] items-center justify-center rounded-full border-[1.5px] ${done ? 'border-accent bg-accent text-accent-contrast' : 'border-text-faint'}`}>
                  {done && <Check size={11} strokeWidth={3} />}
                </span>
              </button>
              <button type="button" onClick={() => go(s)} className={`pressable min-w-0 truncate py-2 ${done ? 'text-text-faint line-through' : 'text-text-muted'}`}>
                {label}
              </button>
            </span>
          )
        }
        return (
          <button
            key={s.ref}
            type="button"
            onClick={() => go(s)}
            className="pressable flex h-8 max-w-56 flex-shrink-0 items-center gap-1.5 rounded-full border border-border bg-bg-card px-2.5 text-xs text-text-muted"
          >
            <Icon size={14} strokeWidth={2.1} className="flex-shrink-0" style={{ color: hue(color) }} />
            <span className="truncate">
              {s.kind === 'note' && s.date ? `${friendlyDate(s.date)} · ` : ''}
              {label}
            </span>
          </button>
        )
      })}
    </div>
  )
}

// "Delete the space Work?" - answered with a button, never by the sentence alone.
function ConfirmButtons({ label, onConfirm, onDecline }: { label: string; onConfirm: () => Promise<void>; onDecline: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="mt-3 flex gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onConfirm()
          } finally {
            setBusy(false)
          }
        }}
        className="pressable h-10 rounded-full border border-border-strong bg-bg-card px-4 text-sm font-medium text-danger disabled:opacity-50"
      >
        {busy ? 'Deleting…' : label}
      </button>
      <button type="button" disabled={busy} onClick={onDecline} className="pressable h-10 rounded-full px-4 text-sm font-medium text-text-muted disabled:opacity-50">
        Keep it
      </button>
    </div>
  )
}

// Written with no internet and not sent yet. When it was taken off the queue ("Don't send"), it says that instead.
function Waiting({ id }: { id: string }) {
  const kept = useOutbox().some((o) => o.id === id)
  const { offline, unreachable } = useConnection()
  return <p role="status" className="mt-1 mr-1 text-[0.75rem] text-text-muted">{!kept ? 'Not sent' : offline || unreachable ? 'Kept on this phone. It saves itself when you’re back online.' : 'Saving…'}</p>
}

export default function ChatBubble({
  message,
  onSaveAsNote,
  onCaptureChange,
  onUndo,
  onReport,
  onConfirm,
  onDecline,
}: {
  message: ChatMessage
  // Only passed for the latest message while nothing is in flight.
  onSaveAsNote?: (text: string) => void
  // The reply to a logged note was edited (category changed or confirmed): the new version to keep.
  onCaptureChange?: (capture: CaptureSavedResult) => void
  // Takes back what a capture saved (only on capture replies that haven't been undone).
  onUndo?: () => Promise<void>
  // "Something wrong with this reply?" - opens the report form for it.
  onReport?: () => void
  // Yes / No on a message that asks before doing something it can't take back (message.confirm).
  onConfirm?: () => Promise<void>
  onDecline?: () => void
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  if (message.role === 'user') {
    // No copy button on your own message - same as every mainstream chat
    // UI; you already have what you typed.
    return (
      <div className="flex flex-col items-end" style={{ animation: 'fade-in 0.2s ease-out' }}>
        <div className="prose-chat max-w-[85%] rounded-[1.25rem] rounded-br-md bg-bg-hover px-4 py-2.5 text-[0.9375rem] leading-relaxed text-text">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
        </div>
        {message.waiting && <Waiting id={message.waiting} />}
      </div>
    )
  }

  // Assistant replies are open text on the page, not a bubble - the way
  // the ChatGPT/Claude mobile apps render them - followed by the sources
  // the answer relied on.
  return (
    <div className="pr-2" style={{ animation: 'fade-in 0.2s ease-out' }}>
      <div ref={bodyRef} className="prose-chat text-[0.9375rem] leading-relaxed text-text">
        {message.capture ? (
          <CaptureReply result={message.capture} onChange={onCaptureChange} undone={message.undone} onUndo={onUndo} />
        ) : (
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
        )}
      </div>
      {message.confirm && onConfirm && onDecline && <ConfirmButtons label={`Delete ${message.confirm.name}`} onConfirm={onConfirm} onDecline={onDecline} />}
      {message.saveAsNote && (
        <button
          type="button"
          disabled={!onSaveAsNote}
          onClick={() => onSaveAsNote?.(message.saveAsNote!)}
          className="pressable mt-3 rounded-full border border-border-strong bg-bg-card px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          Save it as a note instead
        </button>
      )}
      {message.documents && message.documents.groups.length > 0 && <DocumentPicks groups={message.documents.groups} />}
      {message.link && <LinkCard link={message.link} askWhy={!message.link.known} />}
      {message.sources && message.sources.length > 0 && <Sources sources={message.sources} />}
      {message.privateMatches && message.privateMatches.length > 0 && <PrivateMatches found={message.privateMatches} />}
      {!message.status && (
        <div className="-ml-1.5 mt-1 flex items-center gap-1">
          <CopyButton text={message.content} source={bodyRef} />
          {onReport && (
            <button
              type="button"
              onClick={onReport}
              aria-label="Report this reply"
              data-tip="Report this reply"
              className="tip pressable flex h-8 w-8 items-center justify-center rounded-full text-text-faint"
            >
              <Flag size={15} strokeWidth={1.9} />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
