import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowUp, AtSign, Loader2, MapPin, Mic, MicOff, Pause, Play, Plus, Sparkles, Square, Trash2, X } from 'lucide-react'
import CategoryBubbles from '../CategoryBubbles'
import VoiceAlert from './VoiceAlert'
import type { VoiceProblem } from '../../lib/useVoiceInput'
import Sheet from '../Sheet'
import { ListGroup, ListRow, Toggle } from '../ListGroup'
import type { Initiative } from '../../api/types'
import { activeMention, matchSpaces } from '../../lib/mention'

export interface ChatInputHandle {
  focus: () => void
}

// Kept as a JS constant, not just a max-h class, so the auto-resize
// effect below compares against the exact same number when deciding
// whether the textarea has actually overflowed it.
const MAX_HEIGHT = 140

interface ChatInputProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  placeholder: string
  // An example shown in the empty box (a starter on Home). Typing replaces it; a tap, a swipe along it or Tab puts it in to be sent.
  example?: string | null
  onExampleDone?: () => void
  disabled: boolean
  isBusy: boolean
  onStop?: () => void
  isRecording: boolean
  onToggleRecord: () => void
  // What is written goes to a Private space: a voice note would be turned into words by an AI, so there is no mic.
  micOff?: boolean
  // While recording: pause/resume, and cancel (throw the recording away).
  isPaused?: boolean
  onPauseRecord?: () => void
  onResumeRecord?: () => void
  onCancelRecord?: () => void
  // The last recording failed or had no speech in it: shown as a card above the box until dealt with.
  voiceProblem?: VoiceProblem | null
  onDismissVoiceProblem?: () => void
  // Opt-in device location - undefined `onToggleLocation` hides the option.
  locationAttached?: boolean
  locationLoading?: boolean
  onToggleLocation?: () => void
  // "Add a document or photo" in the + menu.
  onAddDocument?: () => void
  // "Record a meeting" in the + menu.
  onRecordMeeting?: () => void
  // Space (initiative) for the next note: undefined `onSelectInitiative` hides the option.
  initiatives?: Initiative[]
  selectedInitiativeId?: number | null
  onSelectInitiative?: (id: number | null) => void
  // A flatter box (Today's, where the screen is short): smaller buttons and padding.
  compact?: boolean
  // Hide the + button on a phone (the space chips under the box already choose the space); a laptop keeps it.
  plusOnlyOnLaptop?: boolean
}

function formatElapsed(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// One-row composer, the layout every mainstream mobile messaging/AI app
// has converged on (WhatsApp, iMessage, ChatGPT): a "+" for the less
// frequent attachments on the left, the text field in the middle, and a
// single trailing button on the right that is the MIC while the field
// is empty and becomes SEND the moment there's text - so voice stays
// one tap away without a second, separate control eating vertical space.
const ChatInput = forwardRef<ChatInputHandle, ChatInputProps>(function ChatInput(
  {
    value,
    onChange,
    onSend,
    placeholder,
    example = null,
    onExampleDone,
    disabled,
    isBusy,
    onStop,
    isRecording,
    onToggleRecord,
    micOff = false,
    isPaused = false,
    onPauseRecord,
    onResumeRecord,
    onCancelRecord,
    voiceProblem = null,
    onDismissVoiceProblem,
    locationAttached = false,
    locationLoading = false,
    onToggleLocation,
    onAddDocument,
    onRecordMeeting,
    initiatives = [],
    selectedInitiativeId = null,
    onSelectInitiative,
    compact = false,
    plusOnlyOnLaptop = false,
  },
  ref,
) {
  const btn = compact ? 'h-10 w-10' : 'h-11 w-11'
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [elapsed, setElapsed] = useState(0)
  const [attachOpen, setAttachOpen] = useState(false)
  // "@" in the text opens a list of spaces: picking one files the note there directly (no guessing).
  const [caret, setCaret] = useState(0)
  const [highlight, setHighlight] = useState(0)
  const [pickerDismissed, setPickerDismissed] = useState(false)

  useImperativeHandle(ref, () => ({
    focus: () => textareaRef.current?.focus(),
  }))

  // Auto-resize to content, capped at MAX_HEIGHT. useLayoutEffect (not
  // useEffect) so the corrected height is applied before paint - avoids
  // the bar visibly jumping one frame per keystroke. overflowY is only
  // switched to auto once content genuinely exceeds the cap, so a
  // single-line field never shows a reserved scrollbar track.
  const resize = useCallback(() => {
    const el = textareaRef.current
    if (!el) return
    // Empty: one line, always. The placeholder must not be measured - while the page is still laying out (or the
    // font is loading) it can wrap, which left the bar tall and its text misplaced until a refresh or a tap.
    if (!el.value) {
      el.style.height = 'auto'
      el.style.overflowY = 'hidden'
      return
    }
    el.style.height = '0px'
    const overflowing = el.scrollHeight > MAX_HEIGHT
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
    el.style.overflowY = overflowing ? 'auto' : 'hidden'
  }, [])
  useLayoutEffect(resize, [resize, value, isRecording])
  // Measure again whenever the box's width settles or the fonts arrive.
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    let width = el.clientWidth
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      if (el.clientWidth !== width) { // only a change of width matters; our own height changes must not loop
        width = el.clientWidth
        resize()
      }
    }) : null
    ro?.observe(el)
    void document.fonts?.ready.then(resize)
    return () => ro?.disconnect()
  }, [resize, isRecording])

  // The clock only runs while actually recording: time spent paused isn't counted.
  const accumulatedMs = useRef(0)
  const runningSince = useRef<number | null>(null)
  useEffect(() => {
    if (!isRecording) {
      setElapsed(0)
      accumulatedMs.current = 0
      runningSince.current = null
      return
    }
    if (isPaused) {
      if (runningSince.current !== null) {
        accumulatedMs.current += Date.now() - runningSince.current
        runningSince.current = null
      }
      return
    }
    runningSince.current = Date.now()
    const interval = setInterval(
      () => setElapsed(Math.floor((accumulatedMs.current + Date.now() - (runningSince.current ?? Date.now())) / 1000)),
      250,
    )
    return () => clearInterval(interval)
  }, [isRecording, isPaused])

  // Enter inserts a newline on a phone keyboard (where there's no
  // Shift+Enter) - only a hardware keyboard's plain Enter sends.
  const mention = onSelectInitiative && !isRecording && !pickerDismissed ? activeMention(value.slice(0, caret)) : null
  const mentionMatches = mention ? matchSpaces(initiatives, mention.query) : []
  const pickerOpen = mention !== null && mentionMatches.length > 0

  function pickSpace(space: Initiative) {
    if (!mention || !onSelectInitiative) return
    // The "@query" is replaced by nothing: the space is shown as the chip, and the text stays just the note.
    const after = value.slice(caret)
    const before = value.slice(0, mention.start)
    const next = `${before}${before && !/\s$/.test(before) ? ' ' : ''}${after.replace(/^\s+/, '')}`
    onChange(next)
    onSelectInitiative(space.id)
    setHighlight(0)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(before.length, before.length)
      setCaret(before.length)
    })
  }

  // The "@" button in the box: types an "@" at the cursor, which opens the list of spaces (same as typing it).
  function insertAt() {
    const el = textareaRef.current
    if (!el || !onSelectInitiative) return
    const at = el.selectionStart ?? value.length
    const before = value.slice(0, at)
    const lead = before && !/\s$/.test(before) ? ' ' : ''
    onChange(`${before}${lead}@${value.slice(at)}`)
    const pos = before.length + lead.length + 1
    setPickerDismissed(false)
    setHighlight(0)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  const showExample = !!example && !value && !isRecording
  const swipeFrom = useRef<number | null>(null)
  function takeExample() {
    if (!example || value) return
    onChange(example)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      el?.focus()
      el?.setSelectionRange(example.length, example.length)
    })
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (showExample && e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      return takeExample()
    }
    if (showExample && e.key === 'Escape') return onExampleDone?.()
    if (pickerOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const n = mentionMatches.length
        setHighlight((h) => (e.key === 'ArrowDown' ? (h + 1) % n : (h - 1 + n) % n))
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pickSpace(mentionMatches[Math.min(highlight, mentionMatches.length - 1)])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setPickerDismissed(true)
        return
      }
    }
    const coarse = window.matchMedia('(pointer: coarse)').matches
    if (e.key === 'Enter' && !e.shiftKey && !coarse) {
      e.preventDefault()
      onSend()
    }
  }

  const hasText = value.trim().length > 0
  const hasAttachments = Boolean(onToggleLocation || onSelectInitiative)

  let trailing
  if (isBusy && onStop && !isRecording) {
    trailing = (
      <button
        type="button"
        onClick={onStop}
        aria-label="Stop"
        className={`pressable flex ${btn} flex-shrink-0 items-center justify-center rounded-full bg-text text-bg`}
      >
        <Square size={15} strokeWidth={2} fill="currentColor" />
      </button>
    )
  } else if (isRecording) {
    trailing = (
      <button
        type="button"
        onClick={onToggleRecord}
        aria-label="Finish recording"
        className={`pressable flex ${btn} flex-shrink-0 items-center justify-center rounded-full bg-danger text-white`}
      >
        <Square size={15} strokeWidth={2} fill="currentColor" />
      </button>
    )
  } else if (hasText) {
    trailing = (
      <button
        type="button"
        // Pressing Send must not take focus from the text box: the keyboard
        // closing / the layout changing mid-tap is what made the first press
        // miss. The click itself still fires normally.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onSend}
        disabled={disabled}
        aria-label="Send"
        className={`pressable flex ${btn} flex-shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast disabled:opacity-40`}
      >
        <ArrowUp size={20} strokeWidth={2.2} />
      </button>
    )
  } else {
    trailing = micOff ? (
      <span role="img" aria-label="No voice notes here: an AI would have to listen" title="No voice notes here: an AI would have to listen" className={`flex ${btn} flex-shrink-0 items-center justify-center rounded-full text-text-faint`}>
        <MicOff size={20} strokeWidth={2} />
      </span>
    ) : (
      <button
        type="button"
        onClick={onToggleRecord}
        disabled={disabled}
        aria-label="Record a voice note"
        className={`pressable flex ${btn} flex-shrink-0 items-center justify-center rounded-full border border-border-strong bg-bg-card text-accent disabled:opacity-40`}
      >
        <Mic size={20} strokeWidth={2} />
      </button>
    )
  }

  return (
    <>
      {voiceProblem && !isRecording && (
        <VoiceAlert
          problem={voiceProblem}
          onRetry={onToggleRecord}
          onType={() => {
            onDismissVoiceProblem?.()
            textareaRef.current?.focus()
          }}
          onClose={() => onDismissVoiceProblem?.()}
        />
      )}
      {showExample && (
        <div className="mb-1 flex items-center justify-between gap-2 pl-1">
          <p id="example-hint" className="text-[0.8125rem] text-text-muted">
            <span className="lg:hidden">Tap the example to use it, or type your own.</span>
            <span className="hidden lg:inline">Click the example or press Tab to use it, or type your own.</span>
          </p>
          <button type="button" onClick={onExampleDone} aria-label="Remove the example" className="pressable flex h-8 w-9 flex-shrink-0 items-center justify-center rounded-full text-text-muted">
            <X size={16} strokeWidth={2} />
          </button>
        </div>
      )}
      <div className="relative flex items-end gap-2">
        {pickerOpen && (
          <div
            role="listbox"
            aria-label="Spaces"
            className="absolute right-0 bottom-full left-0 z-20 mb-2 max-h-56 overflow-y-auto rounded-2xl border border-border-strong bg-bg-card py-1 shadow-card"
          >
            <p className="px-3.5 pt-1.5 pb-1 text-[0.875rem] font-semibold text-text-muted">File straight into a space</p>
            {mentionMatches.map((space, i) => (
              <button
                key={space.id}
                type="button"
                role="option"
                aria-selected={i === highlight}
                // keeps the text box focused (and the keyboard open) while tapping
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickSpace(space)}
                className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[0.9375rem] text-text ${i === highlight ? 'bg-bg-elevated' : ''}`}
              >
                <AtSign size={15} strokeWidth={2} className="flex-shrink-0 text-text-faint" />
                <span className="min-w-0 flex-1 truncate">{space.name}</span>
              </button>
            ))}
          </div>
        )}
        {isRecording && onCancelRecord && (
          <button
            type="button"
            onClick={onCancelRecord}
            aria-label="Cancel recording"
            title="Cancel - discard this recording"
            className={`pressable flex ${btn} flex-shrink-0 items-center justify-center rounded-full border border-border-strong bg-bg-card text-text-muted`}
          >
            <Trash2 size={20} strokeWidth={2} />
          </button>
        )}
        {hasAttachments && !isRecording && (
          <button
            type="button"
            onClick={() => setAttachOpen(true)}
            disabled={disabled}
            aria-label="Attach"
            className={`pressable relative ${plusOnlyOnLaptop ? 'hidden lg:flex' : 'flex'} ${btn} flex-shrink-0 items-center justify-center rounded-full border border-border-strong bg-bg-card text-text-muted disabled:opacity-40`}
          >
            <Plus size={20} strokeWidth={2} />
            {(locationAttached || selectedInitiativeId !== null) && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-accent" />}
          </button>
        )}

        <div
          className={`flex ${compact ? 'min-h-10' : 'min-h-11'} min-w-0 flex-1 items-center rounded-[1.4rem] border bg-bg-card shadow-card ${
            isRecording ? 'border-danger/40' : 'border-border-strong'
          }`}
        >
          {isRecording ? (
            <div className="flex min-w-0 flex-1 items-center gap-2.5 px-4 py-2.5">
              <span
                className={`h-2 w-2 flex-shrink-0 rounded-full ${isPaused ? 'bg-text-faint' : 'bg-danger'}`}
                style={isPaused ? undefined : { animation: 'pulse-rec 1s infinite' }}
              />
              <span className="flex-shrink-0 text-sm font-medium tabular-nums text-text">{formatElapsed(elapsed)}</span>
              {isPaused ? (
                <span className="min-w-0 flex-1 truncate text-sm text-text-muted">Paused</span>
              ) : value ? (
                // Live browser transcript (useLiveTranscript) - shows the
                // words landing as you speak; Whisper's final transcript
                // replaces it when recording stops.
                <span className="min-w-0 flex-1 truncate text-sm text-text-muted">{value}</span>
              ) : (
                <span className="flex h-5 flex-1 items-center gap-[3px]" aria-hidden="true">
                  {Array.from({ length: 18 }).map((_, i) => (
                    <span
                      key={i}
                      className="h-full w-[3px] origin-center rounded-full bg-danger/70"
                      style={{ animation: `wave ${0.7 + (i % 5) * 0.12}s ease-in-out ${i * 0.05}s infinite` }}
                    />
                  ))}
                </span>
              )}
              {(onPauseRecord || onResumeRecord) && (
                <button
                  type="button"
                  onClick={isPaused ? onResumeRecord : onPauseRecord}
                  aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
                  className="pressable -mr-1 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-bg-elevated text-text"
                >
                  {isPaused ? <Play size={15} strokeWidth={2.2} fill="currentColor" /> : <Pause size={15} strokeWidth={2.2} fill="currentColor" />}
                </button>
              )}
            </div>
          ) : (
            <textarea
              ref={textareaRef}
              rows={showExample ? 2 : 1}
              value={value}
              disabled={disabled}
              onChange={(e) => {
                if (voiceProblem) onDismissVoiceProblem?.() // typing is the answer to it
                onChange(e.target.value)
                setCaret(e.target.selectionStart ?? e.target.value.length)
                setHighlight(0)
                setPickerDismissed(false)
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
              onKeyDown={handleKeyDown}
              placeholder={showExample ? example! : placeholder}
              aria-label={placeholder}
              aria-describedby={showExample ? 'example-hint' : undefined}
              onClick={showExample ? takeExample : undefined}
              onTouchStart={showExample ? (e) => (swipeFrom.current = e.touches[0].clientX) : undefined}
              onTouchMove={showExample ? (e) => {
                if (swipeFrom.current === null || Math.abs(e.touches[0].clientX - swipeFrom.current) < 30) return
                swipeFrom.current = null
                takeExample()
              } : undefined}
              enterKeyHint="enter"
              style={{ maxHeight: MAX_HEIGHT }}
              className={`block min-w-0 flex-1 resize-none overflow-hidden bg-transparent px-4 ${compact ? 'py-2' : 'py-2.5'} text-base leading-6 text-text placeholder:text-text-faint focus:outline-none disabled:opacity-50 ${showExample ? 'cursor-pointer' : value ? '' : 'whitespace-nowrap text-ellipsis'}`}
            />
          )}
          {!isRecording && !showExample && onSelectInitiative && initiatives.length > 0 && (
            <button
              type="button"
              // keeps the text box focused (and the keyboard open) while tapping
              onMouseDown={(e) => e.preventDefault()}
              onClick={insertAt}
              disabled={disabled}
              aria-label="Choose a space for this note"
              title="Choose a space"
              className="pressable mr-1.5 flex h-8 w-8 flex-shrink-0 items-center justify-center self-end rounded-full text-text-faint disabled:opacity-40"
              style={{ marginBottom: compact ? '4px' : '6px' }}
            >
              <AtSign size={20} strokeWidth={2} />
            </button>
          )}
        </div>

        {trailing}
      </div>

      {attachOpen && (
        <Sheet onClose={() => setAttachOpen(false)} title="Add">
          <ListGroup footer="Paste a link in the box to save it to your list.">
            {onAddDocument && (
              <ListRow
                kind="document"
                label="A document or photo"
                detail="Your passport, a bill, a ticket. Locked away, and easy to ask for."
                chevron
                onClick={() => {
                  setAttachOpen(false)
                  onAddDocument()
                }}
              />
            )}
            {onRecordMeeting && (
              <ListRow
                kind="meeting"
                label="Record a meeting"
                detail="Talk; you get a page with what was decided and promised."
                chevron
                onClick={() => {
                  setAttachOpen(false)
                  onRecordMeeting()
                }}
              />
            )}
            {onToggleLocation && (
              <ListRow
                icon={MapPin}
                label="Attach my location"
                detail="Saved with the next note only."
                trailing={
                  locationLoading ? (
                    <Loader2 size={20} className="animate-spin text-text-muted" />
                  ) : (
                    <Toggle on={locationAttached} onChange={onToggleLocation} label="Attach my location" />
                  )
                }
              />
            )}
          </ListGroup>
          {onSelectInitiative && (
            <section className="mb-2">
              <h2 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">Select the space for this note</h2>
              <CategoryBubbles
                initiatives={initiatives}
                selectedId={selectedInitiativeId}
                noneLabel="Auto"
                noneIcon={Sparkles}
                onSelect={(id) => {
                  onSelectInitiative(id)
                  setAttachOpen(false)
                }}
              />
              <p className="mt-2 px-1 text-[0.8125rem] leading-relaxed text-text-faint">
                {initiatives.length === 0
                  ? 'No spaces yet - log a note and Confía will suggest one.'
                  : 'This chat is then about that space: what you save goes there, and answers look there first. Auto is about everything.'}
              </p>
            </section>
          )}
        </Sheet>
      )}
    </>
  )
})

export default ChatInput
