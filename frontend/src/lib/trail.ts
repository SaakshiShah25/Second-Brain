// Where the person has been in the app: each page they opened, what it is called and how far down it was. Back then says where it goes,
// and goes to the very place that was left. Only the addresses outlast a reload, never the names.
export interface Stop {
  key: string // the router's own key for this step
  path: string
  top: number
  name?: string
}
export type How = 'PUSH' | 'REPLACE' | 'POP'
// top: a new page, from its start. back: a page come back to, where it was left. keep: still the same page.
export type Landing = 'top' | 'back' | 'keep'

const KEY = 'confia.trail'
const MOST = 60
let stops: Stop[] = []
let at = -1
let who: string | undefined
let landing: Landing = 'top'
const kept = new Map<string, unknown>()

try {
  const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { stops: Stop[]; at: number; who?: string } | null
  if (saved && Array.isArray(saved.stops) && saved.stops[saved.at]) ({ stops, at, who } = saved)
} catch {
  // nothing kept: the trail starts here
}
export function saveTrail() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ stops: stops.map(({ key, path, top }) => ({ key, path, top })), at, who }))
  } catch {
    // private mode: it holds until the app is reloaded
  }
}
export function clearTrail() {
  stops = []
  at = -1
  kept.clear()
}

const page = (path: string) => path.split('?')[0]

// Said while the page is being drawn, so it can already name the page before it. Saying the same step twice changes nothing.
export function arrive(key: string, path: string, how: How, person?: string) {
  if (person !== who) {
    clearTrail()
    who = person
  }
  const here = stops[at]
  if (here?.key === key && here.path === path) return
  const known = stops.findIndex((s) => s.key === key && s.path === path) // (every first page of a tab has the same key)
  if (known >= 0) {
    at = known
    landing = 'back'
  } else if (how === 'REPLACE' && here) {
    // A new note gets its own address while it is being written: still the same page.
    const same = page(here.path) === page(path) || page(here.path) === '/note/new'
    stops[at] = { key, path, top: same ? here.top : 0, name: same ? here.name : undefined }
    for (const [k, v] of [...kept]) if (same && k.startsWith(`${here.key} `)) kept.set(`${key} ${k.slice(here.key.length + 1)}`, v)
    landing = same ? 'keep' : 'top'
  } else {
    stops = how === 'POP' ? [] : stops.slice(Math.max(0, at + 2 - MOST), at + 1)
    stops.push({ key, path, top: 0 })
    at = stops.length - 1
    landing = 'top'
  }
  saveTrail()
}

export const landingNow = () => landing
export const topNow = () => stops[at]?.top ?? 0
export function noteTop(top: number) {
  if (stops[at]) stops[at].top = top
}
export function nameHere(name: string) {
  if (stops[at]) stops[at].name = name
}
export const before = (): Stop | null => stops[at - 1] ?? null

const NAMES: [RegExp, string][] = [
  [/^\/$/, 'Home'],
  [/^\/today/, 'My to-dos'],
  [/^\/my-today/, 'My today'],
  [/^\/calendar/, 'Calendar'],
  [/^\/notes\?.*space=/, 'The space'],
  [/^\/notes/, 'Spaces'],
  [/^\/note\//, 'The note'],
  [/^\/links/, 'My links'],
  [/^\/people\/./, 'The person'],
  [/^\/people/, 'My people'],
  [/^\/meetings\/./, 'The meeting'],
  [/^\/meetings/, 'My meetings'],
  [/^\/documents/, 'My documents'],
  [/^\/you$/, 'You'],
  [/^\/settings/, 'Settings'],
  [/^\/help/, 'Help'],
]
/** What the page before this one is called, for the Back button. Null when there is none. */
export function nameBefore(): string | null {
  const stop = before()
  return stop ? (stop.name ?? NAMES.find(([re]) => re.test(stop.path))?.[1] ?? 'Back') : null
}

// What was chosen or typed on a page (a search, a tab), for coming back to it.
export const keep = (key: string, what: string, value: unknown) => void kept.set(`${key} ${what}`, value)
export const keptAt = (key: string, what: string) => kept.get(`${key} ${what}`)
