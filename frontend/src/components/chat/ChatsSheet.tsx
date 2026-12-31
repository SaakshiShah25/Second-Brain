import { useState } from 'react'
import { MessageSquarePlus, Pencil, Search, Trash2 } from 'lucide-react'
import { useChatSession } from '../../chat/ChatSessionContext'
import { friendlyDate, isoLocal } from '../../lib/dates'
import { showError } from '../../lib/errorDialog'
import { matchesAll, tokens } from '../../lib/search'
import Button from '../Button'
import ConfirmDialog from '../ConfirmDialog'
import { Input } from '../fields'
import Sheet from '../Sheet'

// Every chat, newest first: open one, name it, delete it, or start another.
export default function ChatsSheet({ onClose, spaceName }: { onClose: () => void; spaceName: (id: number | null) => string | undefined }) {
  const { chats, current, open, start, rename, remove } = useChatSession()
  const [query, setQuery] = useState('')
  const [naming, setNaming] = useState<{ id: string; title: string } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const words = tokens(query)
  const shown = words.length ? chats.filter((c) => matchesAll(words, [c.title, ...(c.messages ?? []).map((m) => m.content)])) : chats
  return (
    <Sheet onClose={onClose} title="Chats" tall drawer>
      <Button
        variant="primary"
        block
        className="mb-3"
        onClick={() => {
          start()
          onClose()
        }}
      >
        <MessageSquarePlus size={18} strokeWidth={2} /> New chat
      </Button>
      {chats.length > 6 && (
        <label className="relative mb-3 block">
          <Search size={17} strokeWidth={2} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-text-faint" />
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats" aria-label="Search chats" style={{ paddingLeft: '2.5rem' }} />
        </label>
      )}
      <ul className="flex flex-col">
        {shown.map((c) => (
          <li key={c.id} className={`flex items-center rounded-xl ${c.id === current.id ? 'bg-bg-elevated' : ''}`}>
            {naming?.id === c.id ? (
              <form
                className="flex-1 p-1.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  rename(c.id, naming.title)
                  setNaming(null)
                }}
              >
                <Input value={naming.title} maxLength={100} autoFocus aria-label="Name of this chat" enterKeyHint="done" onChange={(e) => setNaming({ id: c.id, title: e.target.value })} onBlur={() => setNaming(null)} />
              </form>
            ) : (
              <>
                <button
                  type="button"
                  aria-current={c.id === current.id ? 'true' : undefined}
                  onClick={() => {
                    open(c.id)
                    onClose()
                  }}
                  className="pressable min-w-0 flex-1 px-3 py-2.5 text-left"
                >
                  <span className="block truncate text-[0.9375rem] font-medium">{c.title || 'New chat'}</span>
                  <span className="block text-[0.8125rem] text-text-faint">{[friendlyDate(isoLocal(new Date(c.updatedAt))), c.space ? spaceName(c.space) : undefined].filter(Boolean).join(' · ')}</span>
                </button>
                <button type="button" aria-label={`Rename ${c.title}`} onClick={() => setNaming({ id: c.id, title: c.title })} className="pressable flex h-10 w-9 items-center justify-center text-text-faint">
                  <Pencil size={16} strokeWidth={2} />
                </button>
                <button type="button" aria-label={`Delete ${c.title}`} onClick={() => setDeleting(c.id)} className="pressable mr-1 flex h-10 w-9 items-center justify-center text-text-faint">
                  <Trash2 size={16} strokeWidth={2} />
                </button>
              </>
            )}
          </li>
        ))}
        {shown.length === 0 && <li className="py-6 text-center text-[0.9375rem] text-text-muted">{words.length ? 'No chat matches that.' : 'Your chats will be listed here.'}</li>}
      </ul>
      {deleting && (
        <ConfirmDialog
          title="Delete this chat?"
          message="Only the conversation is deleted. Notes and to-dos you saved in it stay. This cannot be undone."
          confirmLabel="Delete chat"
          busy={busy}
          busyLabel="Deleting…"
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setBusy(true)
            remove(deleting)
              .catch(showError)
              .finally(() => {
                setBusy(false)
                setDeleting(null)
              })
          }}
        />
      )}
    </Sheet>
  )
}
