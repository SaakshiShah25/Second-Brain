import { useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../auth/AuthContext'
import { openOffline } from '../lib/offline'
import LoadingScreen from './LoadingScreen'

// Puts what this phone kept back in place before the first screen is drawn. A slow phone isn't kept waiting for it.
const LONGEST = 1500

export default function OfflineGate({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const client = useQueryClient()
  const id = user?.id ?? null
  const [ready, setReady] = useState<string | null>(null)
  useEffect(() => {
    if (!id) return
    let gone = false
    const done = () => !gone && setReady(id)
    const timer = window.setTimeout(done, LONGEST)
    openOffline(id, client).then(done, done)
    return () => {
      gone = true
      window.clearTimeout(timer)
    }
  }, [id, client])
  return id && ready !== id ? <LoadingScreen /> : <>{children}</>
}
