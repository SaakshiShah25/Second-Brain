// An invite link opened by someone who isn't signed in yet. Signing up can take them through Google or an email in another tab, so the
// link is kept on this device until the join page has opened it.
const KEY = 'confia.invite'

export function keepInvite(hash: string) {
  try {
    if (hash.length > 20) localStorage.setItem(KEY, hash)
  } catch {
    // not kept - they can tap the link again
  }
}

export function pendingInvite(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function forgetInvite() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // nothing was kept
  }
}
