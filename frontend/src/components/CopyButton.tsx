import { Check, Copy } from 'lucide-react'
import { useState, type RefObject } from 'react'
import { REPLY_BUTTON } from '../lib/replyButton'
import { textToCopy } from '../lib/copyText'

// Copies what is on screen, not the markdown behind it. `source` points at the rendered reply: pasted in Docs, Notes or Mail it keeps its
// bold and its bullets, and pasted as plain text (WhatsApp, a text box) it keeps its lines and lists (lib/copyText.ts). Without `source`,
// `text` is copied as it is. `label`: a small button with the word on it instead of only the icon.
export default function CopyButton({ text, source, label = false }: { text: string; source?: RefObject<HTMLElement | null>; label?: boolean }) {
  const [copied, setCopied] = useState(false)

  if (!text.trim()) return null

  function readContent(): { plain: string; html: string | null } {
    const el = source?.current
    if (!el) return { plain: text, html: null }
    return { plain: textToCopy(el) || text, html: el.innerHTML }
  }

  async function handleCopy() {
    const { plain, html } = readContent()
    try {
      if (html && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([plain], { type: 'text/plain' }),
            'text/html': new Blob([html], { type: 'text/html' }),
          }),
        ])
      } else {
        await navigator.clipboard.writeText(plain)
      }
    } catch {
      // Older/embedded WebViews (or a document that isn't focused) can
      // reject the async Clipboard API - execCommand still works there.
      const textarea = document.createElement('textarea')
      textarea.value = plain
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      try {
        document.execCommand('copy')
      } finally {
        document.body.removeChild(textarea)
      }
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  if (label)
    return (
      <button type="button" onClick={handleCopy} className={REPLY_BUTTON}>
        {copied ? <Check size={15} strokeWidth={2.4} className="text-success" /> : <Copy size={15} strokeWidth={2} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    )
  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? 'Copied' : 'Copy to clipboard'}
      data-tip={copied ? 'Copied' : 'Copy to clipboard'}
      className="tip pressable flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-text-faint"
    >
      {copied ? <Check size={14} strokeWidth={1.6} /> : <Copy size={14} strokeWidth={1.6} />}
    </button>
  )
}
