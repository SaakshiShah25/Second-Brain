// Anonymous funnel counts for the landing page: did someone open it, tap a button, open sign-in, start signing up.
// Nothing about the person is sent: a random id this browser made up (so one visitor counts once) and where the link was
// shared (?src=linkedin-post1). No cookies, no address, no account. Shown on the admin page's Launch tab. Works silently: if
// it fails, nothing happens. Your own visits don't count if you open the link with ?src=me, and local development never counts.
const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

export type FunnelStep = 'landing' | 'try' | 'cta' | 'login' | 'signup_start'

const ID_KEY = 'confia.visitor'
const SRC_KEY = 'confia.src'
const sentThisPage = new Set<FunnelStep>()

function remember(key: string, value: () => string): string {
  try {
    const have = localStorage.getItem(key)
    if (have) return have
    const made = value()
    localStorage.setItem(key, made)
    return made
  } catch {
    return ''
  }
}

// The first source seen sticks (a visit from LinkedIn that later signs in from a bookmark is still a LinkedIn visit).
function source(): string {
  try {
    const q = new URLSearchParams(window.location.search)
    const given = (q.get('src') || q.get('utm_source') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40)
    if (given) localStorage.setItem(SRC_KEY, given)
    return localStorage.getItem(SRC_KEY) || ''
  } catch {
    return ''
  }
}

export function track(step: FunnelStep) {
  const host = window.location.hostname
  if (host === 'localhost' || host === '127.0.0.1') return
  if (sentThisPage.has(step)) return
  sentThisPage.add(step)
  const src = source()
  const visitor = remember(ID_KEY, () => crypto.randomUUID().replace(/-/g, '').slice(0, 24))
  if (!visitor) return
  try {
    void fetch(`${BASE_URL}/api/launch/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step, visitor, src }),
      keepalive: true,
    }).catch(() => {})
  } catch {
    /* counting is never allowed to get in the way */
  }
}
