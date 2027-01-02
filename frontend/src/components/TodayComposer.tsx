import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useChat } from '../api/chat'
import { ApiError } from '../api/client'
import { useInitiatives } from '../api/initiatives'
import type { CaptureSavedResult, ChatResult, Initiative } from '../api/types'
import { isOffline } from '../lib/connection'
import { canQueue, makeOp, onSorted, queue, type Sorted } from '../lib/outbox'
import { sayError } from '../lib/plainWords'
import { wentWell } from '../lib/wentWell'
import { useInitiativeFilter } from '../lib/initiativeFilter'
import { getInitiativeStyle } from '../lib/initiativeStyle'
import { splitLeadingMention } from '../lib/mention'
import { showError } from '../lib/errorDialog'
import { deleteCapture } from '../lib/undoCapture'
import { useVoiceInput } from '../lib/useVoiceInput'
import CaptureReply from './chat/CaptureReply'
import ChatInput, { type ChatInputHandle } from './chat/ChatInput'

// How long the "saved" card stays before it tidies itself away (the lists above already show the result).
const CARD_SECONDS = 10

// "Adding to Fitness" / "Adding to Work · instead of Fitness ✕" / "Space: Confía picks" - shown while something is typed, so
// the space it will land in is never a surprise (a chip chosen below is the default; @ or the picker overrides it once).
function TargetLabel({ target, instead, onClear }: { target: Initiative | null; instead: string | null; onClear?: () => void }) {
  const style = target ? getInitiativeStyle(target) : null
  return (
    <p className="-mb-0.5 flex items-center gap-1.5 px-1 text-[0.8125rem] text-text-muted" aria-live="polite">
      {target ? (
        <>
          {style && <style.Icon size={13} strokeWidth={2.2} style={{ color: style.color }} className="flex-shrink-0" />}
          <span className="min-w-0 truncate">
            Adding to <span className="font-semibold text-text">{target.name}</span>
            {target.privacy === 'private' && ' · no AI reads it'}
            {instead && <span className="text-text-muted"> · instead of {instead}</span>}
          </span>
          {onClear && (
            <button type="button" onClick={onClear} aria-label="Use the space chosen below instead" className="pressable -my-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-text-faint">
              <X size={13} strokeWidth={2.2} />
            </button>
          )}
        </>
      ) : (
        <span>Space: automatic - MyConfía picks the best fit</span>
      )}
    </p>
  )
}

// The strip over the saved card: a check that pops in, which space it went to, a way to see it, and a way to close it.
function AddedStrip({ result, onShow, onClose }: { result: CaptureSavedResult; onShow?: (ids: number[]) => void; onClose: () => void }) {
  const ids = result.parts.flatMap((p) => p.tasks_created.map((t) => t.id))
  const names = [...new Set(result.parts.map((p) => p.initiative_name ?? 'Others'))]
  const where = names.length <= 2 ? names.join(' and ') : `${names.length} spaces`
  const what = ids.length > 0 ? 'Added' : 'Saved'
  // One space: the strip wears that space's colour, the same one as the "Space: ..." heading in the card under it,
  // so the two read as one thing. Several spaces: neutral green.
  const { data: initiatives = [] } = useInitiatives()
  const spaceIds = [...new Set(result.parts.map((p) => p.initiative_id))]
  const style = spaceIds.length === 1 ? getInitiativeStyle(initiatives.find((i) => i.id === spaceIds[0])) : null
  const color = spaceIds.length === 1 ? style?.color ?? '#78716c' : 'var(--color-success)'
  return (
    <div
      className="mb-1.5 flex items-center gap-2.5 rounded-2xl border py-1.5 pr-1.5 pl-2.5"
      style={{ background: `color-mix(in srgb, ${color} 12%, var(--color-bg-card))`, borderColor: `color-mix(in srgb, ${color} 30%, transparent)` }}
    >
      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-bg-card" style={{ animation: 'task-pop 0.35s ease-out', background: color }}>
        <Check size={14} strokeWidth={3} />
      </span>
      <p className="flex min-w-0 flex-1 items-center gap-1.5 text-[0.9375rem]">
        <span className="flex-shrink-0 text-text-muted">{what} to</span>
        {style && <style.Icon size={15} strokeWidth={2.4} className="flex-shrink-0" style={{ color }} />}
        <span className="truncate font-bold" style={{ color }}>{where}</span>
      </p>
      {ids.length > 0 && onShow && (
        <button type="button" onClick={() => {
            onShow(ids)
            onClose() // the row is in view now, so the card has done its job
          }} className="pressable flex-shrink-0 rounded-full bg-bg px-3 py-1 text-[0.8125rem] font-semibold" style={{ color }}>
          Show
        </button>
      )}
      <button type="button" onClick={onClose} aria-label="Close" className="pressable flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-text-muted">
        <X size={16} strokeWidth={2.2} />
      </button>
    </div>
  )
}

// The Today screen's box: the same input as Home (type, or tap the mic), but it only ever SAVES - whatever is typed
// or said becomes tasks and notes, and a question is never answered here (the server points it to Home). After a
// save, a small card shows exactly what was filed, with Change and Undo; the lists above refresh themselves.
export default function TodayComposer({ onAdded, onShow }: { onAdded?: (taskIds: number[]) => void; onShow?: (taskIds: number[]) => void }) {
  const queryClient = useQueryClient()
  const { data: initiatives = [] } = useInitiatives()
  const chat = useChat()
  const inputRef = useRef<ChatInputHandle>(null)
  const [text, setText] = useState('')
  const [spaceId, setSpaceId] = useState<number | null>(null)
  // The space chosen on the chips under the box: what you add here belongs to it, unless you pick another for this note.
  const [focus] = useInitiativeFilter('today')
  const focusSpace = typeof focus === 'number' && focus > 0 ? initiatives.find((i) => i.id === focus) ?? null : null
  const [sending, setSending] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [saved, setSaved] = useState<{ capture: CaptureSavedResult; undone: boolean } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sendingTo, setSendingTo] = useState<string | null>(null)
  const confirmRef = useRef<HTMLDivElement>(null)

  // Where this will go, worked out the same way send() does, so the label under the box never disagrees with it:
  // "@Work …" typed in the text, else the space picked for this note, else the chip chosen below, else automatic.
  const typedMention = splitLeadingMention(text.trim(), initiatives)
  const picked = spaceId !== null ? initiatives.find((i) => i.id === spaceId) ?? null : null
  const target = typedMention?.rest ? typedMention.space : picked ?? focusSpace
  const instead = target !== null && focusSpace && target.id !== focusSpace.id ? focusSpace.name : null

  const voice = useVoiceInput({
    setText,
    onTranscript: (transcript) => {
      setText(transcript) // to review before it is saved - never saved on its own
      inputRef.current?.focus()
    },
    onBusyChange: setTranscribing,
    spaceId: (picked ?? focusSpace)?.id,
    closed: (picked ?? focusSpace)?.privacy === 'private',
  })

  // The card and any notice tidy themselves away; touching the card (Change, Undo) starts the clock again.
  // A card that is asking something ("which Priya?") waits for the answer instead of tidying itself away.
  useEffect(() => {
    if ((!saved && !notice) || saved?.capture.people?.ask.length) return
    const timer = setTimeout(() => {
      setSaved(null)
      setNotice(null)
    }, CARD_SECONDS * 1000)
    return () => clearTimeout(timer)
  }, [saved, notice])

  useEffect(() => {
    if (!saved && !notice) return
    const away = (e: PointerEvent) => {
      const el = e.target as Element
      // A pop-up opened from the card (Change space) lives outside it; tapping in that is not "outside".
      if (confirmRef.current && !confirmRef.current.contains(el) && !el.closest?.('[role="dialog"]')) {
        setSaved(null)
        setNotice(null)
      }
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [saved, notice])

  // Something kept on this phone while the connection was gone has been saved: shown like any other.
  const sortedRef = useRef<(s: Sorted) => void>(() => {})
  sortedRef.current = ({ op, status, result }) => {
    if (op.chat !== undefined) return
    if (status === 'done' && result) handleResult(result, op.label)
    else if (status === 'again') setNotice('Saved.')
  }
  useEffect(() => onSorted((s) => sortedRef.current(s)), [])

  function showSaved(capture: CaptureSavedResult) {
    onAdded?.(capture.parts.flatMap((p) => p.tasks_created.map((t) => t.id)))
    setNotice(null)
    setSaved({ capture, undone: false })
    wentWell()
  }

  function handleResult(result: ChatResult, sentText: string) {
    if (result.intent === 'capture') {
      showSaved(result)
    } else if (result.intent === 'command') {
      // "Create a list called…": done by the app; say so, and show anything it went on to add.
      for (const what of result.changed) queryClient.invalidateQueries({ queryKey: [what] })
      if (result.capture) showSaved(result.capture)
      else {
        setSaved(null)
        setNotice(result.answer)
      }
    } else {
      // Blocked, or a question (told to ask on Home), or answered after all: a plain message, nothing saved.
      setSaved(null)
      setNotice(result.answer)
      // A question is not lost - it stays in the box to be moved to Home; so does text the AI couldn't handle.
      if (result.intent === 'blocked' && (result.reason === 'question' || result.reason === 'unavailable')) setText((cur) => cur || sentText)
    }
  }

  async function send() {
    let sentText = text.trim()
    let toSpace = spaceId ?? focusSpace?.id ?? null
    // "@Work call the bank" typed out in full: filed straight into that space.
    const mention = splitLeadingMention(sentText, initiatives)
    if (mention) {
      if (!mention.rest) {
        setSpaceId(mention.space.id) // just "@Work": the space is chosen, the note comes next
        setText('')
        return
      }
      sentText = mention.rest
      toSpace = mention.space.id
    }
    if (!sentText || sending) return
    if (isOffline()) {
      if (canQueue()) {
        try {
          await queue(makeOp('message', sentText, { text: sentText, initiative_id: toSpace, save_only: true }))
          setText('')
          setSpaceId(null)
          setNotice("Kept on this phone. It is sorted into to-dos and notes when you're back online. To see a to-do here right away, add it with the + in its space.")
          return
        } catch {
          // no room on the phone: the text stays in the box, as below
        }
      }
      setNotice("You're offline, so that wasn't saved. It's still in the box - save it once you're back online.")
      return
    }
    setSending(true)
    setSendingTo(toSpace !== null ? initiatives.find((i) => i.id === toSpace)?.name ?? null : null)
    setNotice(null)
    setText('')
    const id = crypto.randomUUID()
    try {
      const result = await chat.mutateAsync({ body: { id, text: sentText, history: [], initiativeId: toSpace, saveOnly: true } })
      if (result.intent === 'capture') setSpaceId(null) // the chosen space is for one note, like on Home
      handleResult(result, sentText)
    } catch (err) {
      // The connection dropped, so it may have been saved already: kept under the same id, it is saved once and shown here.
      if (err instanceof ApiError && err.status === 0 && canQueue()) {
        const kept = await queue({ ...makeOp('message', sentText, { text: sentText, initiative_id: toSpace, save_only: true }), id }).then(() => true, () => false)
        if (kept) {
          setSpaceId(null)
          return setNotice('Your connection dropped. This is safe on this phone and saves itself when you’re back online.')
        }
      }
      setNotice(sayError(err))
      showError(err)
      setText((cur) => cur || sentText) // hand the text back for a retry
    } finally {
      setSending(false)
      setSendingTo(null)
    }
  }

  async function undo() {
    if (!saved || saved.undone) return
    await deleteCapture(saved.capture, queryClient)
    setSaved({ ...saved, undone: true })
  }

  return (
    <div className="flex flex-col gap-2.5">
      {sending && (
        <p role="status" className="added-in flex items-center gap-2 rounded-2xl border border-border bg-bg-card px-3.5 py-2.5 text-[0.9375rem] text-text-muted">
          <Loader2 size={16} strokeWidth={2.2} className="animate-spin text-accent" />
          {sendingTo ? `Adding to ${sendingTo}…` : 'Adding…'}
        </p>
      )}
      {(saved || notice) && !sending && (
        <div ref={confirmRef} className="added-in rounded-2xl">
          {saved ? (
            <>
              {/* The answer to "did it work, and where did it go?": said first, in words, before the details. */}
              {!saved.undone && <AddedStrip result={saved.capture} onShow={onShow} onClose={() => setSaved(null)} />}
              <div className="max-h-[36vh] overflow-y-auto rounded-2xl">
                <CaptureReply
                  result={saved.capture}
                  undone={saved.undone}
                  onUndo={undo}
                  onChange={(capture) => setSaved((cur) => (cur ? { ...cur, capture } : cur))}
                />
              </div>
              {saved.undone && (
                <button type="button" onClick={() => setSaved(null)} className="pressable mt-1.5 px-1 text-[0.8125rem] font-medium text-link">
                  Close
                </button>
              )}
            </>
          ) : (
            <div className="relative">
              <p className="rounded-2xl border border-border bg-bg-card px-4 py-3 pr-10 text-[0.9375rem] leading-snug text-text-muted">{notice}</p>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss"
                className="pressable absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full text-text-faint"
              >
                <X size={15} strokeWidth={2} />
              </button>
            </div>
          )}
        </div>
      )}
      {(text.trim() || picked) && <TargetLabel target={target} instead={instead} onClear={picked ? () => setSpaceId(null) : undefined} />}
      <ChatInput
        ref={inputRef}
        value={text}
        onChange={setText}
        onSend={send}
        placeholder={focusSpace ? `Add to ${focusSpace.name}` : 'Add a task or note'}
        compact
        plusOnlyOnLaptop
        disabled={(sending || transcribing) && !voice.isRecording}
        isBusy={sending || transcribing}
        isRecording={voice.isRecording}
        onToggleRecord={voice.isRecording ? voice.stop : voice.start}
        micOff={(picked ?? focusSpace)?.privacy === 'private'}
        isPaused={voice.isPaused}
        onPauseRecord={voice.pause}
        onResumeRecord={voice.resume}
        onCancelRecord={voice.cancel}
        voiceProblem={voice.problem}
        onDismissVoiceProblem={voice.clearProblem}
        initiatives={initiatives}
        selectedInitiativeId={spaceId}
        onSelectInitiative={setSpaceId}
      />
    </div>
  )
}
