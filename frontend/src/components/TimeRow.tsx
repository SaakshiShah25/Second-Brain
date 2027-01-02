import { Toggle } from './ListGroup'

// Settings: something that comes every day at a time you choose.
export default function TimeRow({ label, on, time, onToggle, onTime }: { label: string; on: boolean; time: string; onToggle: () => void; onTime: (time: string) => void }) {
  return (
    <div className="flex min-h-[3.25rem] items-center gap-3 px-4 py-2">
      <span className="min-w-0 flex-1 text-[0.9375rem]">{label}</span>
      {on && (
        <input
          type="time"
          aria-label={`${label} time`}
          value={time}
          onChange={(e) => e.target.value && onTime(e.target.value)}
          className="h-9 rounded-lg border border-border bg-transparent px-2 text-base tabular-nums max-lg:[&::-webkit-calendar-picker-indicator]:hidden lg:text-[0.9375rem]"
        />
      )}
      <Toggle on={on} onChange={onToggle} label={label} />
    </div>
  )
}
