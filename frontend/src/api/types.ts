import type { DocumentAnswer, LinkCardData } from './documents'

// Mirrors api/schemas.py + the response shapes of the FastAPI backend.

export type TaskOwner = 'me' | 'them'

// daily | weekdays | weekly | monthly | yearly | hours:N (an "every N hours" routine)
export type Repeat = string

// A named pile of items - Movies, Books, Groceries, Birthdays. The main Tasks list is not one of
// these: it's every item whose list_id is null.
export interface ItemList {
  id: number
  name: string
  emoji: string | null
  position: number | null
  created_at: string
  initiative_id?: number | null // the space it lives in (needs migration 43); null = none yet
}

// Every to-do and list entry is a Task (an "item").
export interface TaskLink {
  url: string
  title: string
  image: string | null
  source: string | null
  kind: 'watch' | 'read' | 'listen' | 'buy' | 'visit' | 'open' // open: only what a to-do needs (lib/taskLink.ts)
  minutes: number | null
  by: string | null
  tags?: string[]
}

export interface Task {
  id: number
  interaction_id: number | null // the note it came from; null for an item captured on its own
  description: string
  due_date: string | null
  due_time?: string | null // HH:MM(:SS), only when the deadline has a time of day
  status: 'open' | 'done'
  owner: TaskOwner
  // The next three exist once scripts/migration_38_task_options.sql has run.
  priority?: 'high' | 'normal' | 'low'
  remind_on?: string | null // the day (YYYY-MM-DD) to get a push about this task
  remind_time?: string | null // HH:MM(:SS) that day; null = 9 AM (needs migration 41)
  remind_before?: number | null // minutes before the due time to be reminded (needs migration 45)
  remind_email?: boolean // the reminder also goes out by email (needs migration 66)
  initiative_id?: number | null // the task's own category (it can be moved without moving its note); null = Others
  // The next four exist once scripts/migration_40_lists.sql has run.
  list_id?: number | null
  item_list?: { id: number; name: string; emoji: string | null } | null
  repeat?: Repeat | null
  detail?: string | null
  sort_order?: number | null // its place among the ones beside it once it was dragged (needs migration 68)
  // A saved link (needs migration 57).
  link?: TaskLink | null
  // In a space shared with others (api/sharing.ts): who added it, and who it was given to. Empty = you.
  added_by_name?: string
  assignee?: string | null
  assignee_name?: string
  created_at: string
  interaction?: {
    id: number
    date: string | null
    summary: string | null
    initiative: { id: number; name: string } | null
  } | null
}

export interface TaskCounts {
  overdue: number
  due_soon: number
  open: number
  done: number
}

export interface TasksResponse {
  tasks: Task[]
  counts: TaskCounts
}

export type TaskFilter = 'overdue' | 'due_soon' | 'open' | 'done' | 'all'

// ---------- Initiatives (user-managed note categories) ----------

export interface Initiative {
  id: number
  name: string
  color: string | null
  privacy?: 'smart' | 'private' // private: no AI reads it. Absent until migration 63
  created_at: string
}

// Something in a Private space that has the words of a question.
export interface PrivateMatch {
  kind: 'note' | 'task' | 'document'
  id: number
  text: string
  date: string | null
  space_id: number
}

export interface Interaction {
  id: number
  initiative_id: number | null // which user-managed initiative this note belongs to, if any - null = Uncategorized
  initiative?: { id: number; name: string; color: string | null } | null
  raw_text: string
  added_by_name?: string // written by someone the space is shared with
  date: string | null
  location: string | null
  summary: string
  topics: string[]
  created_at: string
  tasks?: Task[]
  // Opt-in device location captured at logging time (see ChatInput.tsx) -
  // distinct from `location` above, which is whatever the note's TEXT says.
  geo_lat: number | null
  geo_lng: number | null
  geo_address: string | null
  maps_url: string | null
  decisions: string[]
  concerns: string[]
  // Set when the note was logged: the topic label its points are grouped under on the initiative's page.
  extracted_facts?: { section?: string } | null
  // One message that touched several initiatives is saved as one note per initiative; the first holds the
  // original text and the rest point at it (`source_id`). `raw_text` is already filled in from it. `also_in` names
  // the other initiatives the same message went to, and `shared_original` is true when deleting this note also
  // deletes those others.
  source_id?: number | null
  also_in?: string[]
  shared_original?: boolean
}

// One message can cover several subjects, so it is saved as one note per part, each under its own initiative
// (api/routers/capture.py). `parts` has one entry per note created.
// What a capture saved as an item (a to-do, a list entry, a routine, a date).
export interface CreatedItem {
  id: number
  description: string
  due_date: string | null
  due_time?: string | null
  priority?: 'high' | 'normal' | 'low'
  remind_before?: number | null // minutes before the due time
  remind_on?: string | null
  remind_time?: string | null
  owner: TaskOwner
  repeat?: Repeat | null
  list_id?: number | null
  list_name?: string | null
  list_emoji?: string | null
}

export interface CapturePart {
  // null when the part was only items ("add Dune to my reading list") - nothing kept as a note
  interaction_id: number | null
  note_saved?: boolean
  initiative_id: number | null
  // Only ever set when initiative_id is null - a proposed name for a new initiative this part seems to be
  // about, for the frontend to offer as "add this as a new initiative?" (see ChatPage.tsx).
  // Set on this device after the user changes where the part went ("Filed under Health - its 2 tasks moved too").
  change_note?: string
  // True when this was the person's first note and the space it went to was made for them (api/routers/capture.py).
  space_created?: boolean
  suggested_initiative: string | null
  // The existing initiative this part WAS filed under, by name - null means Others.
  initiative_name: string | null
  summary: string
  tasks_created: CreatedItem[]
  skipped_due_dates: { description: string; raw_due_date: string }[]
  decisions: string[]
  concerns: string[]
}

// ---------- People (who a note or to-do involves) ----------

export interface CapturedPerson {
  id: number
  name: string
  new: boolean // added by this capture
  facts: { id: number; text: string }[]
  note_ids: number[]
  task_ids: number[]
}

export interface PersonCandidate {
  id: number
  name: string
  hint: string // what tells them apart: relation, role, company
}

export interface PersonQuestion {
  pending_id: number
  name: string
  candidates: PersonCandidate[]
  text?: string // for a "confirm" question: "Priya's birthday is saved as 12 March. This note says 14 March. Update it?"
}

export interface CapturedPeople {
  linked: CapturedPerson[]
  ask: PersonQuestion[] // "which Priya?"
  offer: { pending_id: number; name: string }[] // "add Ravi to People?"
  confirm?: { pending_id: number; name: string; text: string }[] // "her birthday is saved as ... - update it?"
}

export interface PersonRow {
  id: number
  name: string
  aliases: string[]
  relation: string
  role: string
  company: string
  notes?: number
  open_tasks?: number
  last_noted?: string | null
  next?: PersonUpcoming | null // the soonest thing in the next 30 days
}

export interface PeopleResponse {
  supported: boolean // false until scripts/migration_52_people.sql has run
  people: PersonRow[]
  pending: (PersonQuestion & { kind: 'ask' | 'offer' | 'confirm' })[]
}

export interface PersonFact {
  id: number
  text: string
  value: string
  own: boolean // about the person, not somebody in their family
  type: string
  kind: 'fixed' | 'current' | 'set' | 'temporary'
  noted_on: string | null
  since: string | null // since when it is true, when the note said
  until: string | null // when it stopped (history) or will stop (temporary)
  note_id: number | null
  task_id: number | null // a birthday or anniversary: its yearly reminder
}

// Something dated coming up with a person in the next 30 days (people_brief.upcoming): a birthday, a to-do, a trip they are on.
export interface PersonUpcoming {
  kind: 'date' | 'todo' | 'away'
  label: string
  date: string
  in_days: number
  task_id: number | null
}

// The newest note that has something about a person, and the lines of it that are about them.
export interface LastConversation {
  found: boolean
  note_id?: number
  date?: string | null
  logged_at?: string | null
  days_ago?: number | null
  space?: string
  initiative_id?: number | null
  lines?: string[]
}

// "Before you meet": a few sentences and points written from what is saved.
export interface PersonBrief {
  empty: boolean
  cached: boolean
  summary: string
  points: string[]
}

export interface PersonAnswer {
  answered: boolean
  answer: string
  sources: AnswerSource[]
}

export interface PersonProfile {
  person: PersonRow
  upcoming: PersonUpcoming[]
  meetings: { id: number; title: string; date: string; place: string | null; summary: string }[]
  facts: PersonFact[]
  history: PersonFact[] // what was true before: a job that was replaced, something that ended
  dates: { task_id: number | null; from_fact?: boolean; description: string; date: string | null }[]
  tasks: Task[]
  notes: {
    id: number
    date: string | null
    summary: string
    raw_text: string
    decisions: string[]
    concerns: string[]
    initiative_id: number | null
  }[]
  last_noted: string | null
}

export interface CaptureSavedResult {
  status: 'saved'
  people?: CapturedPeople | null
  parts: CapturePart[]
  date_warning: string | null
  skipped_due_dates: { description: string; raw_due_date: string }[]
  geo_address: string | null
  maps_url: string | null
}

export type CaptureResult = CaptureSavedResult

// One item the answer relied on (agent.py) - shown as a tappable chip.
export interface AnswerSource {
  ref: string
  kind: 'note' | 'task' | 'person' | 'document'
  id: number
  title: string
  date: string | null
  // Where it lives, so a tap can open it there: the space, and whether it is a list entry (the space's Lists part).
  space_id?: number | null
  in_list?: boolean
}

export interface AskAnsweredResult {
  status: 'answered'
  answer: string
  sources?: AnswerSource[]
}

export type AskResult = AskAnsweredResult

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  // When it was sent (ISO time), for the date headings in the chat. Missing on messages saved before this was recorded.
  at?: string
  sources?: AnswerSource[]
  // A short status line from the app itself ("Added X and tagged this note", an error) -
  // nothing worth copying, so it gets no copy button.
  status?: boolean
  // ...unless it answers a question without the server (offline, from what is on the phone): that can be copied like any answer.
  answer?: boolean
  // Set on the "that's not something I can help with" reply: the original text, so it can be
  // saved as a note instead with one tap.
  saveAsNote?: string
  // The structured reply to a logged note (rendered as coloured sections); `content` keeps a plain-text copy.
  capture?: CaptureSavedResult
  // Set once the user took back everything this capture saved (see CaptureReply's Undo).
  undone?: boolean
  // A question the app is waiting on before doing something it can't take back ("Delete the space Work?") - shown as
  // Yes / No buttons under the message until answered.
  confirm?: ConfirmDelete
  // Files that were asked for, and a link that was just saved.
  documents?: DocumentAnswer
  link?: LinkCardData
  // Shows something out of a Private space: never sent along with the next question (the conversation goes to the AI).
  private?: boolean
  waiting?: string // written with no internet: the id of the queued message (lib/outbox.ts)
  privateMatches?: PrivateMatch[]
}

export interface ConfirmDelete {
  action: 'delete_space'
  id: number
  name: string
}

// ---------- Unified chat (single thread, no mode tabs) ----------
// POST /api/chat classifies each message as capture-intent, ask-intent,
// or "blocked" (failed the moderation check, or out of scope for what
// this product does - a joke/story/code request, not a note or a
// question about the user's own data) - see api/routers/chat.py's
// docstring.

export type ChatCaptureResult = { intent: 'capture'; private?: boolean } & CaptureResult
export type ChatAskResult = { intent: 'ask'; documents?: DocumentAnswer; private?: boolean; private_matches?: PrivateMatch[] } & AskResult
export interface ChatBlockedResult {
  intent: 'blocked'
  status: 'answered'
  reason: 'unsafe' | 'out_of_scope' | 'unavailable' | 'question' | 'smalltalk'
  answer: string
}
// "Create a reading list in Personal" / "make a space called Health": an instruction to the app, carried out. `capture`
// is set when the message went on to add something ("...and add Dune").
export interface ChatCommandResult {
  intent: 'command'
  status: 'answered'
  answer: string
  private?: boolean
  changed: ('lists' | 'initiatives' | 'boards')[]
  capture?: CaptureSavedResult
  confirm?: ConfirmDelete
  link?: LinkCardData
}
export type ChatResult = ChatCaptureResult | ChatAskResult | ChatBlockedResult | ChatCommandResult

// ---------- Settings (theme, font size, Terms of Service) ----------

export type Theme = 'dark' | 'light'
export type FontSize = 'small' | 'default' | 'large'
export type UsageMode = 'work' | 'personal' | 'both'

export interface EmailChoice {
  morning_on: boolean
  morning_time: string
  timezone: string | null // where the person is; null = never told
  sends?: boolean // false: this copy of the app only keeps the choice (localhost), the live one sends
}

export interface UserPreference {
  user_id: string
  theme: Theme
  font_size: FontSize
  terms_accepted_at: string | null
  tour_completed_at: string | null
  // null = not asked yet (triggers the onboarding question). Absent
  // entirely (undefined) until schema.sql section 25 is applied - the
  // feature stays dormant then; see lib/usageMode.ts.
  usage_mode?: UsageMode | null
  offline?: boolean // the server takes changes made with no internet (only GET /api/settings says so)
  email?: EmailChoice | null // null: not offered here (migration 66 has not run)
  updated_at: string
}
