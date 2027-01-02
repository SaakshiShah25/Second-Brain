import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState, type Editor, type NodeViewProps } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { useQuery } from '@tanstack/react-query'
import { Bold, Code, Heading1, Heading2, Heading3, ImagePlus, Italic, Link2, List, ListChecks, ListOrdered, Minus, Pilcrow, Quote, Strikethrough, Type, Undo2, type LucideIcon } from 'lucide-react'
import { documentFile } from '../../api/documents'
import Button from '../Button'
import { Input } from '../fields'
import Sheet from '../Sheet'
import { toast } from '../Toast'

// A picture in a note is one of the person's own documents ("doc:12"): its file is asked for with their sign-in, never by a public address.
const ownFile = (src: string) => Number(/^doc:(\d+)$/.exec(src)?.[1]) || null

function PictureView({ node, selected }: NodeViewProps) {
  const id = ownFile(String(node.attrs.src ?? ''))
  const { data, isError } = useQuery({
    queryKey: ['document-file', id],
    meta: { handlesOwnErrors: true },
    retry: false,
    queryFn: async () => URL.createObjectURL(await documentFile(id!)),
    enabled: id !== null,
    staleTime: Infinity,
    gcTime: Infinity,
  })
  return (
    <NodeViewWrapper className={`note-picture ${selected ? 'is-selected' : ''}`}>
      {data ? <img src={data} alt={node.attrs.alt ?? ''} /> : <span className="block rounded-xl bg-bg-elevated px-4 py-6 text-center text-[0.875rem] text-text-muted">{isError || !id ? 'This picture is not here any more' : 'Loading picture…'}</span>}
    </NodeViewWrapper>
  )
}

const Picture = Image.extend({ addNodeView: () => ReactNodeViewRenderer(PictureView) })

interface Block {
  label: string
  words: string
  icon: LucideIcon
  run: (e: Editor) => void
}
const BLOCKS: Block[] = [
  { label: 'Text', words: 'text paragraph', icon: Type, run: (e) => e.chain().focus().setParagraph().run() },
  { label: 'Big heading', words: 'heading title h1 big', icon: Heading1, run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { label: 'Heading', words: 'heading h2', icon: Heading2, run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { label: 'Small heading', words: 'heading h3 small', icon: Heading3, run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { label: 'Checklist', words: 'checklist todo task tick', icon: ListChecks, run: (e) => e.chain().focus().toggleTaskList().run() },
  { label: 'Bullet list', words: 'bullet list points', icon: List, run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: 'Numbered list', words: 'number list ordered', icon: ListOrdered, run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: 'Quote', words: 'quote', icon: Quote, run: (e) => e.chain().focus().toggleBlockquote().run() },
  { label: 'Code', words: 'code', icon: Code, run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { label: 'Line', words: 'line divider rule', icon: Minus, run: (e) => e.chain().focus().setHorizontalRule().run() },
]

interface Slash {
  query: string
  from: number
  to: number
  left: number
  top: number
}

// "/" at the start of a line, with whatever was typed after it.
function slashAt(editor: Editor): Slash | null {
  const { $from, empty } = editor.state.selection
  if (!empty || $from.parent.type.name !== 'paragraph') return null
  const m = /^\/([\w ]{0,20})$/.exec($from.parent.textBetween(0, $from.parentOffset))
  if (!m) return null
  const at = editor.view.coordsAtPos($from.pos)
  return { query: m[1].toLowerCase(), from: $from.start(), to: $from.pos, left: at.left, top: at.bottom }
}

export default function NoteEditor({ initial, onChange, onPicture, autoFocus, placeholder, writer, mic, bar }: { initial: string; onChange: (markdown: string) => void; onPicture?: (file: File) => Promise<{ id: number; title: string }>; autoFocus?: boolean; placeholder?: string; writer?: MutableRefObject<((words: string) => void) | null>; mic?: ReactNode; bar?: ReactNode }) {
  const [slash, setSlash] = useState<Slash | null>(null)
  const [picked, setPicked] = useState(0)
  const [linking, setLinking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const files = useRef<HTMLInputElement>(null)
  const change = useRef(onChange)
  change.current = onChange
  const choices = slash ? BLOCKS.filter((b) => slash.query.trim().split(' ').every((w) => b.words.includes(w) || b.label.toLowerCase().includes(w))) : []
  // The editor keeps the functions it was given first, so they read the latest state from here.
  const now = useRef({ choices, picked, slash, add: addPicture })
  now.current = { choices, picked, slash, add: addPicture }

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ underline: false, link: { openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto', 'tel'], HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Picture,
      Placeholder.configure({ placeholder: placeholder ?? 'Write, or type / for headings and lists' }),
      Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
    ],
    content: initial,
    contentType: 'markdown',
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: { class: 'note-body', 'aria-label': 'Note', role: 'textbox', 'aria-multiline': 'true' },
      handleKeyDown: (_view, e) => {
        const s = now.current
        if (!s.slash || !s.choices.length) return false
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          setPicked((s.picked + (e.key === 'ArrowDown' ? 1 : -1) + s.choices.length) % s.choices.length)
          return true
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          choose(s.choices[Math.min(s.picked, s.choices.length - 1)])
          return true
        }
        if (e.key === 'Escape') {
          setSlash(null)
          return true
        }
        return false
      },
      handleClick: (_view, _pos, e) => {
        const a = (e.target as Element).closest('a')
        if (!a?.href || !(e.metaKey || e.ctrlKey)) return false
        window.open(a.href, '_blank', 'noopener')
        return true
      },
      handlePaste: (_view, e) => {
        const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
        if (!file || !onPicture) return false
        void now.current.add(file)
        return true
      },
    },
    onUpdate: ({ editor: e }) => {
      change.current(e.getMarkdown())
      setSlash(slashAt(e))
      setPicked(0)
    },
    onSelectionUpdate: ({ editor: e }) => setSlash(slashAt(e)),
    onBlur: () => window.setTimeout(() => setSlash(null), 150),
  })

  function choose(b: Block) {
    const s = now.current.slash
    if (!editor || !s) return
    editor.chain().focus().deleteRange({ from: s.from, to: s.to }).run()
    b.run(editor)
    setSlash(null)
  }

  async function addPicture(file: File) {
    if (!onPicture || !editor) return
    setBusy(true)
    try {
      const doc = await onPicture(file)
      editor.chain().focus().setImage({ src: `doc:${doc.id}`, alt: doc.title.replace(/[[\]]/g, '') }).run()
    } catch {
      toast('That picture couldn’t be added. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: !!e?.isActive('bold'),
      italic: !!e?.isActive('italic'),
      strike: !!e?.isActive('strike'),
      heading: !!e?.isActive('heading'),
      bullet: !!e?.isActive('bulletList'),
      number: !!e?.isActive('orderedList'),
      task: !!e?.isActive('taskList'),
      link: !!e?.isActive('link'),
      undo: !!e?.can().undo(),
    }),
  })

  // Words said aloud go in where the writing was, or at the end when nothing has been written yet on this visit.
  const written = useRef(false)
  useEffect(() => {
    if (!editor || !writer) return
    const seen = () => (written.current = true)
    editor.on('focus', seen)
    writer.current = (words) => {
      const parts = words.split(/\n+/).map((p) => p.trim()).filter(Boolean)
      if (!parts.length) return
      if (!written.current) editor.commands.setTextSelection(editor.state.doc.content.size)
      const { $from } = editor.state.selection
      const before = $from.parent.textBetween(0, $from.parentOffset)
      const text = `${before && !/\s$/.test(before) ? ' ' : ''}${parts[0]}`
      editor.chain().insertContent({ type: 'text', text }).run()
      if (parts.length > 1) editor.commands.insertContent(parts.slice(1).map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })))
      editor.commands.scrollIntoView()
    }
    return () => {
      editor.off('focus', seen)
      writer.current = null
    }
  }, [editor, writer])

  useEffect(() => () => setSlash(null), [])
  if (!editor) return null
  const tool = (label: string, Icon: LucideIcon, active: boolean | undefined, run: () => void, disabled = false): ReactNode => (
    <button
      key={label}
      type="button"
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      // Kept from taking the cursor out of the note (and closing the phone's keyboard).
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
      className={`pressable flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg disabled:opacity-30 ${active ? 'bg-accent-soft text-accent' : 'text-text-muted'}`}
    >
      <Icon size={19} strokeWidth={2} />
    </button>
  )
  return (
    <>
      <EditorContent editor={editor} className="flex flex-1 flex-col [&>div]:flex-1" />
      <div className="sticky bottom-0 z-10 -mx-4 mt-4 -mb-6 border-t border-border bg-bg px-3 py-1.5 lg:mx-0 lg:mb-0 lg:px-0">
      {bar}
      <div className={`items-center gap-2 ${bar ? 'hidden' : 'flex'}`}>
      <div role="toolbar" aria-label="Format" className="no-scrollbar flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
        {tool('Checklist', ListChecks, on?.task, () => editor.chain().focus().toggleTaskList().run())}
        {tool('Heading', on?.heading ? Pilcrow : Heading2, on?.heading, () => editor.chain().focus().toggleHeading({ level: 2 }).run())}
        {tool('Bold', Bold, on?.bold, () => editor.chain().focus().toggleBold().run())}
        {tool('Italic', Italic, on?.italic, () => editor.chain().focus().toggleItalic().run())}
        {tool('Bullet list', List, on?.bullet, () => editor.chain().focus().toggleBulletList().run())}
        {tool('Numbered list', ListOrdered, on?.number, () => editor.chain().focus().toggleOrderedList().run())}
        {tool('Link', Link2, on?.link, () => setLinking(String(editor.getAttributes('link').href ?? '')))}
        {onPicture && tool(busy ? 'Adding the picture' : 'Picture', ImagePlus, false, () => files.current?.click(), busy)}
        {tool('Strike through', Strikethrough, on?.strike, () => editor.chain().focus().toggleStrike().run())}
        {tool('Undo', Undo2, false, () => editor.chain().focus().undo().run(), !on?.undo)}
      </div>
      {mic}
      </div>
      </div>
      <input
        ref={files}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void addPicture(file)
        }}
      />
      {slash && choices.length > 0 && (
        <ul
          role="listbox"
          aria-label="Insert"
          className="fixed z-40 max-h-64 w-56 overflow-y-auto rounded-2xl border border-border bg-bg-card p-1.5 shadow-float"
          style={{ left: Math.max(8, Math.min(slash.left, window.innerWidth - 232)), ...(slash.top + 268 > (window.visualViewport?.height ?? window.innerHeight) ? { bottom: window.innerHeight - slash.top + 28 } : { top: slash.top + 6 }) }}
        >
          {choices.map((b, i) => (
            <li key={b.label} role="option" aria-selected={i === picked}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(b)} className={`pressable flex h-10 w-full items-center gap-3 rounded-xl px-2.5 text-left text-[0.9375rem] ${i === picked ? 'bg-bg-elevated' : ''}`}>
                <b.icon size={17} strokeWidth={2} className="text-text-muted" /> {b.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {linking !== null && (
        <Sheet onClose={() => setLinking(null)} title="Link">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const said = linking.trim()
              const href = /^(?:https?:\/\/|mailto:|tel:)/i.test(said) ? said : `https://${said}`
              setLinking(null)
              if (!said) return void editor.chain().focus().extendMarkRange('link').unsetLink().run()
              if (editor.state.selection.empty && !on?.link) editor.chain().focus().insertContent([{ type: 'text', text: said, marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).run()
              else editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
            }}
          >
            <Input value={linking} onChange={(e) => setLinking(e.target.value)} inputMode="url" placeholder="Paste the address" aria-label="Address" autoFocus enterKeyHint="done" />
            <Button type="submit" variant="primary" block className="mt-4">
              {on?.link && !linking.trim() ? 'Remove the link' : 'Save'}
            </Button>
          </form>
        </Sheet>
      )}
    </>
  )
}
