import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { carefulChoice, useConnections, type Choice } from '../api/connections'
import { useAuth } from '../auth/AuthContext'
import Button from '../components/Button'
import ConfiaLogo from '../components/ConfiaLogo'
import ChoiceFields from '../components/connections/ChoiceFields'
import LoadingScreen from '../components/LoadingScreen'
import { sayError } from '../lib/plainWords'

// "Connect MyConfía to Claude" (or ChatGPT): where the app that is asking sends the person to say yes, and to choose what it may
// see (api/routers/mcp_oauth.py). They are already signed in to MyConfía here, so there is no password for anyone else to ask for.
interface RequestInfo {
  client_name: string
  redirect_host: string
}

export default function ConnectClaudePage() {
  const [params] = useSearchParams()
  const request = params.get('request') ?? ''
  const { user, signOut } = useAuth()
  const [info, setInfo] = useState<RequestInfo | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'allow' | 'cancel' | null>(null)
  const { data: options, isError, refetch } = useConnections()
  const [changed, setChanged] = useState<Choice | null>(null)
  const choice = changed ?? (options?.ready ? carefulChoice(options) : null)
  const nothing = !!choice && !choice.all_spaces && !choice.spaces.length && !choice.others && !choice.documents

  useEffect(() => {
    if (!request) {
      setError('This link is missing its sign-in request. Start again from the app you came from.')
      return
    }
    api
      .get<RequestInfo>(`/mcp/oauth/request?request=${encodeURIComponent(request)}`)
      .then(setInfo)
      .catch((e) => setError(sayError(e, 'This sign-in request has expired. Start again from the app you came from.')))
  }, [request])

  async function answer(approve: boolean) {
    setBusy(approve ? 'allow' : 'cancel')
    try {
      const { redirect } = await api.post<{ redirect: string }>('/mcp/oauth/approve', { request, approve, ...(approve && choice ? { choice } : {}) })
      window.location.assign(redirect) // back to the app, with the code (or the refusal)
    } catch (e) {
      setError(sayError(e, "Couldn't finish. Please start again."))
      setBusy(null)
    }
  }

  if (!error && (!info || (!options && !isError))) return <LoadingScreen />

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-5 py-10 text-text">
      <div className="w-full max-w-md rounded-3xl border border-border bg-bg-card p-6 shadow-card">
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <ConfiaLogo size={28} />
        </span>
        {error ? (
          <>
            <h1 className="font-display text-[1.375rem] font-semibold tracking-tight">Can't connect</h1>
            <p className="mt-2 text-[0.9375rem] leading-relaxed text-text-muted">{error}</p>
          </>
        ) : !options ? (
          <>
            <h1 className="font-display text-[1.375rem] font-semibold tracking-tight">Couldn’t load your spaces</h1>
            <p className="mt-2 mb-5 text-[0.9375rem] leading-relaxed text-text-muted">Nothing has been connected.</p>
            <Button variant="primary" size="lg" block onClick={() => refetch()}>Try again</Button>
          </>
        ) : (
          <>
            <h1 className="font-display text-[1.375rem] font-semibold tracking-tight">Connect {info!.client_name} to MyConfía?</h1>
            <p className="mt-2 mb-5 text-[0.9375rem] leading-relaxed text-text-muted">
              {info!.client_name} (from {info!.redirect_host}) is asking to use the MyConfía of <span className="font-medium text-text">{user?.email}</span>.{' '}
              {options.ready ? 'You choose what it gets.' : 'It will be able to read everything you saved, and to add and change things.'}
            </p>
            {options.ready && choice && <ChoiceFields options={options} value={choice} onChange={setChanged} />}
            <p className="mt-5 text-[0.8125rem] leading-relaxed text-text-muted">
              What it reads goes to the company behind it, and is handled under that company’s terms, not ours. {options.ready ? 'Everything it reads or changes is listed in Settings, where you can pause or disconnect it.' : 'You can disconnect it any time in Settings.'} Only allow this if you started it yourself.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <Button variant="primary" size="lg" block disabled={busy !== null || nothing} onClick={() => answer(true)}>
                {busy === 'allow' ? 'Connecting…' : nothing ? 'Choose something it may see' : 'Allow'}
              </Button>
              <Button variant="ghost" size="lg" block disabled={busy !== null} onClick={() => answer(false)}>
                Cancel
              </Button>
            </div>
            <button type="button" onClick={() => void signOut()} className="mt-4 w-full text-center text-[0.8125rem] text-text-faint underline">
              Not you? Sign out
            </button>
          </>
        )}
      </div>
    </div>
  )
}
