import type { Conversation } from './conversations'

/** Chats under the headings people look for them by: Today, Yesterday, Last 7 days, Last 30 days, then month by month. */
export function groupChats(chats: Conversation[], now = new Date()): { title: string; chats: Conversation[] }[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const groups: { title: string; chats: Conversation[] }[] = []
  for (const c of [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const at = new Date(c.updatedAt)
    const days = Math.round((start.getTime() - new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) / 86_400_000)
    const title =
      days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days <= 7 ? 'Last 7 days' : days <= 30 ? 'Last 30 days' : at.toLocaleDateString('en-GB', { month: 'long', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
    const last = groups[groups.length - 1]
    if (last?.title === title) last.chats.push(c)
    else groups.push({ title, chats: [c] })
  }
  return groups
}
