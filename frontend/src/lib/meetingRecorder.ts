import { useSyncExternalStore } from 'react'
import { api, ApiError } from '../api/client'
import { supabase } from './supabase'
import { isoLocal } from './dates'
import { deletePiece, forgetMeeting, piecesOf, savedMeetings, saveMeeting, savePiece, type MeetingInfo, type Piece } from './meetingStore'
import { playRecordEnd, playRecordStart, readyRecordSounds } from './recordSound'
import { sayError } from './plainWords'

// Records a meeting in pieces of a minute, wherever in the app the person goes. Each piece is a whole little recording of its
// own; the next one starts before the last one stops, so nothing falls in between. Pieces are kept on the phone
// (meetingStore.ts) until the server has written them down, and sent again for as long as it takes.

const PIECE_SECONDS = 60
const SAVE_EVERY_MS = 5000
const MAX_SECONDS = 4 * 3600

export interface RecorderState {
  phase: 'idle' | 'recording' | 'paused' | 'sending'
  seconds: number
  waiting: number // pieces still to be sent
  problem: string | null
  leftover: MeetingInfo | null // a recording that was cut off (the app was closed), to finish or delete
  finishedId: number | null // the page to open, just after a recording is over
}

let state: RecorderState = { phase: 'idle', seconds: 0, waiting: 0, problem: null, leftover: null, finishedId: null }
const listeners = new Set<() => void>()
function set(change: Partial<RecorderState>) {
  state = { ...state, ...change }
  listeners.forEach((l) => l())
}
export const useMeetingRecorder = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state)
export const clearFinished = () => set({ finishedId: null })
export const clearProblem = () => set({ problem: null })

let info: MeetingInfo | null = null
let stream: MediaStream | null = null
let current: { recorder: MediaRecorder; seq: number; from: number; done: Promise<void> } | null = null
let ticker: number | undefined
let last = 0 // when the clock was last read
let active = 0 // milliseconds recorded, pauses left out
let wake: { release: () => Promise<void> } | null = null
let sending = false
let cancelled = false

const secondsNow = () => Math.floor(active / 1000)

export function canRecordMeetings(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof indexedDB !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}

export async function startMeeting(about: { place: string; personIds: number[]; names: string[]; spaceId: number | null }): Promise<boolean> {
  if (state.phase !== 'idle') return false
  readyRecordSounds()
  set({ problem: null, finishedId: null })
  const { data } = await supabase.auth.getSession()
  if (!data.session) return false
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch {
    set({ problem: 'Allow the microphone for this app in your phone or browser settings, then try again.' })
    return false
  }
  const now = new Date()
  info = { clientId: newId(), userId: data.session.user.id, startedAt: now.toISOString(), localDate: isoLocal(now), ...about, pieces: 0, over: false }
  try {
    await saveMeeting(info)
  } catch {
    stopMic()
    info = null
    set({ problem: 'This browser won’t let the app keep the recording safe (a private window, or no space left), so it wasn’t started.' })
    return false
  }
  await playRecordStart()
  cancelled = false
  active = 0
  last = Date.now()
  stream.getAudioTracks()[0].onended = () => void stopMeeting() // a phone call or another app took the microphone
  startPiece(0)
  ticker = window.setInterval(tick, 500)
  void keepScreenOn()
  document.addEventListener('visibilitychange', keepScreenOn)
  window.addEventListener('beforeunload', warn)
  set({ phase: 'recording', seconds: 0, waiting: 0 })
  return true
}

function newId(): string {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function startPiece(seq: number) {
  if (!stream || !info) return
  const meeting = info
  const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 })
  const chunks: Blob[] = []
  const from = active
  let saved: Promise<unknown> = Promise.resolve()
  const keep = () => {
    if (cancelled || chunks.length === 0) return
    const seconds = Math.max(1, Math.min(180, Math.round((active - from) / 1000)))
    const piece: Piece = { clientId: meeting.clientId, seq, blob: new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }), seconds }
    saved = saved.then(() => savePiece(piece)).catch(() => set({ problem: 'This phone is running out of space. Stop soon to keep what you have.' }))
  }
  const done = new Promise<void>((resolve) => {
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
      if (recorder.state !== 'inactive') keep()
    }
    recorder.onstop = () => {
      keep()
      void saved.then(() => resolve())
    }
  })
  recorder.start(SAVE_EVERY_MS)
  current = { recorder, seq, from, done }
  meeting.pieces = seq + 1
  void saveMeeting(meeting).catch(() => {})
}

function tick() {
  const now = Date.now()
  if (state.phase === 'recording') active += now - last
  last = now
  if (state.phase !== 'recording' || !current) return
  if (secondsNow() !== state.seconds) set({ seconds: secondsNow() })
  if (active - current.from >= PIECE_SECONDS * 1000) {
    const before = current
    startPiece(before.seq + 1)
    before.recorder.stop()
    void before.done.then(() => info && send(info))
  }
  if (secondsNow() >= MAX_SECONDS) void stopMeeting()
}

export function pauseMeeting() {
  if (state.phase !== 'recording' || !current) return
  tick()
  current?.recorder.pause()
  set({ phase: 'paused' })
}

export function resumeMeeting() {
  if (state.phase !== 'paused' || !current) return
  last = Date.now()
  current.recorder.resume()
  set({ phase: 'recording' })
}

function stopMic() {
  stream?.getTracks().forEach((t) => {
    t.onended = null
    t.stop()
  })
  stream = null
}

async function endRecording() {
  window.clearInterval(ticker)
  document.removeEventListener('visibilitychange', keepScreenOn)
  window.removeEventListener('beforeunload', warn)
  void wake?.release().catch(() => {})
  wake = null
  const piece = current
  if (piece && piece.recorder.state !== 'inactive') piece.recorder.stop()
  await piece?.done
  current = null // only now: until its last seconds are saved, the last piece must not be sent
  stopMic()
  void playRecordEnd()
}

export async function stopMeeting() {
  if ((state.phase !== 'recording' && state.phase !== 'paused') || !info) return
  tick()
  set({ phase: 'sending' })
  const meeting = info
  await endRecording()
  meeting.over = true
  await saveMeeting(meeting).catch(() => {})
  await send(meeting)
}

/** Throws the whole recording away, here and on the server. */
export async function discardMeeting() {
  if (!info) return
  cancelled = true
  const { clientId } = info
  await endRecording()
  info = null
  set({ phase: 'idle', seconds: 0, waiting: 0, problem: null })
  await throwAway(clientId)
}

async function throwAway(clientId: string) {
  await forgetMeeting(clientId).catch(() => {})
  const { meetings } = await api.get<{ meetings: { id: number; client_id?: string; status: string }[] }>('/api/meetings').catch(() => ({ meetings: [] }))
  const there = meetings.find((m) => m.client_id === clientId)
  if (there) await api.delete(`/api/meetings/${there.id}`).catch(() => {})
}

// ---------------------------------------------------------------- sending

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    const go = () => {
      window.clearTimeout(t)
      window.removeEventListener('online', go)
      resolve()
    }
    const t = window.setTimeout(go, ms)
    window.addEventListener('online', go)
  })

/** Sends every finished piece, in order, trying again until it is through; then, when the meeting is over, asks for the page. */
async function send(meeting: MeetingInfo): Promise<void> {
  if (sending) return // the loop that is running picks up new pieces by itself
  sending = true
  let pause = 3000
  try {
    for (;;) {
      if (cancelled && meeting === info) return
      const growing = meeting === info && !meeting.over && current ? current.seq : Infinity
      const ready = (await piecesOf(meeting.clientId)).filter((p) => p.seq < growing)
      set({ waiting: ready.length })
      if (ready.length === 0) {
        if (!meeting.over) return
        if (await finish(meeting)) return
        continue
      }
      try {
        await sendPiece(meeting, ready[0])
        await deletePiece(meeting.clientId, ready[0].seq)
        pause = 3000
        if (state.problem === LATER) set({ problem: null })
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0
        if (status === 402) {
          // Out of meeting time. What was written down so far still becomes a page.
          await forgetPieces(meeting.clientId)
          set({ problem: sayError(e, 'This month’s meeting time is used up.') })
          if (!meeting.over) {
            sending = false
            return void stopMeeting()
          }
        } else if (status === 400 || status === 413) {
          await deletePiece(meeting.clientId, ready[0].seq) // it can never be read: don't let it hold up the rest
        } else if (status === 401) {
          return // signed out: it waits on the phone
        } else {
          set({ problem: LATER })
          await wait(pause)
          pause = Math.min(pause * 2, 60_000)
        }
      }
    }
  } catch {
    // the phone's own storage failed: nothing more to do now; it is tried again when the app is next opened
  } finally {
    sending = false
    if (info && info !== meeting) void send(info) // it was busy with an older recording
  }
}

const LATER = 'Waiting for a connection. The recording is safe on this phone.'

async function forgetPieces(clientId: string) {
  for (const p of await piecesOf(clientId)) await deletePiece(clientId, p.seq)
}

function sendPiece(m: MeetingInfo, p: Piece) {
  const form = new FormData()
  form.append('file', p.blob, p.blob.type.includes('mp4') ? 'piece.mp4' : 'piece.webm')
  form.append('seconds', String(p.seconds))
  form.append('started_at', m.startedAt)
  form.append('local_date', m.localDate)
  form.append('place', m.place)
  form.append('person_ids', m.personIds.join(','))
  form.append('names', m.names.join('\n'))
  if (m.spaceId !== null) form.append('space_id', String(m.spaceId))
  return api.put<{ id: number }>(`/api/meetings/recording/${m.clientId}/pieces/${p.seq}`, form)
}

/** True when the server has everything it will get and is writing the page. */
async function finish(m: MeetingInfo): Promise<boolean> {
  try {
    // Every piece on this phone has been sent, so anything still missing is gone: make the page from what is there.
    const { id } = await api.post<{ id: number; missing: number[] }>(`/api/meetings/recording/${m.clientId}/finish`, { pieces: m.pieces, anyway: true })
    await forgetMeeting(m.clientId)
    done(m, id)
    return true
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 0
    if (status === 404) {
      await forgetMeeting(m.clientId) // nothing was ever written down
      done(m, null)
      return true
    }
    if (status === 401) return true
    set({ problem: LATER })
    await wait(8000)
    return false
  }
}

function done(m: MeetingInfo, id: number | null) {
  const leftover = state.leftover?.clientId === m.clientId ? null : state.leftover
  if (info && info !== m) return set({ leftover, finishedId: id }) // an older one, while a new one is being recorded
  info = null
  set({ phase: 'idle', seconds: 0, waiting: 0, leftover, finishedId: id, problem: state.problem === LATER ? null : state.problem })
}

// ---------------------------------------------------------------- after the app was closed

/** When the app opens: a recording that was over is sent on by itself; one that was cut off is offered. */
export async function pickUpRecordings(userId: string) {
  if (!canRecordMeetings() || state.phase !== 'idle') return
  const left = (await savedMeetings(userId).catch(() => [])).filter((m) => m.clientId !== info?.clientId)
  const over = left.find((m) => m.over)
  if (over) void send(over)
  set({ leftover: left.find((m) => !m.over) ?? null })
}

export async function finishLeftover() {
  const m = state.leftover
  if (!m || state.phase !== 'idle') return
  m.over = true
  set({ leftover: null, phase: 'sending' })
  await saveMeeting(m).catch(() => {})
  await send(m)
}

export async function deleteLeftover() {
  const m = state.leftover
  if (!m) return
  set({ leftover: null })
  await throwAway(m.clientId)
}

// ---------------------------------------------------------------- the phone itself

async function keepScreenOn() {
  // Browsers stop the microphone when the screen goes off, so it is kept on while recording.
  if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return
  try {
    wake = await (navigator as unknown as { wakeLock: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock.request('screen')
  } catch {
    // battery saver: the sheet has already said to keep the screen on
  }
}

function warn(e: BeforeUnloadEvent) {
  e.preventDefault()
}
