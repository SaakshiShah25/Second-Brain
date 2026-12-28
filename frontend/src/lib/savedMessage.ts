import type { CapturePart, CaptureSavedResult } from '../api/types'
import { dueLabel } from './dates'
import { notePoints } from './initiativeFilter'

// What to tell the user about one part of what they logged: where it was filed, its key points, then its
// decisions, concerns and tasks (each fact is shown once - extraction keeps them from repeating).
function formatPart(part: CapturePart, showCategory: boolean): string {
  const lines: string[] = []
  if (part.interaction_id == null) {
    // Only items were saved (no note): one line each, with the list it went to.
    return part.tasks_created.map((t) => `- ${t.list_emoji ? t.list_emoji + ' ' : ''}${t.description}${t.list_name ? ` → ${t.list_name}` : ''}`).join('\n')
  }
  // "Others" is named only when the message was split, so it is clear where each piece went.
  if (part.initiative_name) lines.push(`**Space:** ${part.initiative_name}`)
  else if (showCategory) lines.push('**Space:** Others')
  const points = notePoints(part.summary)
  if (points.length > 0) lines.push(points.map((p) => `- ${p}`).join('\n'))
  if (part.decisions.length > 0) {
    lines.push('**Decisions:**')
    for (const d of part.decisions) lines.push(`- ${d}`)
  }
  if (part.concerns.length > 0) {
    lines.push('**Concerns:**')
    for (const c of part.concerns) lines.push(`- ${c}`)
  }
  if (part.tasks_created.length > 0) {
    lines.push('**Tasks:**')
    for (const t of part.tasks_created) {
      lines.push(`- ${t.description}${t.due_date ? ` _(due ${dueLabel(t.due_date, t.due_time)})_` : ''}`)
    }
  }
  return lines.join('\n\n')
}

export function formatSavedMessage(result: CaptureSavedResult): string {
  const split = result.parts.length > 1
  const blocks = result.parts.map((p) => formatPart(p, split)).filter(Boolean)
  const lines: string[] = [blocks.join('\n\n')]
  const involved = result.people?.linked ?? []
  if (involved.length) lines.push(`**People:** ${involved.map((p) => p.name).join(', ')}`)
  if (result.date_warning) lines.push(`_Note: ${result.date_warning}_`)
  for (const skipped of result.skipped_due_dates) {
    lines.push(
      `_Note: couldn't set a due date for "${skipped.description}" (got '${skipped.raw_due_date}') - saved without one_`,
    )
  }
  if (result.maps_url) {
    const label = result.geo_address ?? 'attached location'
    lines.push(`**Location:** [${label}](${result.maps_url})`)
  }
  return lines.filter(Boolean).join('\n\n') || 'Saved.'
}
