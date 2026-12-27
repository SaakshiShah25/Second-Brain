import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, Pause, Play } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { clearFinished, clearProblem, deleteLeftover, discardMeeting, finishLeftover, pauseMeeting, pickUpRecordings, resumeMeeting, stopMeeting, useMeetingRecorder } from '../../lib/meetingRecorder'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'

const two = (n: number) => String(n).padStart(2, '0')
export const clock = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`)

// Above every page while a meeting is being recorded, so it can never be running unnoticed.
export default function MeetingBar() {
  const r = useMeetingRecorder()
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState<'discard' | 'leftover' | null>(null)
  const userId = user?.id

  useEffect(() => {
    if (userId) void pickUpRecordings(userId)
  }, [userId])

  useEffect(() => {
    if (r.finishedId === null) return
    void queryClient.invalidateQueries({ queryKey: ['meetings'] })
    navigate(`/meetings/${r.finishedId}`)
    clearFinished()
  }, [r.finishedId, navigate, queryClient])

  const confirm = asking && (
    <ConfirmDialog
      title="Delete this recording?"
      message="Nothing from it is kept. This can’t be undone."
      confirmLabel="Delete recording"
      onCancel={() => setAsking(null)}
      onConfirm={() => {
        void (asking === 'discard' ? discardMeeting() : deleteLeftover())
        setAsking(null)
      }}
    />
  )

  if (r.phase === 'recording' || r.phase === 'paused') {
    const on = r.phase === 'recording'
    return (
      <div className="flex-shrink-0 border-b border-danger/30 bg-danger/10 px-4 py-2" role="region" aria-label="Meeting recording">
        <div className="flex items-center gap-2.5">
          <span className={`h-3 w-3 flex-shrink-0 rounded-full bg-danger ${on ? 'animate-pulse' : 'opacity-40'}`} />
          <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold text-danger">{on ? 'Recording' : 'Paused'} <span role="timer" className="tabular-nums">{clock(r.seconds)}</span></span>
          <button type="button" onClick={() => setAsking('discard')} className="pressable h-9 px-1.5 text-[0.8125rem] font-medium text-text-muted">Delete</button>
          <button type="button" onClick={on ? pauseMeeting : resumeMeeting} aria-label={on ? 'Pause' : 'Go on'} className="pressable flex h-9 w-9 items-center justify-center rounded-full border border-danger/40 text-danger">
            {on ? <Pause size={16} strokeWidth={2.4} /> : <Play size={16} strokeWidth={2.4} />}
          </button>
          <button type="button" onClick={() => void stopMeeting()} className="pressable h-9 rounded-full bg-danger px-4 text-[0.875rem] font-semibold text-white">Stop</button>
        </div>
        {r.problem && <p role="status" className="mt-1 text-[0.8125rem] text-text-muted">{r.problem}</p>}
        {confirm}
      </div>
    )
  }
  if (r.phase === 'sending') {
    return (
      <div role="status" className="flex flex-shrink-0 items-center gap-2.5 border-b border-border bg-bg-elevated px-4 py-2.5 text-[0.875rem] text-text-muted">
        <Loader2 size={16} className="flex-shrink-0 animate-spin" />
        <span className="min-w-0 flex-1">{r.problem ?? `Saving the recording${r.waiting > 1 ? `, ${r.waiting} minutes to go` : ''}…`}</span>
      </div>
    )
  }
  if (r.leftover) {
    const at = new Date(r.leftover.startedAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
    return (
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-border bg-bg-elevated px-4 py-2.5">
        <span className="min-w-[12rem] flex-1 text-[0.875rem]">Your recording from {at} was cut off. What was said is still here.</span>
        <Button size="sm" variant="primary" onClick={() => void finishLeftover()}>Make the summary</Button>
        <button type="button" onClick={() => setAsking('leftover')} className="pressable h-9 px-2 text-[0.8125rem] font-medium text-text-muted">Delete</button>
        {confirm}
      </div>
    )
  }
  if (r.problem) {
    return (
      <div role="alert" className="flex flex-shrink-0 items-center gap-2 border-b border-border bg-bg-elevated px-4 py-2 text-[0.875rem]">
        <span className="min-w-0 flex-1">{r.problem}</span>
        <button type="button" onClick={clearProblem} className="pressable h-9 px-2 font-medium text-accent">OK</button>
      </div>
    )
  }
  return null
}
