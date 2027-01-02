import { useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Lock, Hourglass } from 'lucide-react'
import { INVITE_ONLY_EVENT, WAITLIST_EVENT } from '../api/client'
import Button from '../components/Button'
import LoadingScreen from '../components/LoadingScreen'
import LandingPage from '../pages/LandingPage'
import { keepInvite, pendingInvite } from '../lib/pendingInvite'
import { useAuth } from './AuthContext'

// Shown when the signed-in account isn't on the invite list (the backend
// answers every request with 403 "invite_only" - see api/auth.py).
function NotInvited({ email, onSignOut }: { email?: string; onSignOut: () => void }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center bg-bg px-6 text-center text-text">
      <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <Lock size={26} strokeWidth={2} />
      </span>
      <h1 className="mb-2 text-[1.125rem] font-semibold tracking-tight">You're not on the list yet</h1>
      <p className="mb-6 max-w-xs text-[0.9375rem] leading-relaxed text-text-muted">
        MyConfía is invite-only for now{email ? ` and ${email} hasn't been invited` : ''}. Ask the person who shared it
        with you to add your email.
      </p>
      <Button size="lg" onClick={onSignOut}>
        Sign out
      </Button>
    </div>
  )
}

// Shown when all the free seats are taken (api/auth.py answers 403 "waitlist" and has already saved the person's email on the waitlist).
function OnTheWaitlist({ email, onSignOut }: { email?: string; onSignOut: () => void }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center bg-bg px-6 text-center text-text">
      <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <Hourglass size={26} strokeWidth={2} />
      </span>
      <h1 className="mb-2 text-[1.125rem] font-semibold tracking-tight">All the free seats are taken</h1>
      <p className="mb-6 max-w-xs text-[0.9375rem] leading-relaxed text-text-muted">
        Thank you for trying MyConfía. {email ? `${email} is` : 'You are'} on the waitlist, and we will email you as soon as a seat opens. Nothing more to do.
      </p>
      <div className="flex flex-col items-center gap-3">
        <Button size="lg" onClick={() => window.location.reload()}>
          Check again
        </Button>
        <button type="button" onClick={onSignOut} className="text-sm text-text-muted underline-offset-2 hover:underline">
          Sign out
        </button>
      </div>
    </div>
  )
}

function isInstalledApp(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  } catch {
    return false
  }
}

export default function RequireAuth() {
  const location = useLocation()
  const { session, user, loading, signOut } = useAuth()
  const [notInvited, setNotInvited] = useState(false)
  const [full, setFull] = useState(false)

  useEffect(() => {
    const flag = () => setNotInvited(true)
    const waitlist = () => setFull(true)
    window.addEventListener(INVITE_ONLY_EVENT, flag)
    window.addEventListener(WAITLIST_EVENT, waitlist)
    return () => {
      window.removeEventListener(INVITE_ONLY_EVENT, flag)
      window.removeEventListener(WAITLIST_EVENT, waitlist)
    }
  }, [])

  if (loading) {
    return <LoadingScreen />
  }
  if (!session) {
    // A first-time visitor to the home address sees what MyConfía is; the installed app goes straight to sign-in.
    if (location.pathname === '/' && !isInstalledApp()) return <LandingPage />
    // Coming back from signing in: "Connect to Claude" needs the person to land on the approval page again.
    if (location.pathname === '/join') keepInvite(location.hash)
    // So does a link in an email from the app (daily_brief.py): a to-do, My today, the switch that turns the email off.
    if (location.pathname === '/connect-claude' || new URLSearchParams(location.search).get('from') === 'email') {
      try {
        sessionStorage.setItem('confia.returnTo', location.pathname + location.search)
      } catch {
        // not remembered - they will land on Home after signing in and can restart from Claude
      }
    }
    return <Navigate to="/login" replace />
  }
  if (full) {
    return (
      <OnTheWaitlist
        email={user?.email}
        onSignOut={() => {
          setFull(false)
          void signOut()
        }}
      />
    )
  }
  if (notInvited) {
    return (
      <NotInvited
        email={user?.email}
        onSignOut={() => {
          setNotInvited(false)
          void signOut()
        }}
      />
    )
  }
  // Signed in now, wherever that landed them: on to the space they were invited to.
  const invite = location.pathname === '/' ? pendingInvite() : null
  if (invite) return <Navigate to={`/join${invite}`} replace />
  return <Outlet />
}
