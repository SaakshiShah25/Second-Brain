// What a person reads when something fails: always a sentence about what happened and what to do, never the words a program
// uses ("TypeError: network error", "status must be 'open'"). Nothing of the browser in here, so the rules can be tested
// (tests/plainWords.test.ts). Every screen that shows a failure goes through sayError.

/** An error whose message was written for a person. Any other error's message is for developers and is never shown. */
export class PlainError extends Error {}

export const DROPPED = 'Your connection dropped. Check your internet and try again.'
const TRY_AGAIN = "That didn't work. Please try again."

const NETWORK = /network|failed to fetch|load failed|fetch|connection|offline|timed? ?out|aborted/i
// Words that only make sense to whoever wrote the app: names of fields, files, tables and error types.
const FOR_DEVELOPERS =
  /[a-z]_[a-z]|\.sql\b|scripts\/|supabase|traceback|exception|\b[A-Z][a-z]+Error\b|\bundefined\b|\bnull\b|\bNaN\b|\bJSON\b|\bHTTP\b|must be one of|must be '|[{}<>]/

const BY_STATUS: Record<number, string> = {
  0: DROPPED,
  400: "That couldn't be done. Check what you entered and try again.",
  401: 'Your session has expired - please sign in again.',
  402: "You've used up what your plan includes for now.",
  403: "You don't have access to that.",
  404: "That isn't there any more. It may have been deleted.",
  408: 'That took too long. Please try again.',
  409: 'That was changed somewhere else meanwhile. Have another look and try again.',
  413: 'That is too big. Try something smaller.',
  415: "That kind of file can't be used here.",
  422: "Something in that couldn't be read. Check what you entered and try again.",
  429: 'That was a lot at once. Wait a minute and try again.',
  503: "This isn't available just now. Please try again in a few minutes.",
}

/** What the server said, when it said it in a sentence; else what its status means. */
export function plainDetail(status: number, detail: unknown): string {
  if (detail === 'invite_only' || detail === 'waitlist') return detail // signals, never shown (RequireAuth)
  const said = typeof detail === 'string' ? detail.trim() : ''
  if (said.includes(' ') && !FOR_DEVELOPERS.test(said)) return said
  return BY_STATUS[status] ?? (status >= 500 ? 'Something went wrong on our side. Please try again in a minute.' : TRY_AGAIN)
}

/** The sentence to show for any failure. `otherwise`: what to say when the error itself has nothing a person can use. */
export function sayError(err: unknown, otherwise: string = TRY_AGAIN): string {
  if (err instanceof PlainError && err.message) return err.message
  if (err instanceof Error && (err.name === 'TypeError' || err.name === 'AuthRetryableFetchError') && NETWORK.test(err.message)) return DROPPED
  return otherwise
}

// Signing in and up: the sign-in service has its own wording.
const SIGN_IN: [RegExp, string][] = [
  [/invalid login credentials/i, "That email and password don't match. Check both and try again."],
  [/already (?:been )?registered|already exists/i, 'You already have an account with this email. Sign in instead.'],
  [/different from the old/i, 'Choose a password that is different from your old one.'],
  [/password.*(?:at least|short|characters|weak)|weak password/i, 'Choose a stronger password: longer, with letters and numbers.'],
  [/rate limit|too many|security purposes/i, 'That was a lot of tries. Wait a minute, then try again.'],
  [/expired|session missing|invalid.*(?:token|link)/i, 'This link has expired. Ask for a new one.'],
  [/email/i, "That email address can't be used. Check it for typing slips."],
]

export function saySignInError(err: unknown): string {
  const said = err instanceof Error ? err.message : ''
  const known = SIGN_IN.find(([pattern]) => pattern.test(said))
  return known ? known[1] : NETWORK.test(said) ? DROPPED : "That didn't work. Please try again in a minute."
}
