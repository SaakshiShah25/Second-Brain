import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { isAuthRetryableFetchError, type Session, type User } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import { showError } from '../lib/errorDialog'
import { closeOffline } from '../lib/offline'
import { keptSession, supabase } from '../lib/supabase'

interface AuthContextValue {
  session: Session | null
  user: User | null
  loading: boolean
  signOut: (everything?: boolean) => Promise<void> // everything: what is kept on this phone goes too (the account is deleted)
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  const queryClient = useQueryClient()

  useEffect(() => {
    // With no internet a sign-in that has run out can't be renewed, and Supabase tries for half a minute before it says so. The person
    // is still signed in: the app opens with what this phone has. Only a refusal ("this sign-in is no good") shows the sign-in page.
    let settled = false
    const settle = (s: Session | null) => {
      settled = true
      setSession(s)
      setLoading(false)
    }
    const slow = window.setTimeout(async () => {
      const kept = await keptSession()
      if (!settled && kept) {
        setSession(kept)
        setLoading(false)
      }
    }, 1200)
    supabase.auth.getSession().then(async ({ data, error }) => settle(data.session ?? (error && isAuthRetryableFetchError(error) ? await keptSession() : null)))

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'INITIAL_SESSION' && !newSession) return // getSession above knows why
      setSession(newSession)
    })

    // An installed app that sat in the background wakes up with an expired access token and, on iPhone, often a few
    // seconds before the network is back. Asking for the session when it becomes visible again makes Supabase refresh
    // it right then (and retry), instead of the first real request finding it expired.
    const wake = () => {
      if (document.visibilityState === 'visible') void supabase.auth.getSession()
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)

    return () => {
      window.clearTimeout(slow)
      listener.subscription.unsubscribe()
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
    }
  }, [])

  async function signOut(everything = false) {
    const { error } = await supabase.auth.signOut()
    if (error && isAuthRetryableFetchError(error)) return showError(new ApiError(0, 'Signing out needs a connection. You are still signed in.'))
    await closeOffline(queryClient, everything)
  }

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
