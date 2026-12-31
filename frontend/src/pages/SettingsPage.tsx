import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Activity, Check, CircleHelp, Compass, EyeOff, Smile, Download, LogOut, Moon, ShieldCheck, Sun, Trash2, Type, UserRound } from 'lucide-react'
import { useIsAdmin } from '../api/admin'
import { fetchBlob } from '../api/client'
import { useDeleteAccount, useSettings, useUpdateSettings } from '../api/settings'
import type { FontSize, Theme } from '../api/types'
import { usePhoneSpaces } from '../lib/phoneSpaces'
import { useAuth } from '../auth/AuthContext'
import AppLockSettings from '../components/AppLockSettings'
import ClaudeSettings from '../components/ClaudeSettings'
import InstallSettings from '../components/InstallSettings'
import EmailSettings from '../components/EmailSettings'
import PushSettings from '../components/PushSettings'
import ConfirmDialog from '../components/ConfirmDialog'
import { ListGroup, ListRow } from '../components/ListGroup'
import NameSheet from '../components/NameSheet'
import PageHeader from '../components/PageHeader'
import Segmented from '../components/Segmented'
import FeedbackMenu from '../components/FeedbackMenu'
import { useTour } from '../components/TourGate'
import { choosePalette, currentPalette, paletteColors, PALETTES } from '../lib/palette'
import { savedName } from '../lib/displayName'

const THEME_OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
]

const FONT_SIZE_OPTIONS: { value: FontSize; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'default', label: 'Default' },
  { value: 'large', label: 'Large' },
]

export default function SettingsPage() {
  const { data: settings } = useSettings()
  const updateSettings = useUpdateSettings()
  const { user, signOut } = useAuth()
  const phoneOnly = usePhoneSpaces().spaces.length
  const { startTour } = useTour()
  const deleteAccount = useDeleteAccount()
  const isAdmin = useIsAdmin().data?.admin
  const [palette, setPalette] = useState(currentPalette)
  const [exporting, setExporting] = useState(false)

  async function downloadData() {
    setExporting(true)
    try {
      const blob = await fetchBlob('/api/settings/export')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `myconfia-export-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      window.alert("Couldn't prepare your data - please try again.")
    } finally {
      setExporting(false)
    }
  }
  const navigate = useNavigate()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const name = savedName(user)
  const initial = (name[0] ?? user?.email?.[0] ?? '?').toUpperCase()

  return (
    <div>
      <PageHeader backTo="/" title="Settings" />

      <div className="mb-6 flex items-center gap-3.5 rounded-2xl border border-border bg-bg-card p-4">
        <span className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full bg-accent text-xl font-semibold text-accent-contrast">
          {initial}
        </span>
        <div className="min-w-0">
          <p className="truncate text-base font-semibold">{name || user?.email}</p>
          <p className="truncate text-sm text-text-muted">{name ? user?.email : 'Signed in'}</p>
        </div>
      </div>

      <ListGroup title="Your name" footer="Used to greet you on the home screen.">
        <ListRow icon={UserRound} iconColor="var(--sb-text-muted)" soft label="Name" detail={name || 'Not set'} chevron onClick={() => setEditingName(true)} />
      </ListGroup>
      {editingName && <NameSheet initial={name} onClose={() => setEditingName(false)} />}

      <ListGroup title="Appearance">
        <div className="px-4 py-3">
          <p className="mb-2 text-sm text-text-muted">Theme</p>
          <div className="grid grid-cols-2 gap-2.5">
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => {
              const active = settings?.theme === value
              return (
                <button key={value} type="button" aria-pressed={active} onClick={() => updateSettings.mutate({ theme: value })} className={`pressable flex h-11 items-center justify-center gap-2 rounded-xl border text-[0.9375rem] font-medium ${active ? 'border-accent bg-accent-soft text-accent' : 'border-border text-text-muted'}`}>
                  <Icon size={17} strokeWidth={2} /> {label}
                </button>
              )
            })}
          </div>
        </div>
        <div className="px-4 py-3">
          <p className="mb-2 text-sm text-text-muted">Colours</p>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {PALETTES.map((p) => {
              const active = palette === p.id
              const c = paletteColors(p.id, settings?.theme ?? 'light')
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    choosePalette(p.id, settings?.theme ?? 'light')
                    setPalette(p.id)
                  }}
                  className={`pressable overflow-hidden rounded-xl border text-left ${active ? 'border-accent' : 'border-border'}`}
                >
                  <span className="flex h-12 items-center gap-2 px-3" style={{ background: c.bg }}>
                    <span className="h-5 w-5 rounded-full" style={{ background: c.accent }} />
                    <span className="h-1.5 w-12 rounded-full opacity-60" style={{ background: c.text }} />
                  </span>
                  <span className="flex h-10 items-center justify-between bg-bg-card px-3 text-sm font-medium">
                    {p.name}
                    {active && <Check size={16} strokeWidth={2.4} className="text-accent" />}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        <div className="px-4 py-3">
          <p className="mb-2 flex items-center gap-1.5 text-sm text-text-muted">
            <Type size={14} strokeWidth={1.8} /> Text size
          </p>
          <Segmented
            value={settings?.font_size ?? 'default'}
            onChange={(v) => updateSettings.mutate({ font_size: v })}
            options={FONT_SIZE_OPTIONS}
          />
        </div>
      </ListGroup>

      <PushSettings />

      <EmailSettings />

      <InstallSettings />

      <ClaudeSettings />

      <AppLockSettings />

      <ListGroup
        title="Privacy"
        footer="Your notes are encrypted at rest. To power search and AI extraction, the app decrypts your notes and shares text with our AI providers (Groq, NVIDIA and Cohere) for that processing only. Names you have saved, phone numbers and email addresses are swapped for stand-ins first, while that is on. Private spaces are left out: no AI gets them. We never sell or share your data."
      >
        <ListRow icon={ShieldCheck} iconColor="var(--sb-text-muted)" soft label="Encrypted at rest" />
        <ListRow icon={EyeOff} iconColor="var(--sb-text-muted)" soft label="Names hidden from AI" detail="See the list, add to it, or switch it off" to="/you/names" />
        <ListRow
          icon={Download}
          iconColor="var(--sb-text-muted)"
          soft
          label={exporting ? 'Preparing…' : 'Download my data'}
          detail="Every note, task and space, as a file"
          disabled={exporting}
          onClick={downloadData}
        />
      </ListGroup>

      {isAdmin && (
        <ListGroup title="Admin">
          <ListRow
            icon={Activity}
            iconColor="var(--sb-text-muted)"
            soft
            label="Usage, limits & errors"
            detail="AI budget left, per-user usage, recent errors"
            chevron
            onClick={() => navigate('/admin')}
          />
        </ListGroup>
      )}

      <ListGroup title="Help">
        <ListRow icon={CircleHelp} iconColor="var(--sb-text-muted)" soft label="Help & FAQ" detail="Answers to common questions" chevron onClick={() => navigate('/help')} />
        <ListRow icon={Compass} iconColor="var(--sb-text-muted)" soft label="Take the tour again" chevron onClick={() => startTour()} />
        <ListRow icon={Smile} iconColor="var(--sb-text-muted)" soft label="Send feedback" detail="Rate the app or report a problem" chevron onClick={() => setFeedbackOpen(true)} />
      </ListGroup>
      {feedbackOpen && <FeedbackMenu onClose={() => setFeedbackOpen(false)} />}

      <ListGroup>
        <ListRow icon={LogOut} iconColor="var(--sb-text-muted)" soft label="Sign out" onClick={() => signOut()} />
      </ListGroup>

      <ListGroup
        footer="Permanently deletes your account and every note and task tied to it. This can’t be undone."
      >
        <ListRow
          icon={Trash2}
          iconColor="var(--sb-danger)"
          soft
          label={deleteAccount.isPending ? 'Deleting…' : 'Delete account'}
          danger
          disabled={deleteAccount.isPending}
          onClick={() => setConfirmingDelete(true)}
        />
      </ListGroup>
      {deleteAccount.isError && <p className="-mt-4 mb-6 px-4 text-sm text-danger">Something went wrong — please try again.</p>}

      {confirmingDelete && (
        <ConfirmDialog
          title="Delete your account?"
          message={`This permanently deletes your account and everything in it — every note and task${phoneOnly ? `, and the ${phoneOnly === 1 ? 'space' : `${phoneOnly} spaces`} kept only on this phone` : ''}. There's no way to undo this or recover the data afterward.`}
          confirmLabel="Delete permanently"
          busy={deleteAccount.isPending}
          busyLabel="Deleting…"
          onConfirm={() => {
            deleteAccount.mutate(undefined, {
              onSuccess: async () => {
                await signOut(true)
                navigate('/login', { replace: true })
              },
              onError: () => setConfirmingDelete(false),
            })
          }}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  )
}
