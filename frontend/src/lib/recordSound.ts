// The two short sounds of a voice recording, made in the browser (no audio files): two notes going UP when it starts,
// two going DOWN when it ends, so they can be told apart without looking.
//
// Neither may end up in the recording itself: the start sound is awaited before the recorder begins (otherwise the
// microphone picks it up, and the silence check would take the beep for speech), and the end sound is played only once
// the microphone is off.

const START_NOTES = [660, 880]
const END_NOTES = [880, 587]
const NOTE = 0.075 // seconds
const LOUDNESS = 0.2
const TAIL_MS = 70 // for the speaker to fall quiet before the microphone starts listening

let shared: AudioContext | null = null

function context(): AudioContext | null {
  if (shared) return shared
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    shared = Ctor ? new Ctor() : null
  } catch {
    shared = null
  }
  return shared
}

/** Call straight from the tap on the mic, before anything is awaited: browsers (iPhones above all) only let sound start
 *  from a tap, and the end sound comes later, outside one. */
export function readyRecordSounds(): void {
  void context()?.resume().catch(() => {})
}

// Resolves when the notes have finished (at once if the browser can't play them: sound never holds up a recording).
function play(notes: number[]): Promise<void> {
  const ctx = context()
  if (!ctx || ctx.state === 'closed') return Promise.resolve()
  try {
    void ctx.resume().catch(() => {})
    const now = ctx.currentTime
    notes.forEach((frequency, i) => {
      const at = now + i * NOTE
      const tone = ctx.createOscillator()
      const volume = ctx.createGain()
      tone.type = 'sine'
      tone.frequency.value = frequency
      // Faded in and out, so there is no click.
      volume.gain.setValueAtTime(0.0001, at)
      volume.gain.exponentialRampToValueAtTime(LOUDNESS, at + 0.012)
      volume.gain.exponentialRampToValueAtTime(0.0001, at + NOTE)
      tone.connect(volume).connect(ctx.destination)
      tone.start(at)
      tone.stop(at + NOTE + 0.01)
    })
  } catch {
    return Promise.resolve()
  }
  return new Promise((resolve) => window.setTimeout(resolve, notes.length * NOTE * 1000 + TAIL_MS))
}

export const playRecordStart = () => play(START_NOTES)
export const playRecordEnd = () => play(END_NOTES)
