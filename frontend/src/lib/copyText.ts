// A reply as plain text that still reads like the reply when it is pasted in WhatsApp, a message or a plain box: a line between
// paragraphs, "- " and "1. " in front of list lines, lists inside lists pushed in, a table's cells on one line.

interface Node {
  nodeType: number
  textContent: string | null
  childNodes: ArrayLike<Node>
  nodeName: string
}
const TEXT = 3
const LIST = ['UL', 'OL']
const BLOCK = ['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'TABLE', 'DIV', 'HR', ...LIST]
const kids = (n: Node) => Array.from(n.childNodes)

const words = (n: Node): string => (n.nodeType === TEXT ? (n.textContent ?? '').replace(/\s+/g, ' ') : n.nodeName === 'BR' ? '\n' : kids(n).map(words).join(''))
const tidy = (s: string) => s.replace(/ *\n */g, '\n').trim()

function list(n: Node, depth: number): string {
  return kids(n)
    .filter((li) => li.nodeName === 'LI')
    .map((li, i) => {
      const inside = kids(li).filter((k) => LIST.includes(k.nodeName))
      const own = tidy(kids(li).filter((k) => !LIST.includes(k.nodeName)).map(words).join(''))
      const mark = n.nodeName === 'OL' ? `${i + 1}. ` : '- '
      return [`${'  '.repeat(depth)}${mark}${own}`, ...inside.map((k) => list(k, depth + 1))].join('\n')
    })
    .join('\n')
}

function rows(n: Node): string[] {
  if (n.nodeName === 'TR') return [kids(n).filter((c) => c.nodeName === 'TD' || c.nodeName === 'TH').map((c) => tidy(words(c))).join(' | ')]
  return kids(n).flatMap(rows)
}

export function textToCopy(root: Node): string {
  const out: string[] = []
  let loose = ''
  const flush = () => {
    if (tidy(loose)) out.push(tidy(loose))
    loose = ''
  }
  for (const n of kids(root)) {
    if (!BLOCK.includes(n.nodeName)) {
      loose += words(n)
      continue
    }
    flush()
    const text = LIST.includes(n.nodeName) ? list(n, 0) : n.nodeName === 'TABLE' ? rows(n).join('\n') : n.nodeName === 'PRE' ? (n.textContent ?? '').trimEnd() : n.nodeName === 'DIV' || n.nodeName === 'BLOCKQUOTE' ? textToCopy(n) : tidy(words(n))
    if (text) out.push(text)
  }
  flush()
  return out.join('\n\n')
}
