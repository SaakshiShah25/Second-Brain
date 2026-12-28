import { useEffect, useRef, useState } from 'react'
import { ArrowDown, CalendarDays, ChevronLeft, Eraser, ListTodo, MapPin, MessageCircleQuestion, Mic, X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useSearchParams } from 'react-router-dom'
import { stopMessage, useChat, useInvalidateOnCapture, whatBecameOf } from '../api/chat'
import { api, ApiError } from '../api/client'
import { useInitiatives } from '../api/initiatives'
import StartMeetingSheet from '../components/meetings/StartMeetingSheet'
import { showError } from '../lib/errorDialog'
import { canRecordMeetings } from '../lib/meetingRecorder'
import { upgradeShown, whenUpgraded } from '../lib/upgrade'
import type { CaptureSavedResult, ChatMessage, ChatResult, PeopleResponse, PersonProfile } from '../api/types'
import ConfiaLogo from '../components/ConfiaLogo'
import ConfirmDialog from '../components/ConfirmDialog'
import { ProfileButton } from '../components/PageHeader'
import Greeting from '../components/Greeting'
import NowCards from '../components/NowCards'
import Sheet from '../components/Sheet'
import ChatBubble from '../components/chat/ChatBubble'
import TypingIndicator from '../components/chat/TypingIndicator'
import ChatInput, { type ChatInputHandle } from '../components/chat/ChatInput'
import UploadSheet from '../components/documents/UploadSheet'
import ReportSheet from '../components/ReportSheet'
import { formatSavedMessage } from '../lib/savedMessage'
import { answerOffline } from '../lib/offlineAnswers'
import { looksLikeQuestion } from '../lib/outboxRules'
import { sayError } from '../lib/plainWords'
import { wentWell } from '../lib/wentWell'
import { canQueue, makeOp, queue } from '../lib/outbox'
import { todayIso } from '../lib/items'
import { useChatSession } from '../chat/ChatSessionContext'
import { deleteCapture } from '../lib/undoCapture'
import { useVoiceInput } from '../lib/useVoiceInput'
import { splitLeadingMention } from '../lib/mention'
import { isOffline } from '../lib/connection'
import { useUsageMode } from '../lib/usageMode'
import { groupChatByDay } from '../lib/chatDays'
import { useTasks } from '../api/tasks'
import { useNotes } from '../api/notes'
import { useNow } from '../api/boards'
import { useOpenSpace } from '../lib/useOpenSpace'

// One shared soft tint for every Home starter tile - the tiles are
// equal-weight shortcuts, so a different hue on each only added noise.
const STARTER_TINT = 'bg-accent-soft text-accent'

// The chips sit over the scrolling chat: a see-through tint lets the words behind show through,
// so the tint is mixed into the page colour to make an opaque one.
const SOLID_CHIP = { background: 'color-mix(in srgb, var(--sb-accent) 14%, var(--sb-bg))' }

// The conversation so far goes to the AI with a question. What came out of a Private space, or went into one, stays out of it,
// together with the message that brought it up.
function openHistory(messages: ChatMessage[], privateIds: Set<number>) {
  const closed = messages.map((m) => !!m.private || !!m.waiting || !!m.capture?.parts.some((p) => p.initiative_id !== null && privateIds.has(p.initiative_id)))
  return messages.filter((m, i) => !closed[i] && !(m.role === 'user' && closed[i + 1])).map(({ role, content }) => ({ role, content }))
}

// Home's conversation, and - with `spaceId` - a space's own (0 = Others): saved there, and answered from there first.
export default function ChatPage({ spaceId = null }: { spaceId?: number | null }) {
  const { messages, setMessages } = useChatSession(spaceId)
  const openSpace = useOpenSpace()
  const [params, setParams] = useSearchParams()
  const { data: now } = useNow()
  const nowCount = spaceId === null ? now?.cards.length ?? 0 : 0
  const [showNow, setShowNow] = useState(false)
  const { state: handed } = useLocation() as { state: { draft?: string } | null }
  const [inputText, setInputText] = useState(handed?.draft ?? '') // words shared from another app (SharePage)
  const [uploading, setUploading] = useState(false)
  const [meeting, setMeeting] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [stage, setStage] = useState<string | null>(null)
  const [selectedInitiativeId, setSelectedInitiativeId] = useState<number | null>(null)
  const { data: initiativeList = [], isSuccess: spacesKnown } = useInitiatives()
  const spaceName = spaceId === null ? null : spaceId === 0 ? 'Others' : initiativeList.find((i) => i.id === spaceId)?.name ?? 'this space'
  const selectedInitiative = initiativeList.find((i) => i.id === selectedInitiativeId) ?? null
  const privateIds = new Set(initiativeList.filter((i) => i.privacy === 'private').map((i) => i.id))
  const noAI = privateIds.has(spaceId ?? selectedInitiativeId ?? 0)
  const [pendingLocation, setPendingLocation] = useState<{ lat: number; lng: number } | null>(null)
  const [locationLoading, setLocationLoading] = useState(false)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const [reporting, setReporting] = useState<{ about: string; reply: string; tag?: string } | null>(null)
  const usage = useUsageMode()
  const queryClient = useQueryClient()

  const scrollAnchorRef = useRef<HTMLDivElement>(null)
  const chatInputRef = useRef<ChatInputHandle>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const sentId = useRef<string | null>(null) // the message being answered (Stop, and a dropped connection)
  const invalidate = useInvalidateOnCapture()

  const chatMutation = useChat()
  // For the date headings of older messages (lib/chatDays): when the things their replies saved were created.
  const { data: savedTasks } = useTasks('all')
  const { data: savedNotes } = useNotes()
  // Recording, pausing, cancelling and Whisper transcription - shared with the Today box (lib/useVoiceInput.ts).
  // The transcript goes into the input for the user to review; it is never sent on its own.
  const voice = useVoiceInput({
    setText: setInputText,
    onTranscript: (transcript) => {
      setInputText(transcript)
      chatInputRef.current?.focus()
    },
    onBusyChange: setIsBusy,
    spaceId: spaceId || selectedInitiativeId,
    closed: noAI,
  })
  const { isRecording, isPaused } = voice

  // Scrolls Layout's own scroll container all the way down, rather than
  // scrollIntoView on the anchor - the composer is sticky over the bottom
  // of that container, so aligning the anchor to the viewport's bottom
  // edge would leave the newest message hidden behind it.
  useEffect(() => {
    if (messages.length === 0 && !isBusy) return
    const scroller = scrollAnchorRef.current?.closest('#app-scroll')
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
  }, [messages, isBusy])

  // A long conversation: once you have scrolled well away from the bottom, a round arrow jumps back to the box.
  const [awayFromBottom, setAwayFromBottom] = useState(false)
  useEffect(() => {
    const scroller = scrollAnchorRef.current?.closest('#app-scroll') as HTMLElement | null
    if (!scroller) return
    const check = () => setAwayFromBottom(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 240)
    check()
    scroller.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check)
    return () => {
      scroller.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
    }
  }, [messages, isBusy])
  function jumpToBottom() {
    const scroller = scrollAnchorRef.current?.closest('#app-scroll')
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
  }

  function appendMessage(role: 'user' | 'assistant', content: string, extras: Partial<ChatMessage> = {}) {
    setMessages((prev) => [...prev, { role, content, at: new Date().toISOString(), ...extras }])
  }

  function toggleLocation() {
    if (pendingLocation) {
      setPendingLocation(null)
      return
    }
    if (!navigator.geolocation) {
      appendMessage('assistant', "This browser doesn't support location.", { status: true })
      return
    }
    setLocationLoading(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPendingLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setLocationLoading(false)
      },
      () => {
        appendMessage('assistant', "Couldn't get your location - check your browser's location permission for this site.", { status: true })
        setLocationLoading(false)
      },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  // The reply to a logged note. A proposed new space is offered inside the reply itself (CaptureReply), and
  // the user can change where any part went from there too.
  function handleSavedCapture(result: CaptureSavedResult, isPrivate = false) {
    appendMessage('assistant', formatSavedMessage(result), { capture: result, ...(isPrivate ? { private: true } : {}) })
    wentWell()
  }

  // Takes back everything one capture saved: its items, then its notes (deleting a note would take that
  // note's items with it anyway; standalone items need deleting one by one).
  async function undoCapture(index: number) {
    const capture = messages[index]?.capture
    if (!capture || messages[index].undone) return
    await deleteCapture(capture, queryClient)
    setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, undone: true } : m)))
  }

  // "Delete the space Work?" - Yes: delete it (its notes, to-dos and lists move to Others); No: leave it.
  async function confirmDelete(index: number) {
    const confirm = messages[index]?.confirm
    if (!confirm) return
    try {
      await api.delete(`/api/initiatives/${confirm.id}`)
    } catch (err) {
      showError(err)
      return
    }
    for (const key of ['initiatives', 'notes', 'tasks', 'lists']) queryClient.invalidateQueries({ queryKey: [key] })
    setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, confirm: undefined, content: `Deleted the space **${confirm.name}**. Its notes, to-dos and lists are now under Others.` } : m)))
  }

  function declineDelete(index: number) {
    const confirm = messages[index]?.confirm
    setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, confirm: undefined, content: `Okay - kept **${confirm?.name ?? 'the space'}**.` } : m)))
  }

  function handleChatResult(result: ChatResult, sentText: string) {
    if (result.intent === 'blocked') {
      // Failed the safety check, or asked for something this product
      // isn't built to do (a joke, code, a story) - either way, a plain message.
      appendMessage('assistant', result.answer, {
        status: true,
        // Only the "not something I can help with" refusal can be a misread to-do - not a safety block.
        ...(result.reason === 'out_of_scope' && sentText ? { saveAsNote: sentText } : {}),
      })
    } else if (result.intent === 'capture') {
      handleSavedCapture(result, result.private)
    } else if (result.intent === 'command') {
      // An instruction to the app (create a list / a space) that was carried out: say what happened.
      appendMessage('assistant', result.answer, { status: true, ...(result.confirm ? { confirm: result.confirm } : {}), ...(result.link ? { link: result.link } : {}), ...(result.private ? { private: true } : {}) })
      for (const what of result.changed) queryClient.invalidateQueries({ queryKey: [what] })
      if (result.capture) handleSavedCapture(result.capture, result.private)
    } else {
      appendMessage('assistant', result.answer, { ...(result.sources?.length ? { sources: result.sources } : {}), ...(result.documents ? { documents: result.documents } : {}), ...(result.private ? { private: true } : {}), ...(result.private_matches ? { privateMatches: result.private_matches } : {}) })
    }
  }

  // No internet: a question is answered from what is on this phone, anything else is kept here and sorted when it is back.
  async function submitOffline(text: string, asNote: boolean, toSpace: number | null) {
    if (!canQueue()) {
      appendMessage('assistant', "You're offline, so that wasn't sent. Your message is still in the box - send it once you're back online.", { status: true })
      setInputText((cur) => cur || text)
      return
    }
    const space = toSpace ?? selectedInitiativeId
    if (!asNote && looksLikeQuestion(text)) {
      const on = {
        tasks: savedTasks?.tasks ?? [], notes: savedNotes ?? [], spaces: initiativeList,
        people: queryClient.getQueryData<PeopleResponse>(['people'])?.people ?? [],
        profiles: queryClient.getQueriesData<PersonProfile>({ queryKey: ['people'] }).flatMap(([, p]) => (p?.person && p.facts ? [p] : [])),
      }
      appendMessage('user', text, { private: true })
      appendMessage('assistant', answerOffline(text, on, todayIso(), spaceId ?? toSpace), { status: true, private: true, saveAsNote: text })
      return
    }
    const op = makeOp('message', text, { text, initiative_id: space, space_id: spaceId || null, as_note: asNote, geo_lat: pendingLocation?.lat ?? null, geo_lng: pendingLocation?.lng ?? null }, { chat: spaceId })
    try {
      await queue(op)
    } catch {
      appendMessage('assistant', "That couldn't be kept on this phone. Your message is still in the box - send it once you're back online.", { status: true })
      setInputText((cur) => cur || text)
      return
    }
    appendMessage('user', text, { waiting: op.id })
    setPendingLocation(null)
    setSelectedInitiativeId(null)
  }

  // The connection dropped after this was sent, so it may well have been saved. Never "network error": something to save is kept
  // here under the same id and settles by itself (once, however often it is sent), and for a question the answer is fetched.
  async function afterDrop(id: string, text: string, asNote: boolean, toSpace: number | null, signal: AbortSignal) {
    if (canQueue() && (asNote || !looksLikeQuestion(text))) {
      const op = { ...makeOp('message', text, { text, initiative_id: toSpace ?? selectedInitiativeId, space_id: spaceId || null, as_note: asNote, geo_lat: pendingLocation?.lat ?? null, geo_lng: pendingLocation?.lng ?? null }, { chat: spaceId }), id }
      const kept = await queue(op).then(() => true, () => false)
      if (kept) {
        setMessages((prev) => {
          const at = prev.findLastIndex((m) => m.role === 'user' && m.content === text)
          return at < 0 ? [...prev, { role: 'user', content: text, at: new Date().toISOString(), waiting: id }] : prev.map((m, i) => (i === at ? { ...m, waiting: id } : m))
        })
        setPendingLocation(null)
        setSelectedInitiativeId(null)
        return
      }
    }
    setStage('reconnecting')
    const result = await whatBecameOf(id, signal)
    if (result) {
      if (result.intent === 'capture') invalidate()
      return handleChatResult(result, text)
    }
    appendMessage('assistant', "Your connection dropped, so that didn't go through. Your message is back in the box - send it again when you're online.", { status: true })
    setInputText((cur) => cur || text)
  }

  async function submitText(text: string, asNote = false, toSpace: number | null = null) {
    if (!text.trim() || isBusy) return
    if (isOffline()) return submitOffline(text, asNote, toSpace)
    const historyForRequest = openHistory(messages, privateIds)
    if (!asNote) appendMessage('user', text) // "save it as a note" re-sends text that is already on screen
    setIsBusy(true)
    const controller = new AbortController()
    abortControllerRef.current = controller
    const id = crypto.randomUUID()
    sentId.current = id
    try {
      const result = await chatMutation.mutateAsync({
        body: {
          id,
          text,
          history: historyForRequest,
          geoLat: pendingLocation?.lat,
          geoLng: pendingLocation?.lng,
          initiativeId: toSpace ?? selectedInitiativeId,
          spaceId: spaceId || null,
          asNote,
        },
        signal: controller.signal,
        onStage: setStage,
      })
      setPendingLocation(null) // one-shot per note, not sticky across future sends
      if (result.intent === 'capture') setSelectedInitiativeId(null) // likewise the chosen space
      handleChatResult(result, text)
      // Not processed because the AI was unavailable - hand the text back so
      // it can be sent again without retyping.
      if (result.intent === 'blocked' && result.reason === 'unavailable') setInputText((cur) => cur || text)
    } catch (sendingErr) {
      let err = sendingErr
      if (err instanceof ApiError && err.status === 0) {
        try {
          return await afterDrop(id, text, asNote, toSpace, controller.signal)
        } catch (later) {
          err = later
        }
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        appendMessage('assistant', '_Stopped._', { status: true })
      } else {
        // The backend's message already says where it failed (and gives a
        // reference code for real errors); hand the text back for a retry.
        // Out of allowance, with a bigger plan to move to: that sheet explains, and sends this once a plan is on.
        if (err instanceof ApiError && err.status === 402 && upgradeShown()) {
          setMessages((prev) => (prev[prev.length - 1]?.role === 'user' ? prev.slice(0, -1) : prev))
          whenUpgraded({
            text,
            onKept: () => setInputText(''),
            run: () => {
              setInputText('')
              submitRef.current(text, asNote, toSpace)
            },
          })
        } else appendMessage('assistant', sayError(err))
        showError(err)
        setInputText((cur) => cur || text)
      }
    } finally {
      setIsBusy(false)
      setStage(null)
      abortControllerRef.current = null
    }
  }

  // Opened by a mic button elsewhere (?mic=1) or by a card that asks something (?ask=...): do it once, then clean the address.
  const arrived = useRef(false)
  useEffect(() => {
    if (arrived.current) return
    const ask = params.get('ask')
    if (!ask && params.get('mic') !== '1') return
    if (spaceId && !spacesKnown) return // is it a Private one? Not a word is recorded before that is known
    arrived.current = true
    setParams({}, { replace: true })
    if (ask) submitText(ask)
    else voice.start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spacesKnown])

  // The message waits in the box and goes by itself once the plan is on (lib/upgrade.ts); by then this page has re-rendered.
  const submitRef = useRef(submitText)
  submitRef.current = submitText

  function stopRequest() {
    abortControllerRef.current?.abort()
    if (sentId.current) stopMessage(sentId.current)
  }

  const hasPending = false
  const showTyping = isBusy && !hasPending && !isRecording && !voice.isTranscribing
  const isEmpty = messages.length === 0 && !hasPending

  // Starters for the empty state - each one is a real shortcut into the
  // same flows the composer offers, not decorative copy - tailored to what
  // the account is used for (Settings > Using MyConfía for).
  function prefill(text: string) {
    setInputText(text)
    chatInputRef.current?.focus()
  }
  const starters = {
    work: [
      { icon: Mic, title: 'Log a meeting', body: 'Talk through what was said and agreed', onClick: () => voice.start() },
      { icon: ListTodo, title: 'Try your first reminder', body: '“Remind me to send Priya the deck by 5 today”', onClick: () => prefill('Remind me to send Priya the deck by 5 today') },
      { icon: MessageCircleQuestion, title: 'Ask your notes', body: '“What did I note about…”', onClick: () => prefill('What did I note about ') },
    ],
    personal: [
      { icon: Mic, title: 'Capture a thought', body: 'Say it out loud — I’ll sort it', onClick: () => voice.start() },
      { icon: ListTodo, title: 'Try your first reminder', body: '“Remind me to call mom tonight at 8”', onClick: () => prefill('Remind me to call mom tonight at 8') },
      { icon: MessageCircleQuestion, title: 'Ask your notes', body: '“What’s coming up this week?”', onClick: () => prefill('What’s coming up this week?') },
    ],
    both: [
      { icon: Mic, title: 'Talk it through', body: 'Record what happened or what’s on your mind', onClick: () => voice.start() },
      { icon: ListTodo, title: 'Try your first reminder', body: '“Remind me to call mom tonight at 8”', onClick: () => prefill('Remind me to call mom tonight at 8') },
      { icon: MessageCircleQuestion, title: 'Ask your notes', body: '“What’s overdue?”', onClick: () => prefill('What’s overdue?') },
    ],
  }[usage.mode]

  return (
    <div className="flex w-full flex-1 flex-col ">
      {/* Sticky: after a long conversation the profile button must still be in reach without scrolling back up. */}
      <header className="sticky top-0 z-20 -mx-4 -mt-2 flex h-[3.25rem] items-center gap-2 bg-bg px-4 pt-2">
        {spaceName !== null ? (
          <button type="button" onClick={() => openSpace(spaceId || null)} className="pressable -ml-2 flex h-9 min-w-0 items-center gap-0.5 pr-2 text-[1.0625rem] font-semibold tracking-[-0.02em]">
            <ChevronLeft size={24} strokeWidth={2} className="flex-shrink-0 text-accent" />
            <span className="truncate">{spaceName}</span>
          </button>
        ) : (
          <>
            <span className="flex h-8 w-8 items-center justify-center text-text lg:hidden">
              <ConfiaLogo size={24} />
            </span>
            <span className="text-[1.0625rem] font-semibold tracking-[-0.02em] lg:hidden">MyConfía</span>
          </>
        )}
        <span className="flex-1" />
        {messages.length > 0 && nowCount > 0 && (
          <button type="button" onClick={() => setShowNow(true)} className="pressable h-8 flex-shrink-0 rounded-full bg-accent-soft px-3 text-[0.8125rem] font-semibold text-accent">
            {nowCount} {nowCount === 1 ? 'reminder' : 'reminders'}
          </button>
        )}
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => setConfirmingClear(true)}
            disabled={isBusy}
            aria-label="Clear chat"
            data-tip="Clear chat"
            className="tip tip-below pressable flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-text-muted disabled:opacity-40 lg:hover:bg-bg-hover lg:hover:text-text"
          >
            <Eraser size={19} strokeWidth={1.9} />
          </button>
        )}
        {spaceName === null && <ProfileButton />}
      </header>

      {/* On a laptop the chat starts inside the header's row, so its first date sits level with "Clear chat" instead of
          leaving that row empty. */}
      <div className={`flex flex-1 flex-col gap-5 pt-4 pb-4 ${messages.length > 0 && spaceName === null && nowCount === 0 ? 'lg:-mt-[3.25rem]' : ''}`}>
        {isEmpty && spaceName !== null && (
          <div className="flex flex-1 flex-col justify-end pb-4 lg:justify-center">
            <p className="text-xl font-semibold tracking-tight">Ask or add in {spaceName}</p>
            <p className="mt-1.5 max-w-sm text-[0.9375rem] leading-relaxed text-text-muted">{noAI ? `This space is Private: what you write is filed by simple rules, and a question finds the things that have its words. No AI is asked.` : `What you say here is saved in ${spaceName}. Questions look here first, and it tells you if the answer came from elsewhere.`}</p>
          </div>
        )}
        {isEmpty && spaceName === null && (
          <div className="flex flex-1 flex-col justify-end pb-2 lg:justify-center lg:pb-16">
            <Greeting />
            <p className="mt-2 mb-6 max-w-xs text-[0.9375rem] leading-relaxed text-text-muted lg:max-w-xl lg:text-base">
              {usage.mode === 'personal'
                ? 'Jot down anything, or ask about what you’ve noted.'
                : 'Jot down a note or a task, or ask about what you’ve logged.'}
            </p>
            {nowCount > 0 && <NowCards />}
            <div className={`flex-col gap-2.5 lg:grid-cols-3 lg:gap-4 ${nowCount > 0 ? 'hidden' : 'flex lg:grid'}`}>
              {starters.map(({ icon: Icon, title, body, onClick }) => (
                <button
                  key={title}
                  type="button"
                  onClick={onClick}
                  disabled={isBusy}
                  className="pressable flex items-center gap-3.5 rounded-2xl border border-border bg-bg-card p-3.5 text-left shadow-card disabled:opacity-50 lg:flex-col lg:items-start lg:gap-3 lg:p-4"
                >
                  <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl ${STARTER_TINT}`}>
                    <Icon size={21} strokeWidth={2} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[0.9375rem] font-semibold">{title}</span>
                    <span className="block truncate text-sm text-text-muted lg:whitespace-normal lg:leading-snug">{body}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {groupChatByDay(messages, {
          tasks: new Map((savedTasks?.tasks ?? []).map((t) => [t.id, t.created_at])),
          notes: new Map((savedNotes ?? []).map((n) => [n.id, n.created_at])),
        }).map((day) => (
          <section key={day.key} aria-label={day.label || 'Messages'} className="flex flex-col gap-5">
            {/* A ruled line with the date in the accent colour: clearly a divider, not one more message bubble. It stays at
                the top while that day scrolls under it. (Inset on a laptop to leave the clear-chat button free.) */}
            {day.label && (
              <h2 className={`pointer-events-none sticky top-[3.25rem] z-30 flex items-center gap-3 bg-bg py-1.5 lg:top-3 ${nowCount > 0 ? 'lg:mx-28' : 'lg:mx-12'}`}>
                <span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-transparent to-accent/50" />
                <span className="flex items-center gap-1.5 whitespace-nowrap text-[0.75rem] font-bold uppercase tracking-[0.09em] text-accent">
                  <CalendarDays size={13} strokeWidth={2.4} />
                  {day.label}
                </span>
                <span aria-hidden="true" className="h-px flex-1 bg-gradient-to-l from-transparent to-accent/50" />
              </h2>
            )}
            {day.items.map(({ message: m, index: i }) => (
              <ChatBubble
                key={i}
                message={m}
                onSaveAsNote={i === messages.length - 1 && !isBusy ? (t) => submitText(t, true) : undefined}
                onCaptureChange={(capture) => setMessages((prev) => prev.map((msg, idx) => (idx === i ? { ...msg, capture } : msg)))}
                onUndo={m.capture && !m.undone ? () => undoCapture(i) : undefined}
                onConfirm={m.confirm ? () => confirmDelete(i) : undefined}
                onDecline={m.confirm ? () => declineDelete(i) : undefined}
                onReport={() => setReporting({ about: m.capture ? 'a saved note' : 'an answer', reply: m.content, tag: m.capture ? 'wrong_space' : 'wrong_answer' })}
              />
            ))}
          </section>
        ))}

        {showTyping && <TypingIndicator stage={stage} />}

        <div ref={scrollAnchorRef} />
      </div>

      {/* Sticky to the bottom of the app's scroll area (Layout's <main>),
          so it stays pinned above the tab bar while the conversation
          scrolls underneath - the fade keeps text from hard-clipping
          against it. */}
      {!hasPending && (
        <div className="sticky bottom-0 -mx-4 bg-gradient-to-t from-bg from-70% to-transparent px-4 pt-4 pb-1">
          {awayFromBottom && (
            <button
              type="button"
              onClick={jumpToBottom}
              aria-label="Go to the bottom"
              title="Go to the bottom"
              className="pressable added-in absolute -top-9 left-1/2 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full border border-border-strong bg-bg-card text-text shadow-card"
            >
              <ArrowDown size={20} strokeWidth={2.2} />
            </button>
          )}
          {selectedInitiative && (
            <div className="mb-2 flex">
              <span className="flex items-center gap-1.5 rounded-full border border-accent/30 py-1 pr-1 pl-2.5 text-xs font-medium text-accent" style={SOLID_CHIP}>
                Space: {selectedInitiative.name}{noAI && ' · no AI reads it'}
                <button
                  type="button"
                  onClick={() => setSelectedInitiativeId(null)}
                  aria-label="Remove space"
                  className="pressable flex h-5 w-5 items-center justify-center rounded-full"
                >
                  <X size={12} strokeWidth={2} />
                </button>
              </span>
            </div>
          )}
          {pendingLocation && (
            <div className="mb-2 flex">
              <span className="flex items-center gap-1.5 rounded-full border border-accent/30 py-1 pr-1 pl-2.5 text-xs font-medium text-accent" style={SOLID_CHIP}>
                <MapPin size={12} strokeWidth={2} /> Location attached
                <button
                  type="button"
                  onClick={() => setPendingLocation(null)}
                  aria-label="Remove location"
                  className="pressable flex h-5 w-5 items-center justify-center rounded-full"
                >
                  <X size={12} strokeWidth={2} />
                </button>
              </span>
            </div>
          )}
          <ChatInput
            ref={chatInputRef}
            value={inputText}
            onChange={setInputText}
            onSend={() => {
              // "@Work call the bank" typed out in full: filed straight into that space.
              const mention = splitLeadingMention(inputText, initiativeList)
              if (mention) {
                setInputText('')
                if (mention.rest) submitText(mention.rest, false, mention.space.id)
                else setSelectedInitiativeId(mention.space.id) // just "@Work": the space is chosen, the note comes next
                return
              }
              submitText(inputText)
              setInputText('')
            }}
            placeholder={
              spaceName !== null
                ? `Ask or add in ${spaceName}`
                : messages.length
                ? 'Reply, log or ask'
                : usage.mode === 'work'
                  ? 'Log a meeting or ask'
                  : usage.mode === 'personal'
                    ? 'Jot it down or ask'
                    : 'Log a note or ask'
            }
            disabled={isBusy && !isRecording}
            isBusy={isBusy}
            onStop={stopRequest}
            isRecording={isRecording}
            onToggleRecord={isRecording ? voice.stop : voice.start}
            micOff={noAI}
            isPaused={isPaused}
            onPauseRecord={voice.pause}
            onResumeRecord={voice.resume}
            onCancelRecord={voice.cancel}
            voiceProblem={voice.problem}
            onDismissVoiceProblem={voice.clearProblem}
            initiatives={spaceName === null ? initiativeList : undefined}
            selectedInitiativeId={selectedInitiativeId}
            onSelectInitiative={spaceName === null ? setSelectedInitiativeId : undefined}
            locationAttached={pendingLocation !== null}
            locationLoading={locationLoading}
            onToggleLocation={toggleLocation}
            onAddDocument={() => setUploading(true)}
            onRecordMeeting={canRecordMeetings() && !noAI ? () => setMeeting(true) : undefined}
          />
        </div>
      )}

      {showNow && (
        <Sheet onClose={() => setShowNow(false)} title="Reminders">
          <NowCards />
        </Sheet>
      )}

      {meeting && <StartMeetingSheet spaceId={spaceId || null} onClose={() => setMeeting(false)} />}

      {uploading && <UploadSheet spaceId={spaceId} onClose={() => setUploading(false)} />}

      {reporting && <ReportSheet about={reporting.about} reply={reporting.reply} initialTag={reporting.tag} onClose={() => setReporting(null)} />}

      {confirmingClear && (
        <ConfirmDialog
          title="Clear this chat?"
          message="This clears the chat on this device. Everything you logged stays saved in Today and Spaces."
          confirmLabel="Clear chat"
          onConfirm={() => {
            setMessages([])
            setConfirmingClear(false)
          }}
          onCancel={() => setConfirmingClear(false)}
        />
      )}
    </div>
  )
}
