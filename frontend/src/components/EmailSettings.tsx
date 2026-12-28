import { useEmailChoice, useSettings } from '../api/settings'
import { timeLabel } from '../lib/dates'
import { deviceTimeZone } from '../lib/push'
import { ListGroup, Toggle } from './ListGroup'

// Settings > Email: the morning email. A single reminder by email is chosen on the to-do (DueReminderSheet).
export default function EmailSettings() {
  const { data: settings } = useSettings()
  const save = useEmailChoice()
  const email = settings?.email
  if (!email) return null // this server can't send any
  return (
    <ListGroup
      title="Email"
      footer="What is overdue, due today and in the next three days, to the address you sign in with. No email on a day with nothing due. For one to-do, open its reminder and switch on “Also by email”. What is in a Private space is never written in an email; it only says that something is there."
    >
      <div className="flex min-h-[3.25rem] items-center gap-3 px-4 py-2.5">
        <span className="min-w-0 flex-1">
          <span className="block text-base">Morning email</span>
          <span className="mt-0.5 block text-[0.8125rem] text-text-muted">{email.morning_on ? `Every day at ${timeLabel(email.morning_time)}` : 'Off'}</span>
        </span>
        <input
          type="time"
          aria-label="Morning email time"
          value={email.morning_time}
          disabled={!email.morning_on}
          onChange={(e) => e.target.value && save.mutate({ morning_time: e.target.value, timezone: deviceTimeZone() })}
          className="h-10 rounded-xl border border-border-strong bg-bg-card px-2.5 text-[0.9375rem] disabled:opacity-40"
        />
        <Toggle on={email.morning_on} onChange={() => save.mutate({ morning_on: !email.morning_on, timezone: deviceTimeZone() })} label="Morning email" />
      </div>
    </ListGroup>
  )
}
