import { useEffect, useState } from 'react'
import {
  currentSubscription,
  disableReminders,
  enableReminders,
  getReminderPrefs,
  saveReminderPrefs,
  type ReminderPrefs,
  PermissionDenied,
  pushSupport,
  sendTestReminder,
  serverSupportsPush,
} from '../lib/push'
import { ListGroup, ListRow, Toggle } from './ListGroup'
import { sayError } from '../lib/plainWords'
import TimeRow from './TimeRow'

const TITLE = 'App notifications'
const ABOUT = 'The reminders you set on to-dos, and a daily brief of what is open. Each phone or browser has its own switch.'

// Settings > Notifications, on THIS device: on or off, when the daily brief comes (morning, evening), and whether a reminder rings.
export default function PushSettings() {
  const support = pushSupport()
  const [serverReady, setServerReady] = useState<boolean | null>(null)
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [prefs, setPrefs] = useState<ReminderPrefs | null>(null)
  const [prefsLoaded, setPrefsLoaded] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null)
  const blocked = support === 'ok' && typeof Notification !== 'undefined' && Notification.permission === 'denied'

  useEffect(() => {
    if (support !== 'ok') return
    serverSupportsPush().then(setServerReady)
    currentSubscription().then((sub) => setOn(!!sub && Notification.permission === 'granted'))
  }, [support])

  // This device's summary times and alarm choice, once reminders are on.
  useEffect(() => {
    setPrefsLoaded(false)
    if (on) {
      void getReminderPrefs().then((p) => {
        setPrefs(p)
        setPrefsLoaded(true)
      })
    } else setPrefs(null)
  }, [on])

  async function changePrefs(changes: Partial<ReminderPrefs>) {
    const before = prefs
    if (before) setPrefs({ ...before, ...changes }) // shown at once; put back if it can't be saved
    try {
      setPrefs(await saveReminderPrefs(changes))
      setMessage(null)
    } catch (err) {
      setPrefs(before)
      setMessage({ text: sayError(err, "Couldn't save that - please try again."), tone: 'error' })
    }
  }

  async function toggle() {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      if (on) {
        await disableReminders()
        setOn(false)
      } else {
        await enableReminders()
        setOn(true)
        setMessage(null)
      }
    } catch (err) {
      setOn(false)
      setMessage({
        text:
          err instanceof PermissionDenied
            ? 'Notifications are blocked. Allow them for this app in your browser or phone settings, then try again.'
            : sayError(err, "Couldn't change reminders - please try again."),
        tone: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  async function test() {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      await sendTestReminder(!!prefs?.alarm_style)
      setMessage({ text: 'Sent. It arrives in a few seconds.', tone: 'ok' })
    } catch (err) {
      setMessage({ text: sayError(err, "Couldn't send a test."), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  // Nothing to switch on: say why, instead of showing a switch that can only fail.
  const cannot = support === 'ios-needs-install' ? 'First add MyConfía to your Home Screen: tap Share, then Add to Home Screen' : support === 'unsupported' ? 'This browser can’t show notifications' : null
  if (cannot) {
    return (
      <ListGroup title={TITLE} footer={ABOUT}>
        <ListRow label="Notifications on this device" detail={cannot} />
      </ListGroup>
    )
  }
  if (serverReady === false) {
    // The server has no push keys (localhost, usually): the switch says why it stays off.
    return (
      <ListGroup title={TITLE} footer={message?.text ?? ABOUT}>
        <ListRow
          label="Notifications on this device"
          trailing={<Toggle on={false} onChange={() => setMessage({ text: 'This copy of the app can’t send notifications. Open the live app on this device and switch them on there.', tone: 'error' })} label="Notifications on this device" />}
        />
      </ListGroup>
    )
  }

  return (
    <ListGroup
      title={TITLE}
      footer={message ? <span className={message.tone === 'error' ? 'text-danger' : undefined}>{message.text}</span> : on && prefsLoaded && !prefs ? 'The daily brief arrives at 9 AM and 5 PM.' : ABOUT}
    >
      <ListRow label="Notifications on this device" detail={blocked ? 'Blocked. Allow them in your browser or phone settings' : undefined} trailing={<Toggle on={on} onChange={toggle} label="Notifications on this device" />} />
      {on && prefs && (
        <>
          <TimeRow label="Morning brief" on={prefs.morning_on} time={prefs.morning_time} onToggle={() => changePrefs({ morning_on: !prefs.morning_on })} onTime={(morning_time) => changePrefs({ morning_time })} />
          <TimeRow label="Evening brief" on={prefs.evening_on} time={prefs.evening_time} onToggle={() => changePrefs({ evening_on: !prefs.evening_on })} onTime={(evening_time) => changePrefs({ evening_time })} />
          <ListRow label="Alarm for reminders" detail="Rings and fills the screen" trailing={<Toggle on={prefs.alarm_style} onChange={() => changePrefs({ alarm_style: !prefs.alarm_style })} label="Alarm for reminders" />} />
        </>
      )}
      {on && <ListRow label="Send a test" chevron onClick={test} disabled={busy} />}
    </ListGroup>
  )
}
