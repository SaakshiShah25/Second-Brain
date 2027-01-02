import { useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { useEmailChoice, useSendBrief, useSettings } from '../api/settings'
import { sayError } from '../lib/plainWords'
import { deviceTimeZone } from '../lib/push'
import { ListGroup, ListRow } from './ListGroup'
import TimeRow from './TimeRow'

// Settings > Notifications, by email: the daily brief (daily_brief.py), on or off and when, and one now to see it. A single reminder by
// email is chosen on the to-do (DueReminderSheet).
export default function EmailSettings() {
  const { user } = useAuth()
  const { data: settings } = useSettings()
  const save = useEmailChoice()
  const now = useSendBrief()
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null)
  if (!settings) return null
  const email = settings.email
  const sends = email?.sends !== false
  const to = user?.email ?? 'the address you sign in with'
  const about = `What to start with, what is overdue, due today and important, sent to ${to}. No email on a day with nothing.`
  return (
    <ListGroup
      title="Email"
      footer={
        message ? (
          <span className={message.bad ? 'text-danger' : undefined}>{message.text}</span>
        ) : email && !sends ? (
          `${about} Your choice is saved here, and the live app sends the email.`
        ) : email ? (
          `${about} For one to-do, open its reminder and choose “Also by email”.`
        ) : (
          about
        )
      }
    >
      {email ? (
        <TimeRow
          label="Daily brief by email"
          on={email.morning_on}
          time={email.morning_time}
          onToggle={() => save.mutate({ morning_on: !email.morning_on, timezone: deviceTimeZone() })}
          onTime={(morning_time) => save.mutate({ morning_time, timezone: deviceTimeZone() })}
        />
      ) : (
        <ListRow label="Daily brief by email" value="Not set up yet" /> // migration 66 has not run
      )}
      {email?.morning_on && sends && (
        <ListRow
          label={now.isPending ? 'Sending…' : 'Send me one now'}
          chevron
          disabled={now.isPending}
          onClick={() =>
            now.mutate(undefined, {
              onSuccess: () => setMessage({ text: `Sent to ${to}. If it isn’t there in a minute, look in spam.` }),
              onError: (e) => setMessage({ text: sayError(e, "Couldn't send it just now."), bad: true }),
            })
          }
        />
      )}
    </ListGroup>
  )
}
