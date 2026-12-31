import type { Found } from '../api/apps'

const APP = { gmail: 'Gmail', slack: 'Slack', drive: 'Google Drive' }
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const link = (f: Found) => (/^https:\/\//.test(f.url) ? `[Open in ${APP[f.source]}](${f.url.replace(/[()\s]/g, encodeURIComponent)})` : '')
// The note is Markdown: words that came from outside must not turn into pictures, links or headings.
const asWords = (s: string) => s.replace(/([\\`*_[\]<>#|~])/g, '\\$1')

/** What an email, message or file becomes as a note: its title, where it is from, a link back, then its words. */
export function noteFrom(f: Found, text: string): string {
  const title = f.source === 'slack' ? `${f.who || 'Someone'} in ${f.title}` : f.title
  const about = [f.who && f.source !== 'slack' ? asWords(oneLine(f.who)) : '', f.date?.slice(0, 10) ?? '', link(f)].filter(Boolean).join(' · ')
  const words = asWords((text || f.text).trim()).replace(/\n(?!\n)/g, '  \n')
  return [`# ${asWords(oneLine(title))}`, about, words].filter(Boolean).join('\n\n')
}

/** The wording a to-do starts with, to be changed before it is added. */
export function todoFrom(f: Found): string {
  const said = f.source === 'slack' ? oneLine(f.text) : f.source === 'gmail' ? `Reply to ${f.who ? `${oneLine(f.who)}: ` : ''}${oneLine(f.title)}` : `Look at ${oneLine(f.title)}`
  return said.length > 200 ? `${said.slice(0, 199)}…` : said
}
