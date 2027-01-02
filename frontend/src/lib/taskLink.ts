import type { Task, TaskLink } from '../api/types'

// A link that comes with a to-do ("Fill the form https://…"): taken out of the words, so the to-do reads as words and the link is a button.
// links.py on the server does the same (lift, for_item); this is for what isn't saved yet, and for to-dos from before links were kept apart.
const URL_ = String.raw`(?:https?:\/\/|www\.)[^\s<>"'“”]+`
const AT = String.raw`(?:\b(?:at|on|here|via|using|with|from|link|url|this link|the link|link is|here is the link|link here)\b\s*[:\-–,]*\s*)*`
const LIFT = new RegExp(String.raw`[\s:,\-–]*[(<\[]?\s*${AT}[(<\[]?(${URL_})\s*[)>\]]?`, 'i')
const LONGEST = 2000
const trimmed = (raw: string) => raw.replace(/[).,;!?\]}]+$/, '')

/** The first web address in a text. */
export function findUrl(text: string | null | undefined): string | null {
  const raw = text?.match(new RegExp(URL_, 'i'))?.[0]
  if (!raw) return null
  const url = trimmed(raw)
  return /^http/i.test(url) ? url : `https://${url}`
}
export const urlsIn = (text: string | null | undefined) => (text?.match(new RegExp(URL_, 'gi')) ?? []).map((u) => findUrl(u)!)

export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^(www\.|m\.)/, '')
  } catch {
    return 'Link'
  }
}

export function lift(words: string, detail: string | null = null): { words: string; detail: string | null; url: string | null } {
  const out = [words, detail ?? '']
  for (const i of [0, 1]) {
    const text = out[i]
    const url = findUrl(text)
    if (!url || url.length > LONGEST) continue
    const m = text.match(LIFT)!
    const before = text.slice(0, m.index)
    const rest = text.slice(m.index! + m[0].length)
    const after = m[1].slice(trimmed(m[1]).length).replace(/^[)\]}]+|[)\]}]+$/g, '')
    out[i] = (before.trim() ? `${before}${after} ${rest}` : rest).replace(/\s+/g, ' ').replace(/^[ \-–:,;]+|[ \-–:,;]+$/g, '')
    if (!out[0]) out[0] = `Open ${siteOf(url)}`
    return { words: out[0], detail: out[1] || null, url }
  }
  return { words, detail, url: null }
}

const linkOf = (url: string): TaskLink => ({ url, title: '', image: null, source: siteOf(url), kind: 'open', minutes: null, by: null })

/** A to-do as it is shown: its link beside its words, however it was kept. */
export function withLink(t: Task): Task {
  if (typeof t.link === 'string') return { ...t, link: linkOf(t.link) } // changed on this device a moment ago
  if (t.link || (!findUrl(t.description) && !findUrl(t.detail))) return t
  const { words, detail, url } = lift(t.description, t.detail ?? null)
  return url ? { ...t, description: words, detail, link: linkOf(url) } : t
}

/** Something saved for its link (a video, an article), not a to-do that only needs one. */
export const isSavedLink = (t: Task) => !!t.link?.url && t.link.kind !== 'open'
