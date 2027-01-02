import { useEmailChoice, useSettings } from '../api/settings'
import { deviceTimeZone } from '../lib/push'
import { ListGroup } from './ListGroup'
import TimeRow from './TimeRow'

// Settings > Notifications > the morning email. A single reminder by email is chosen on the to-do (DueReminderSheet).
export default function EmailSettings() {
  const { data: settings } = useSettings()
  const save = useEmailChoice()
  const email = settings?.email
  if (!email) return null // this server can't send any
  return (
    <ListGroup title="By email">
      <TimeRow
        label="Morning email"
        on={email.morning_on}
        time={email.morning_time}
        onToggle={() => save.mutate({ morning_on: !email.morning_on, timezone: deviceTimeZone() })}
        onTime={(morning_time) => save.mutate({ morning_time, timezone: deviceTimeZone() })}
      />
    </ListGroup>
  )
}
