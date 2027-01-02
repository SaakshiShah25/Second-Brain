import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Mic, Pause, X } from 'lucide-react'
import { useVoiceInput } from '../../lib/useVoiceInput'
import VoiceAlert from '../chat/VoiceAlert'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

// Speaking into a note: a mic at the end of the toolbar, and while it listens a bar in the toolbar's place. The words are put into
// the note being written, to be read and changed like anything typed.
export function useNoteVoice({ onWords, spaceId, closed, startNow }: { onWords: (words: string) => void; spaceId: number | null; closed: boolean; startNow: boolean }): { mic: ReactNode; bar: ReactNode } {
  const [heard, setHeard] = useState('')
  const [seconds, setSeconds] = useState(0)
  const voice = useVoiceInput({
    setText: setHeard,
    onTranscript: (words) => {
      setHeard('')
      onWords(words)
    },
    spaceId,
    closed,
  })
  const latest = useRef(voice)
  latest.current = voice

  useEffect(() => {
    if (voice.isRecording) setSeconds(0)
  }, [voice.isRecording])
  useEffect(() => {
    if (!voice.isRecording || voice.isPaused) return // the clock waits with it
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => window.clearInterval(timer)
  }, [voice.isRecording, voice.isPaused])

  // Opened by "Speak a note": start listening once. Leaving the page while it listens keeps what was said (it is finished, not thrown away).
  useEffect(() => {
    const timer = startNow ? window.setTimeout(() => void latest.current.start(), 0) : undefined
    return () => {
      window.clearTimeout(timer)
      if (latest.current.isRecording) latest.current.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Turning speech into words uses an AI provider, so a Private space has no mic.
  const mic = closed ? null : (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => void voice.start()}
      aria-label="Speak into this note"
      className="pressable flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full bg-accent pr-4 pl-3.5 text-[0.9375rem] font-semibold text-accent-contrast"
    >
      <Mic size={19} strokeWidth={2.1} /> Speak
    </button>
  )
  const bar = voice.problem ? (
    <VoiceAlert
      problem={voice.problem}
      onRetry={() => void voice.start()}
      onType={() => {
        voice.clearProblem()
        document.querySelector<HTMLElement>('.note-body')?.focus()
      }}
      onClose={voice.clearProblem}
    />
  ) : voice.isRecording ? (
    <div className="flex items-center gap-2">
      <button type="button" onClick={voice.cancel} aria-label="Throw away" className="pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-border-strong text-text-muted">
        <X size={19} strokeWidth={2.1} />
      </button>
      <span className="flex min-w-0 flex-1 items-center gap-2.5 px-1" role="status">
        <span className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${voice.isPaused ? 'bg-text-faint' : 'animate-pulse bg-danger'}`} />
        <span className="flex-shrink-0 text-[0.9375rem] font-medium tabular-nums">{clock(seconds)}</span>
        {/* The end of what was heard so far: the newest words are the ones to see. */}
        <span className="min-w-0 flex-1 truncate text-[0.875rem] text-text-muted" dir="rtl">
          <bdi>{voice.isPaused ? 'Paused' : heard || 'Listening…'}</bdi>
        </span>
      </span>
      <button type="button" onClick={voice.isPaused ? voice.resume : voice.pause} aria-label={voice.isPaused ? 'Carry on speaking' : 'Pause'} className={`pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full ${voice.isPaused ? 'bg-accent-soft text-accent' : 'border border-border-strong text-text'}`}>
        {voice.isPaused ? <Mic size={19} strokeWidth={2.1} /> : <Pause size={17} strokeWidth={2.2} fill="currentColor" />}
      </button>
      <button type="button" onClick={voice.stop} className="pressable flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-[0.9375rem] font-semibold text-accent-contrast">
        <Check size={18} strokeWidth={2.4} /> Add
      </button>
    </div>
  ) : voice.isTranscribing ? (
    <p className="flex h-11 items-center px-2 text-[0.9375rem] text-text-muted" role="status">
      Writing down what you said…
    </p>
  ) : null
  return { mic, bar }
}
