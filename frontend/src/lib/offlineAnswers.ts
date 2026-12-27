// A question asked with no internet: answered on the phone, from what it has, by dates and words. No AI, and it says so.
import type { Interaction, PersonProfile, PersonRow, Task } from '../api/types'

export interface OnPhone {
  tasks: Task[]
  notes: Interaction[]
  people: PersonRow[]
  profiles: PersonProfile[] // only the people whose page was opened
  spaces: { id: number; name: string }[]
}

const STOP = new Set(
  'a an the i me my mine we our you your he she they it its this that these those is are was were be been am do does did have has had will would can could should to of in on at for from with about by and or not what when where who whom whose which why how there any some all tell show find list search give please did say said know remember much many kya kab kahan kaun hai ka ki ke mera meri'.split(' '),
)

/** Words as they are looked for: no accents, no capitals, no plural s. */
function words(text: string): string[] {
  return (text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => (w.length > 3 ? w.replace(/(?<!s)s$/, '') : w))
}

const shift = (iso: string, days: number) => {
  const [y, m, d] = iso.split('-').map(Number)
  const x = new Date(y, m - 1, d + days)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

const WHEN: [RegExp, string, (due: string, today: string) => boolean][] = [
  [/\b(overdue|late|missed)\b/, 'overdue', (d, t) => d < t],
  [/\btomorrow\b/, 'due tomorrow', (d, t) => d === shift(t, 1)],
  [/\b(today|tonight)\b/, 'due today or overdue', (d, t) => d <= t],
  [/\b(this week|next few days|coming days)\b/, 'due in the next 7 days, or overdue', (d, t) => d <= shift(t, 7)],
]

const line = (t: Task) => `- ${t.description}${t.due_date ? ` (${day(t.due_date)}${t.due_time ? `, ${t.due_time.slice(0, 5)}` : ''})` : ''}${t.status === 'done' ? ' ✓' : ''}`

/** `spaceId`: asked inside a space (0 = Others): only what is in it. */
export function answerOffline(question: string, on: OnPhone, today: string, spaceId: number | null = null): string {
  const here = <T extends { initiative_id?: number | null }>(rows: T[]) => (spaceId === null ? rows : rows.filter((r) => (r.initiative_id ?? 0) === spaceId))
  const tasks = here(on.tasks)
  const notes = here(on.notes)
  const intro = "You're offline, so no AI was asked. "

  const q = question.toLowerCase()
  const wanted = words(question).filter((w) => !STOP.has(w))
  const when = WHEN.find(([re]) => re.test(q))
  if (when && /\b(due|to-?dos?|tasks?|do|doing|plan|plate|on|have|overdue|agenda|schedule)\b/.test(q)) {
    const due = tasks.filter((t) => t.status === 'open' && t.due_date && when[2](t.due_date, today)).sort((a, b) => `${a.due_date}${a.due_time ?? '99'}`.localeCompare(`${b.due_date}${b.due_time ?? '99'}`))
    return intro + (due.length ? `These are ${when[1]}:\n\n${due.map(line).join('\n')}` : `Nothing is ${when[1]}.`)
  }

  const parts: string[] = []
  if (spaceId === null) {
    for (const p of on.people) {
      const names = [p.name, p.name.split(' ')[0], ...p.aliases].map((n) => words(n).join(' '))
      if (!names.some((n) => n && ` ${words(question).join(' ')} `.includes(` ${n} `))) continue
      const known = on.profiles.find((x) => x.person.id === p.id)
      const facts = known?.facts.map((f) => f.text) ?? []
      const about = [p.relation, [p.role, p.company].filter(Boolean).join(' at ')].filter(Boolean).join(', ')
      parts.push(`**${p.name}**${about ? ` (${about})` : ''}${facts.length ? `\n${facts.slice(0, 8).map((f) => `- ${f}`).join('\n')}` : ''}`)
    }
  }

  // The rarer a word is in what you wrote, the more it says.
  const docs = [
    ...tasks.map((t) => ({ text: line(t), found: words(`${t.description} ${t.detail ?? ''} ${t.item_list?.name ?? ''}`), at: t.created_at })),
    ...notes.map((n) => ({ text: `- ${n.raw_text.length > 220 ? `${n.raw_text.slice(0, 220)}…` : n.raw_text}${n.date ? ` (${day(n.date)})` : ''}`.replace(/\n+/g, ' '), found: words(`${n.raw_text} ${n.summary}`), at: n.created_at })),
  ]
  const has = (d: { found: string[] }, w: string) => d.found.some((f) => f === w || (w.length > 3 && f.startsWith(w)))
  const weight = new Map(wanted.map((w) => [w, Math.log(1 + docs.length / (1 + docs.filter((d) => has(d, w)).length))]))
  const hits = docs
    .map((d) => ({ ...d, score: wanted.reduce((s, w) => s + (has(d, w) ? weight.get(w)! : 0), 0) }))
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score || b.at.localeCompare(a.at))
  const best = hits.filter((h) => h.score >= hits[0].score * 0.5).slice(0, 5)
  if (best.length) parts.push(`${parts.length ? 'And t' : 'T'}hese have your words in them:\n\n${best.map((h) => h.text).join('\n')}`)
  return intro + (parts.length ? parts.join('\n\n') : 'I looked for those words in what is on this phone and found nothing. Ask again when you are back online.')
}
