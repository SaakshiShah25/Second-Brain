import { reportReachable, reportUnreachable } from '../lib/connection'
import { DROPPED, PlainError, plainDetail } from '../lib/plainWords'
import { limitReached } from '../lib/upgrade'
import { supabase } from '../lib/supabase'

const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

export const INVITE_ONLY_EVENT = 'confia:invite-only'
export const WAITLIST_EVENT = 'confia:waitlist'   // every free seat is taken (api/auth.py answers 403 "waitlist")

// Its message is always a sentence for the person (plainDetail), so a screen may show it as it is.
export class ApiError extends PlainError {
  status: number
  // Reference code the backend logged this failure under (observability.py) -
  // already part of `message`, kept separately for anything that wants it.
  errorId?: string
  constructor(status: number, message: string, errorId?: string) {
    super(message)
    this.status = status
    this.errorId = errorId
  }
  // Printed anywhere, it is the readable message alone.
  toString() {
    return this.message
  }
}

// fetch() itself failing means the request never reached the server.
const UNREACHABLE =
  "Couldn't reach MyConfía - check your internet connection. If you're online, the server may be starting up; try again in a minute."

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    const res = await fetch(url, init)
    reportReachable() // any answer at all means the server is reachable
    return res
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    reportUnreachable() // the connection strip shows it and re-checks until the server answers
    throw new ApiError(0, UNREACHABLE)
  }
}

// Sends a request with the signed-in user's token. A 401 means the token was rejected (it can expire while
// the app sits in the background): get a fresh one and try once more. The person is signed out only when Supabase
// itself refuses the session - NOT when the refresh just couldn't happen (an iPhone resuming the app before its
// network is back, a server blip), which used to log people out for nothing.
const SESSION_OVER = 'Your session has expired - please sign in again.'
const REFRESH_FAILED = "Couldn't refresh your sign-in just now - check your connection and try again."

type Refresh = { token: string | null; refused: boolean }
let refreshing: Promise<Refresh> | null = null

// One refresh at a time: a screen fires several requests together, and refreshing in parallel used the single-use
// refresh token twice, which Supabase treats as theft and ends the session.
function refreshOnce(): Promise<Refresh> {
  refreshing ??= supabase.auth
    .refreshSession()
    .then(({ data, error }): Refresh => {
      if (data.session) return { token: data.session.access_token, refused: false }
      const status = error && 'status' in error ? (error as { status?: number }).status : undefined
      // Only an answer that says "this refresh token is not good" ends the session: 400 / 401 / 403. A 429 ("too many
      // requests"), 408 or any other 4xx is Supabase asking us to wait - not a reason to sign anyone out.
      return { token: null, refused: status === 400 || status === 401 || status === 403 }
    })
    .catch((): Refresh => ({ token: null, refused: false }))
    .finally(() => {
      refreshing = null
    })
  return refreshing
}

async function authedSend(url: string, build: (token: string | null) => RequestInit): Promise<Response> {
  const { data } = await supabase.auth.getSession()
  const res = await send(url, build(data.session?.access_token ?? null))
  if (res.status !== 401) return res

  const refreshed = await refreshOnce()
  if (refreshed.token) {
    const retry = await send(url, build(refreshed.token))
    if (retry.status !== 401) return retry
  } else if (!refreshed.refused) {
    throw new ApiError(0, REFRESH_FAILED)
  }
  await supabase.auth.signOut({ scope: 'local' })
  throw new ApiError(401, SESSION_OVER)
}

/** Reading an answer that stops half-way: the browser's own words for that ("network error") are not for a person. */
async function whole<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    reportUnreachable()
    throw new ApiError(0, DROPPED)
  }
}

async function refuse(res: Response, path: string): Promise<never> {
  let detail: unknown
  let errorId: string | undefined
  try {
    const body = await res.json()
    detail = body.detail
    errorId = body.error_id
  } catch {
    // not our server's own answer: its status says enough
  }
  // The admin page is read by whoever runs the app: there the exact words help.
  const message = path.startsWith('/api/admin') && typeof detail === 'string' ? detail : plainDetail(res.status, detail)
  // An account that isn't on the invite list (api/auth.py) - RequireAuth
  // swaps the whole app for a "not invited yet" screen.
  if (res.status === 403 && detail === 'invite_only') window.dispatchEvent(new Event(INVITE_ONLY_EVENT))
  if (res.status === 403 && detail === 'waitlist') window.dispatchEvent(new Event(WAITLIST_EVENT))
  if (res.status === 402) limitReached(message)
  throw new ApiError(res.status, message, errorId)
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData

  const res = await authedSend(`${BASE_URL}${path}`, (token) => ({
    ...options,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  }))

  if (!res.ok) await refuse(res, path)
  if (res.status === 204) return undefined as T
  return whole(() => res.json() as Promise<T>)
}

// Parses a Server-Sent Events stream (api/routers/chat.py's /api/chat/stream)
// by hand via fetch + a ReadableStream reader, rather than the browser's
// native EventSource - EventSource only supports GET with no custom
// headers, which can't carry the Supabase Authorization bearer token this
// app needs on every request. fetch's streaming body + AbortSignal cover
// the same ground (including the chat page's existing Stop button) with
// no extra library.
export async function postStream<T>(
  path: string,
  body: unknown,
  onStage: (stage: string) => void,
  signal?: AbortSignal,
): Promise<T> {
  const res = await authedSend(`${BASE_URL}${path}`, (token) => ({
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal,
  }))

  if (!res.ok || !res.body) return refuse(res, path)

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: T | undefined
  let error: { detail: string; status_code: number; error_id?: string } | undefined

  while (true) {
    const { done, value } = await whole(() => reader.read())
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const events = buffer.split('\n\n')
    buffer = events.pop() ?? '' // keep any not-yet-complete event for next chunk
    for (const raw of events) {
      if (!raw.trim()) continue
      let event = 'message'
      let data = ''
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data += line.slice(5).trim()
      }
      if (!data) continue
      const parsed = JSON.parse(data)
      if (event === 'stage') onStage(parsed as string)
      else if (event === 'result') result = parsed as T
      else if (event === 'error') error = parsed
    }
  }

  if (error?.status_code === 402) limitReached(error.detail)
  if (error) throw new ApiError(error.status_code, plainDetail(error.status_code, error.detail), error.error_id)
  if (result === undefined) throw new ApiError(0, DROPPED)
  return result
}

// Authenticated binary download (document files, thumbnails, ZIP
// exports) - documents are never exposed through public/signed Storage
// URLs, so every byte comes through the API with the user's own token.
export async function fetchBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  const res = await send(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...init.headers,
    },
  })
  if (!res.ok) throw new ApiError(res.status, plainDetail(res.status, undefined))
  return whole(() => res.blob())
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  // `signal` lets a caller cancel an in-flight POST (e.g. a "Stop"
  // button on a chat send) - passed straight through to fetch's own
  // AbortSignal support, nothing custom needed.
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
    request<T>(path, {
      method: 'POST',
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    }),
  postStream,
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body instanceof FormData ? body : JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}
