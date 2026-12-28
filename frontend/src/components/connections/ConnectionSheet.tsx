import { useState } from 'react'
import { choiceLine, useChangeConnection, useConnectionLog, useDisconnect, type Choice, type Connection, type ConnectionOptions } from '../../api/connections'
import { friendlyDate, isoLocal } from '../../lib/dates'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import Segmented from '../Segmented'
import Sheet from '../Sheet'
import { toast } from '../Toast'
import ChoiceFields from './ChoiceFields'

// One connected app: what it did, what it may see, pausing it, and cutting it off.
export default function ConnectionSheet({ connection, options, onClose }: { connection: Connection; options: ConnectionOptions; onClose: () => void }) {
  const change = useChangeConnection()
  const disconnect = useDisconnect()
  const [part, setPart] = useState<'log' | 'limits'>('log')
  const [choice, setChoice] = useState<Choice>({ all_spaces: connection.all_spaces, spaces: connection.spaces, others: connection.others, can_write: connection.can_write, documents: connection.documents })
  const [confirming, setConfirming] = useState(false)

  return (
    <Sheet onClose={onClose} title={connection.name} drawer>
      <p className="mb-4 text-[0.875rem] leading-relaxed text-text-muted">{connection.paused ? 'Paused: it gets nothing until you resume it.' : choiceLine(connection, options.spaces)}</p>
      <Segmented value={part} onChange={setPart} options={[{ value: 'log', label: 'What it did' }, { value: 'limits', label: 'What it may do' }]} className="mb-4" />
      {part === 'log' ? <Log id={connection.id} /> : (
        <>
          <ChoiceFields options={options} value={choice} onChange={setChoice} />
          <Button variant="primary" size="lg" block className="mt-5" disabled={change.isPending} onClick={() => change.mutate({ id: connection.id, ...choice }, { onSuccess: () => { toast('Saved. It counts from now on.'); onClose() } })}>
            {change.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      )}
      <div className="mt-6 flex gap-2 border-t border-border pt-4">
        <Button className="flex-1" disabled={change.isPending} onClick={() => change.mutate({ id: connection.id, paused: !connection.paused }, { onSuccess: () => toast(connection.paused ? `${connection.name} is on again` : `${connection.name} is paused`) })}>
          {connection.paused ? 'Resume' : 'Pause'}
        </Button>
        <Button variant="ghost" className="flex-1 !text-danger" onClick={() => setConfirming(true)}>Disconnect</Button>
      </div>
      {confirming && (
        <ConfirmDialog
          title={`Disconnect ${connection.name}?`}
          message="It loses access straight away, on every device. You can connect it again later. What it already read stays with that company."
          confirmLabel="Disconnect"
          busy={disconnect.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => disconnect.mutate(connection.id, { onSuccess: () => { toast(`${connection.name} has been disconnected`); onClose() }, onSettled: () => setConfirming(false) })}
        />
      )}
    </Sheet>
  )
}

function Log({ id }: { id: string }) {
  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useConnectionLog(id)
  const lines = data?.pages.flat() ?? []
  if (isLoading) return <p className="text-[0.9375rem] text-text-muted">Loading…</p>
  if (isError) return <p className="text-[0.9375rem] text-text-muted">Couldn’t load this. <button type="button" onClick={() => refetch()} className="pressable font-medium text-accent">Try again</button></p>
  if (!lines.length) return <p className="py-2 text-[0.9375rem] leading-relaxed text-text-muted">Nothing yet. Each time it reads or changes something, a line appears here.</p>
  let shown = ''
  return (
    <>
      <ul className="flex flex-col">
        {lines.map((l) => {
          const at = new Date(l.created_at)
          const day = isoLocal(at)
          const heading = day !== shown
          shown = day
          return (
            <li key={l.id}>
              {heading && <p className="mt-2 mb-1 text-[0.8125rem] font-medium text-text-faint first:mt-0">{friendlyDate(day)}</p>}
              <p className="flex gap-3 py-1.5 text-[0.9375rem] leading-snug">
                <span className="w-[4.25rem] flex-shrink-0 text-[0.8125rem] leading-[1.35rem] tabular-nums text-text-faint">{at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                <span className={`min-w-0 break-words ${l.refused ? 'text-text-muted' : ''}`}>{l.said}</span>
              </p>
            </li>
          )
        })}
      </ul>
      {hasNextPage && <button type="button" disabled={isFetchingNextPage} onClick={() => fetchNextPage()} className="pressable mt-2 text-[0.875rem] font-medium text-accent">{isFetchingNextPage ? 'Loading…' : 'Show earlier'}</button>}
      <p className="mt-3 text-[0.8125rem] text-text-faint">Kept for 90 days.</p>
    </>
  )
}
