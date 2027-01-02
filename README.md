# MyConfía — Version 1.0

A simple notes-and-tasks app you can talk or type to, with everything sorted into your own categories. Installable as a PWA.

**FastAPI backend** (`api/`) + **React / Vite / Tailwind frontend** (`frontend/`), on **Supabase**
(Postgres + pgvector + Auth), **Groq** (LLMs, Whisper) and **Cohere** (embeddings + rerank).

> Business-card scanning and the morning brief of earlier versions were removed from the UI **and** the backend.
> They still exist on the `ui-revamp-pwa` branch. Production setup (invite-only access, backups,
> alerts, the admin page) is in `PRODUCTION_SETUP.md`.

## Landing page

A visitor who is not signed in sees a landing page at the home address (and anyone can open it at `/welcome`): a one-line promise, a short animated demo (the finished result stays on screen for 12 seconds before it replays), a "messy Monday" that sorts itself into spaces (the sorted view stays on screen for about 12 seconds; the down arrow under the hero scrolls to it), four screens following one message (on a phone one at a time, with a quiet Back / dots / Next row under the screen - never over it; four across on a laptop; the Spaces screen has a "New space" button so the four examples don't look like the only ones), one worked example of asking about a note days later, six feature tiles in one size, three ways people use it, a task being ticked off in the sorted spaces, and a **Try it free** button (to sign-up, where **Continue with Google** now comes first and email second) next to a **LinkedIn** link. It has its own light/dark switch (kept in the same `sb-theme` setting the app uses). The installed app skips it and opens sign-in. Its pictures of the app are drawn in code in `components/landing/Screens.tsx` (made-up sample data); the page is `pages/LandingPage.tsx`, and its scroll sections (sort animation, ask examples, tiles, who it is for) are in `components/landing/Sections.tsx`.

## What it does

| | |
|---|---|
| **Chat input (Home)** | One box: type, or tap the mic and talk. It works out whether you are *logging a note* (or a to-do) or *asking a question* about what you logged. Recording can be paused or cancelled; you can pick a category and optionally attach your location. A capture becomes **items** (to-dos, list entries, routines, dates) and - only when there is something to remember - a note: "add Dune to my reading list" saves just the item, "met Priya, send her the deck" saves a note plus a to-do. The reply shows what went where, each line tappable, with a pencil to **change the space** and **Undo** for the whole thing. Instructions to the app are carried out, not logged: "create a reading list in Personal", "make a space called Health", "create a reading list and add Dune". In a long conversation, a round **down arrow** centred above the box (it appears once you scroll up) jumps to the bottom. |
| **My today** (`/my-today`; Home, the chats panel, the sidebar) | A page about the day (`lib/myToday.ts`, rules, no AI): one sentence, what is next and how soon, overdue (one tap moves it to today), the schedule with calendar events, to-dos, high-priority ones, what was given to others, tomorrow, coming up (`now_cards.py`) and one thing to rediscover. |
| **Calendar** (`/calendar`) | A month and the picked day: to-dos with a date (repeats included), reminders, birthdays and Google Calendar events (`lib/calendar.ts`, `google_link.between`). Google is read only and its events are never stored; what is added here is a to-do with a day and a time. |
| **Boards** | Every space is one page of cards (`boards.py`); tapping a card opens all of its kind, tapping a to-do opens that to-do; holding a card moves it, and so do to-dos and list entries inside (`task.sort_order`). The space's lists are one section under the to-dos, all of them, closed until tapped (`InitiativeThings`). Cards are views of what is saved there (to-dos, coming up, notes, people, birthdays) and cards with their own log (habit, counter, tracker, countdown). Add one by describing it; rules read the common ones, a small AI call the rest, and it is previewed first. A reading said in any chat (“Dad BP 130/85”) lands on its card without AI. Each space also has its own chat (`/spaces/:id/chat`) that saves there and looks there first. |
| **Documents** (You → Documents) | Files, encrypted by the app before they reach a private storage bucket and only ever read back through the API (`documents.py`, `api/routers/documents.py`). Per file: "Just keep it locked" (no AI, not in the search index) or "Read and file it" (Word, Excel and text by Groq; photos and PDFs only when `DOCUMENT_AI_KEY`, a **paid** Gemini key, is set; ID numbers are masked). "My passport and Mom's PAN card" is answered by rules, as files to share or one ZIP. Expiry dates make their own renewal to-do. A document is called what the person called it (“Sem 2 marksheet”); the standard name is used only when they said nothing more than its kind. Checklists (visa, home loan, rent, KYC) show what is there, missing or expired. IDs and locked files ask for the app PIN again if one is set. |
| **Links** | A pasted or shared link becomes an item on To watch / Articles / To buy / To listen / Places to visit with its title, picture, length and who suggested it (`links.py`, no AI). The server opens the page itself and refuses anything that isn't a public web address, on every redirect. Android: Share → MyConfía (`share_target` in `frontend/vite.config.ts`, `push-sw.js`, `/share`). |
| **To-dos** (`/today`, from My today or You) | What needs you, across every space. The Today view lists what needs you as a day, each time in a column on the right (sorted by due date unless you choose otherwise). Four views: **Today** (overdue and due today - timed things by time, routines, dates), **Upcoming** (the coming week and later - birthdays included), **Anytime** (the to-dos with no date) and **All** (every open to-do, a block per space - or just one space's when a chip is chosen - with a folded list of completed ones). The **search box** at the top finds any to-do, open or done, by its words, details, list or space. A to-do you tick turns green and stays in its place until you leave the page (the same on My today, on a space's page, on a list, on a person's page and for to-dos from shared spaces); ticking the last one of a section or a list brings a little confetti (`components/Celebrate.tsx`). Tap anything to open it: tick it off, edit it (wording, date, time, repeat, label, details), set its **priority** (high / normal / low colours its tick circle) and a **reminder**, move it to another space (or **press and hold, then drag it onto a space** - on Today and on a space's page - and you are asked whether its note should move too), flip who owes it, or delete it. The space chips at the foot (spaces with something in them first, unless you have ordered your spaces yourself) narrow any view to one space (picking one opens that space's **All** tab, so you see everything pending in it, not just what is due today), **and whatever you add in the box goes to that space** (unless you pick another for that one note with **@**). **The box at the foot** is a slim single row, like Home's (type, or tap the mic; the **@** button inside the box, or typing @, picks a space) and the only place to add a to-do on Today. It only ever **saves**: whatever you type or say becomes tasks and notes, a small card shows exactly what was filed (change its space, or Undo), and a question is not answered there - it is left in the box with a pointer to the Home tab. |
| **Labels** | Things you collect rather than finish - a movie, a book, groceries, a birthday, a routine - carry a label (Movies, Books, Groceries...) that the AI picks as you go. There is no separate Lists screen: they appear inside their space, grouped by label. Loose wording is merged (films / watchlist / movie list all mean Movies), so you never get three lists for one pile. Items can repeat (daily, weekdays, weekly, monthly, yearly, every N hours); ticking a repeating item moves it to its next date. |
| **Spaces** | Organised **by initiative**: a tile per initiative in its own colour, with how much it holds ("5 to-dos · 7 lists · 3 notes") and what is overdue or due today; tap one to open its page: everything extracted from its notes, as bullets grouped under a short topic label, with **Decisions:** and **Concerns:** as bold sub-lists under each, each bullet dated and tappable to open the note it came from. **All of that is extracted once, when a note is logged - opening Notes never calls an AI model.** "Source notes" lists the notes exactly as you wrote them; open one to read, edit or delete it. An initiative's page also gathers everything else that belongs to it - its open to-dos and its list entries ("🎬 Movies", "📚 Books") - so it is the whole map of what belongs where; each item's sheet has a Category row to change that in one tap, and the chips at the foot of Today and Lists narrow them to one category. Initiatives (name, colour, order) are yours to manage. **To delete a space on a phone, press and hold its tile and let go without moving it** (drag instead to reorder); on a laptop, right-click it. Its notes, to-dos and lists move to Others. The search box at the foot of the Spaces screen searches everything while you are on the list of spaces, and only that space once one is open ("Search in Fitness"). |
| **You** | Colour-coded tiles: My memory, My people, My meetings, My documents, My calendar, My to-dos, My links; then My context, other apps, plan, Settings, Privacy, Help and Send feedback. |
| **People** (You → My people) | Who your notes and to-dos involve, alongside Spaces (what they are about): what is coming up with whom, then a tile per person. Mention someone you met or learned something about and they get a page: what is remembered about them, their dates, what you owe each other and the notes they are in (one line each; tapping opens the note over the page). A name that only appears in a to-do is offered, not added; a shared name asks "which Priya?" after saving; every link has an ✕; each remembered fact can be edited (pencil) or removed, and each fact follows the rule of its kind (`fact_rules.py`): *fixed* (birthday, anniversary, hometown: a different value is asked about, never overwritten), *one current value* (job, company, city, number of children: the newer one replaces the older, which is kept as history), *growing set* (likes, hobbies, family: added; closed only on "no longer…" or the opposite), *temporary* ("on vacation till 4 Jan": ends by itself). Past facts are shown only when the question asks about the past. A fact shows an icon for its type; tapping it opens when it was noted and since when it is true (editable). A yearly birthday/anniversary reminder stays on its list and only shows under Upcoming within 7 days. Editing a note re-reads the changed lines, so facts follow it. Notes that involve no one are untouched. The list is laid out like a phone's contacts (A to Z with a letter strip, search, + to add; names that need a word from you sit behind one line at the top). A person's page is a contact card: who they are, then **Ask**, **Recap**, **Last talk** and **Add**, each in a sheet, and quiet lists under them: *Coming up* (the next 30 days: code only, `people_brief.upcoming`), *About*, *Dates*, *To-dos*, *Notes*, *Meetings*; edit, merge and remove are behind "…". **Recap** is ONE call to the answer chain from a small fixed set of evidence (`people_brief.brief`; cached while nothing changes, free for someone with nothing saved, otherwise one question of the day). **Ask** answers one question about that person: first from the saved facts with no AI (`quick_answers.about_one`), else with one writer call (`agent.answer_about_person`, same safety check, daily allowance and "only from your data" rule as chat, sources shown). **Last talk** is the newest note about them (`GET /api/people/{id}/last-conversation`, no AI). Answers give only what is true **now**: a line in an older note that a newer fact has replaced is taken out of what the AI reads (`people_context.outdated`). Needs `scripts/migration_52_people.sql` (and `migration_54_person_facts.sql` for the four fact kinds). |
| **Meetings** (Home → + → Record a meeting; You → Meetings) | Records in pieces of a minute that are kept on the phone (`lib/meetingStore.ts`) until the server has written them down, so a crash loses seconds. The sound is never stored on the server. `meetings.py` then writes one page (long ones are read in parts of about 2,200 words): summary, decisions, your promises (saved as to-dos), theirs, what was learned. The transcript has no speaker names, so an unclear promise is asked about, never guessed. The page is also a note, so search and questions find it; confirming who was there puts it on their pages, and Home shows "Last met …, you promised …" before you meet again. The screen has to stay on (a browser limit). Needs `scripts/migration_58_billing.sql` and `migration_59_meetings.sql`. |
| **Connected apps** (Settings → Connected apps) | Claude or ChatGPT connects to `/mcp` (see [docs/MCP.md](docs/MCP.md)) and sees only the spaces you switched on. One check in `access.py` sits between every database call and the data, so a closed space can't leak through search, counts or people; `connections.py` holds each app's limits and writes the log *before* an answer leaves. Google Calendar is read-only and never stored (`google_link.py`); files are picked one by one from Drive and stay there; bills and tickets forwarded to a private address are filed (`inbound_email.py`, only mail you provably sent yourself). Needs `scripts/migration_60_connections.sql` and `migration_61_google_email.sql`. |
| **Shared spaces** (a space → Share) | Invite people into one space by a single-use link (it works until used or cancelled), as **Edit** or **View only**; **Stop sharing** removes everyone and every link at once. Everything stays the owner's rows (`added_by`, `assignee`); a member comes in only through `/api/shared/...` (`sharing.py`), where every request starts by checking the membership again and runs inside an `access.Pass` for that one space. No ordinary route ever serves someone else's data. Reminders go to whoever a to-do was given to. The space's own ask box makes one AI call with that space's rows, naming who wrote each, on the asker's allowance. `tests/test_sharing.py` has a member call every route in the app with every id in the owner's account. Needs `scripts/migration_62_sharing.sql`. |
| **Private spaces** (the lock on a space) | `initiative.privacy = 'private'`: nothing in it reaches any AI or connected app. What an AI may read is read through `privacy.for_ai` (an `access.Pass` without those spaces); what is written to or asked in one runs inside `access.no_ai()`, where every function that calls an AI refuses. Rules in `privacy.py` file what is typed and find things by words; answers elsewhere list word matches from Private spaces under the AI's text, and those messages are left out of the chat history. `tests/test_privacy.py` records everything that leaves for an AI while every route is used. Needs `scripts/migration_63_private_spaces.sql`. |
| **Only on this phone** (foot of Spaces) | Spaces that exist in the phone's vault and nowhere else: `lib/phoneSpaces.ts` (rules in `phoneRules.ts`), `/phone-spaces/:id`. Nothing that handles them can make a request (`frontend/tests/phoneSpaces.test.ts` checks the code). The backup is one file locked with the person's password (`phoneBackup.ts`: PBKDF2, AES-GCM). No reminders and no AI model on the phone yet. |
| **Works offline** | `lib/offline.ts` keeps an encrypted copy (`lib/vault.ts`: AES-GCM, a key the browser won't hand out) of what the screens loaded and puts it back before the first screen is drawn; shared spaces are left out. Adding, editing, ticking and messages go into a queue (`lib/outbox.ts`, rules in `lib/outboxRules.ts`), each with an id made on the phone. `/api/sync` (`sync.py`) claims the id before doing the change, so one sent twice is carried out once; compares with what the phone saw, so a clash is shown and not overwritten; and counts "tomorrow" from the day it was written. Needs `scripts/migration_65_offline.sql`; until then the app works as before. A connection that drops after a message was sent is no error either: the server finishes the work and keeps the answer for ten minutes under the message's id (`sent.py`), the message shows "Saving…" and then the saved note, and nothing is saved twice. |
| **One chat, and saved chats** | Home is one chat about everything; opening it from a space attaches that space. A swipe to the right on Home (`lib/useSwipeDrawer.ts`) opens all chats, by day; hold one to rename or delete it. Chats are on every device (`conversation`, encrypted; `api/routers/conversations.py`, `lib/conversations.ts`). Two devices never overwrite each other: each save carries a version. |
| **Notes** | `/note/:id`: an editor with headings, checklists, pictures and a "/" menu (Tiptap), and a Speak button (with pause) that puts what you say at the cursor. Kept as Markdown in the note's text and saved while typing. |
| **Links** | `/links`, and in every space: YouTube, Vimeo and Spotify play in the app; a reason, tags, share. |
| **Links on a to-do** | "Compare fridges https://..." is one to-do: the words without the address, and the address as a button on its row (`links.lift`, `links.is_todo`, `frontend/src/lib/taskLink.ts`). The page is not opened by the server. To-dos saved earlier with an address in their words show the button too. |
| **Icons and text sizes** | Every kind of thing has one icon and colour (`frontend/src/lib/kinds.ts`) drawn as one tile (`components/IconTile.tsx`); one typeface in eight sizes (`styles/index.css`). Use these rather than drawing a new one. |
| **Settings** (You → Settings) | A short menu, a page for each part (`/settings/:section`): Account, Appearance, Notifications, App lock and data, Connected apps. Help, privacy and the plan are on You. |
| **Names hidden from AI** (Settings → App lock and data) | `names_hidden.py`: saved names, own words, phone numbers and emails are swapped for stand-ins in every function that talks to an AI, and back in the answer. Not hidden: names nobody saved, recordings, pictures. |
| **My context** (You) | What Claude and ChatGPT are told by `get_my_context`: written, chosen and shown word for word (`api/routers/context.py`). |
| **Gmail, Slack and Drive** (You) | `other_apps.py`: read-only search. Results aren't stored or sent to an AI; what you save becomes a note or a to-do. |
| **Rediscover** | Ideas and to-dos left for a while, one at a time: do it, pick a day, next week, or let it go (`now_cards.rediscover`). |
| **Plans without payments** | You → Plan shows the allowance and the plans; "Ask for Pro" lands in Admin → Plans, where it can be given (`plan_interest`, `plan_grant.plan`). |
| **Reminders by email** | “Also by email” on a to-do's reminder, and a daily brief (Settings → Notifications → Email, off until switched on; "Send me one now" sends today's). `daily_brief.py` writes it by rules, with no AI: what to start with, overdue, today, important, coming up, a few of each and a link to every one; on a day with nothing it isn't sent. `email_reminders.py` runs in the same job as the notifications (`/api/push/send-due`), rings at the same moments, claims each one in the database before sending, and never writes what is in a Private space. Needs `scripts/migration_66_email_reminders.sql`, `RESEND_API_KEY` and `RESEND_FROM_EMAIL` on a verified domain. |
| **Reminders** | Optional push notifications at **9 AM and 5 PM** (each device's own time zone) listing your open tasks grouped by space, plus a **reminder on any task** at the day and time you pick (or at its due time). Turn them on per device in Settings → Notifications → App notifications; on a server without push keys the switch says why it stays off; the email choice is kept wherever migration 66 has run. See "Task reminders" below. | One reminder per item: the **Reminder** row on an item (a day and a time, or at its due time) - and when none is set, an item with a time, a yearly date or an "every N hours" repeat reminds you on its own; setting one replaces that, so you are never nudged twice.

**Finding your way:** every page opened from another has a Back button that names the page it returns to and lands where you left it (`frontend/src/lib/trail.ts`); the phone's Back closes an open card first (`lib/backCloses.ts`); the open space and its part are in the address (`/notes?space=5&part=notes`); and a to-do or list entry tapped in an answer is scrolled to and glows in its list. **Help** (You → Help) is 12 questions, each answered in at most 35 words (`lib/helpAnswers.ts`, kept short by a test).

Also: a name for the greeting (typed at signup, asked once after sign-in, editable in Settings → Account; kept in the Supabase account's metadata, never guessed from the email), sign-in (email or Google via Supabase Auth), light/dark themes, text size, app lock, a first-run tour (with an animated sample note and question), **Help** (You → Help), a one-tap **rating card** right after something went well (a note saved, a to-do ticked off; never on the first day, and rarely after that: `api/routers/feedback.py`), **Report a problem** (Settings, and **Report** under any reply) an **Excel export** of every real account (days used, days away, last sign-in; test accounts are left out), and an admin page that opens on what matters (whether data is being saved, accounts, notes saved or failed, AI budget, errors, feedback) with the rest under **More details**, a **Feedback** card on the admin page (average rating, reasons, reported problems you can mark New / Seen / Fixed; needs `scripts/migration_47_feedback.sql`),
usage mode (work / personal / both) that tunes wording, account deletion, and encrypted-at-rest content.

**On a laptop or desktop** (1024px and wider; phones are unchanged) the app is laid out as a web app: the to-dos page is an overview (a slim line of counts for overdue, today, the next 7 days and completed; a Show menu that narrows the page to one space; and what was added lately), **⌘K / Ctrl+K** searches everything from anywhere, a space shows Notes, To-dos and Lists side by side, and to-do and note details open in a side panel.

## How a message flows

```
text / voice ──► first look (gate.py): free rules, then ONE small call to a model that only picks from options (decider.py): safe?
             note, question or out of scope? and for a sentence or two, what each sentence is. It fails closed; when it can't be reached,
             moderation.py (safeguard model → backups on Groq and NVIDIA) and intent.py do its part
capture ─► a small simple note: filled in by code, no other AI (code_reader.py). Any doubt, or anything longer:
           one LLM call (note_reader.py, Nemotron first) with a short core prompt plus only the parts the note needs. Code then checks it
           sentence by sentence and keeps any that were left out in the person's own words. A note never takes more than these
           two calls (only a call the provider refuses is made again, or on a backup model)
        ─► it pulls out key points, decisions, concerns and tasks and files each item under
           its own initiative - or proposes a broad new one when none fits, which the user confirms, renames or
           declines in the reply before it exists; each fact lands in exactly one list, and repeats are also removed in code
        ─► one note per initiative mentioned (a note about one subject stays one note; picking a category yourself
           keeps the whole message together); tasks follow their item's initiative. The original text is stored once,
           on the first note; the others point at it (`interaction.source_id`) and are deleted with it
           CAPTURE_FLOW=off, or no NVIDIA_API_KEY: the older way (moderation, intent, extraction.py with its long prompt, people._read)
        ─► people (only when a free code check says someone may be involved): the same call names who is involved and what was learned; code drops anything the note does not say,
           matches names exactly (never by guessing), links the note and to-dos, and asks when unsure (people.py). Answering about a person is shaped by the question (people_context.py): a work question reads job facts only, "what do I owe" reads to-dos, a note is cut down to the lines that name that person, to-dos due soon and birthdays within 30 days are always included, and when nothing matches it says it is not saved
        ─► reply shown as one coloured section per initiative; note + tasks saved, queued for the search index
ask     ─► 1. no AI: a saved fact ("Mom's birthday", "maasi", "my brother's wife"), to-dos, a list (quick_answers.py, kinship.py);
              checked first, doesn't count towards the daily questions
           2. two AI calls: plain code makes a follow-up whole ("and her birthday?", lookups.py), then a small call picks the tools (picker.py):
              to-dos, a person, people who fit a description, a list, everything from a period, or a search. Code runs them (agent._look): it works out
              the dates (on the clock of the phone it came from) and who "my manager" is, and forgives typos, Hinglish and Hindi script (wording.py).
              The writer answers only from what those tools found, each entry whole, never cut, with its sources
           3. only if they found nothing or the writer says something is lacking: one more pick, and that is the end (two tries in all)
              No model to pick with, or PICK_TOOLS=off: plain rules pick, and always search as well
              ANSWER_FLOW=off: the older way (short pieces of six entries, then a planner)
           A sentence or two is also saved with a short prompt (extraction._SHORT_RULES); a dropped date or number, or doubt, means the full one.
           Measured in evals/README.md
           └ if the agent can't run: search the same index → closest notes → answer (api/routers/ask.py)
```

Search is hybrid: pgvector similarity + BM25 keywords, fused, then reranked by Cohere (`search_index.py`). Each note, to-do
and person is embedded once, in the background, and only what changed is read again. That work is also written to the `job`
table, so it is finished after a restart and tried again when Cohere is busy.

The instructions for reading a note are the same for everyone, and what changes (the date, the spaces, the lists) comes last:
Groq re-uses the part that is identical from the first character, at half price (`extraction.py`, `tests/test_prompt_prefix.py`).

## API surface

`/api/chat` (+`/stream`), `/api/capture` (+`/voice`), `/api/ask`, `/api/transcribe`, `/api/notes`,
`/api/tasks`, `/api/initiatives`, `/api/people`, `/api/push`, `/api/settings`, `/api/admin` (the admin page: Overview, People, Feedback, Monthly, System; `/overview?days=1|7|30&tz=<minutes east of UTC>`, `/monthly?tz=`), `/api/health`. Swagger UI at `http://localhost:8000/docs`.

## Run it locally

```bash
# one-time
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cd frontend && npm install && cd ..

# terminal 1 - backend
uvicorn api.main:app --reload --port 8000

# terminal 2 - frontend
cd frontend && npm run dev          # http://localhost:5173
```

Backend settings go in a repo-root `.env`; the frontend's go in `frontend/.env.development`.

### Environment

| Variable | Needed for |
|---|---|
| `GROQ_API_KEY` | extraction, intent, agent, moderation, voice (https://console.groq.com/keys) |
| `COHERE_API_KEY` | embeddings + rerank (https://cohere.com — free trial key). Without it, notes still save and search falls back to keywords |
| `SUPABASE_URL`, `SUPABASE_KEY` | database. `SUPABASE_KEY` is the **service_role** key — server-side only, never in the frontend |
| `ENCRYPTION_KEY` | Fernet key for encrypt-at-rest. Generate once: `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and **back it up** — a lost key makes stored content unreadable |
| `PERSON_KEYS` | optional, `1`: a separate key for each person, itself locked with `ENCRYPTION_KEY`. No way back; see "Encryption keys" in PRODUCTION_SETUP.md |
| `FRONTEND_URL` | CORS for the deployed frontend |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET` | task reminders (below) |
| `GOOGLE_MAPS_API_KEY` | optional: turns an attached location into a readable address (the map link works without it) |
| `GEMINI_API_KEY` | optional: last-resort note reader after every Groq and NVIDIA model failed (off by default) |
| `NVIDIA_API_KEY` | the first look and the reading of notes, and backup models for every other AI step (`docs/AI_BACKUPS.md`). `CAPTURE_FLOW`, `SHORT_SAVE`, `CLEAN_CHUNKS` = `off` each switch one part of the newer way of saving off; `ANSWER_FLOW=off` the newer way of answering, `PICK_TOOLS=off` only the picking of tools by AI |
| `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | frontend (anon/public key only) |

### Database

On a **new** Supabase project, run `schema.sql` once in the SQL Editor. On a database that already holds data, do
**not** run it again (some older sections move or remove data) - run only the newer files in `scripts/`.
For this version the tables that matter are `interaction`, `task`, `initiative`, `user_preference`,
`search_chunk`, `subscription` / `usage_counter`, and for People `person`, `interaction_person`, `task_person`,
`person_fact`, `person_pending`. Older tables from the full app (`document`, graph tables…) can stay in place.

For People, run `scripts/migration_52_people.sql` (schema.sql section 52), then `scripts/migration_54_person_facts.sql` (section 54: one more set of columns on `person_fact`, no new table). Until then the app behaves as before and the
People tab says what to run. People saved by the full app come back.

Then run `scripts/migration_55_jobs.sql` (section 55): the `job` table, and `schema_migration`, which records what has been
run. Until then indexing works from memory only, as before.
`scripts/migration_57_documents.sql` (section 57) adds documents, checklists and links. Until then Documents says it isn't on yet and a pasted link is saved as a note. The private storage bucket is made on the first upload.

`scripts/migration_56_boards.sql` (section 56) adds boards and Home's Later / Stop showing this. Until then a space shows its starting board, which can't be changed. `python scripts/migrations.py` lists what has and hasn't been run.
**Migrations 55 to 66 in one go:** paste `scripts/supabase_55_to_66.sql` into the SQL Editor; it is those files joined together.
**Adding a migration:** take the next number, end the file by inserting its own row in `schema_migration`, and copy it into
`schema.sql`; `tests/test_search_jobs.py` checks all three. (50 is taken by the WhatsApp work.)

Needed for task times (section 32):

```sql
alter table task add column if not exists due_time time;
notify pgrst, 'reload schema';
```

For task priority, per-task reminders and moving a task to another category, run `scripts/migration_38_task_options.sql`
(schema.sql section 38). Until then tasks work as before and those three say to run it. To choose a *time* for a
task's reminder (instead of the default 9 AM), also run `scripts/migration_41_reminder_time.sql` (section 41).

For a message that lands in several initiatives to store the original text once (instead of on every note),
run `scripts/migration_37_source_note.sql` (schema.sql section 37). Without it everything still works, with a copy per note.

For lists, items without a note, repeats and per-item reminders, run `scripts/migration_40_lists.sql` (schema.sql section 40)
**before** deploying the backend that uses it: the Today, Lists and Tasks pages read the new `item_list` table.

To create a list *in* a space ("create a reading list in Personal") and have it show there before it holds anything, run
`scripts/migration_43_list_space.sql` (schema.sql section 43). Until then lists still get created; they just don't remember their space.

If a note was saved with a missing-column warning, `scripts/pending_migration.sql` collects the pending changes.

### Task reminders (push notifications)

Web Push, sent by the backend (`push_notify.py`), shown by the app's service worker (`frontend/public/push-sw.js`).

1. **Keys, once:** `python scripts/generate_vapid_keys.py you@example.com`, then set the three `VAPID_*` values on Render
   (and locally in `.env`). Never change the pair afterwards — devices subscribed with the old one stop working.
2. **Database:** run `scripts/migration_36_push.sql` (schema.sql section 36, the `push_subscription` table) in the Supabase SQL Editor.
3. **Scheduler:** a Supabase pg_cron job calls `POST /api/push/send-due` every minute with the `CRON_SECRET` header. Set it
   up by filling in the backend URL and the `CRON_SECRET` already on Render in `scripts/migration_42_reminder_cron.sql` and
   running it in the SQL Editor (don't commit the filled-in copy). `.github/workflows/task-reminders.yml` is kept for firing one tick by hand.
   The 9 AM / 5 PM summary goes out at most once a day each, inside a 90-minute window. A reminder set on a task (the bell:
   a day and a time, or "at its due time") goes out on the first run after that moment in the device's time zone, once,
   and is still delivered for 3 days if a run was missed.
4. **Per device:** Settings → Notifications → App notifications. iPhone needs iOS 16.4+ and the app added to the Home Screen first.
   The Android app (a Trusted Web Activity) shows them only if notification delegation is enabled in that app.

Nothing is sent when there are no open tasks. Push services relay the message but can't read it (it's encrypted to the device).

**Come-back nudge.** Someone with Task reminders on who hasn't used the app for 3 days gets one friendly notification around midday
(their time zone) - a personal check-in that greets them by first name ("Hey Priya, all okay?"), says it has been a few days and
invites a two-minute look at their to-dos (mentioning what is overdue or waiting only lightly). If they are still away it comes
again after three more quiet days (the 8th, then the 12th), and stops once they have been away a month; a device with both summaries switched off never gets it. "Used the app" is a day in `user_activity_day`
(`scripts/migration_49_activity_days.sql`); the day of the last nudge is kept in `push_subscription.nudged_on`, so run
`scripts/migration_51_inactivity_nudge.sql` (schema.sql section 51) first - until then no nudges are sent. It goes out from the same
`/api/push/send-due` tick; the days and hours are constants at the top of that section of `push_notify.py`.

### Sign-in (Supabase Auth)

1. Authentication → Providers → Email is on by default (signups may need email confirmation; turn "Confirm email" off while testing).
2. Optional: enable the Google provider in the same screen for "Continue with Google".
3. Put `VITE_SUPABASE_URL` and the **anon** key in `frontend/.env.development`.
4. After deploying, add the frontend URL under Authentication → URL Configuration.

### Look at the screens without an account

`scripts/demo_server.py` runs the app on this computer with a made-up account held in memory: no database, no sign-in, no AI keys.
The three commands are at the top of the file.

### Tests

```bash
source venv/bin/activate
python -m pytest -q tests                             # backend
python -m evals.run                                   # is the right thing still found? free, no AI (evals/README.md)
cd frontend && npx tsc -p tsconfig.app.json --noEmit  # frontend types
node --experimental-strip-types --test tests/*.test.ts  # the phone's own rules (offline, spaces on this phone); in frontend/
```

### Deployment (Render + Vercel)

- **Backend → Render** as a Docker web service (`Dockerfile`, `render.yaml` lists every env var; secrets are set in the dashboard).
  Free tier sleeps after ~15 min idle; the first request after a gap takes 30–60 s.
- **Frontend → Vercel** with root directory `frontend`; `frontend/vercel.json` handles the SPA fallback.
  Set `VITE_API_URL` to the Render URL, then set `FRONTEND_URL` on Render to the Vercel URL and redeploy.

### Trying it out

`docs/TEST_PACK.md` is a manual test pack: notes to paste into the chat, what each should produce, questions to ask afterwards,
and screens to check. `python scripts/try_note.py "your text"` previews how any message would be handled (route, category,
summary, tasks) without saving anything.

### Maintenance scripts

`scripts/reindex_search.py [email …]` rebuilds the search index; `scripts/view_decrypted.py` prints decrypted rows for QA;
`scripts/apply_migration.py` applies `pending_migration.sql`.

## Free-tier limits worth knowing

Plans (`plans.py`: prices, limits, what each AI action costs) are off until `PLANS_ON=1`. When on, every account has one monthly AI allowance counted in units (a question 1, a smart note 2, a recording 1, reading a document 3), document storage and meeting minutes by plan: Free, Pro (₹199 a month / ₹1,990 a year), Max (₹499 / ₹4,990), or free access given by email in Admin → Plans. Payment is by Razorpay subscriptions (`billing.py`, `api/routers/billing.py`, `scripts/migration_58_billing.sql`): a plan comes on only from Razorpay's signed message or our server asking Razorpay, never from the browser; the daily report compares the two and lists any difference. Set-up: `PRODUCTION_SETUP.md`, "Plans and payments".

Until plans are on, each free account has a daily allowance for what calls an AI model (10 notes, 3 questions, 12 voice recordings a day; to-dos and list entries added by hand are unlimited): see `entitlements.py` and the `DAILY_CAP_*` settings in `PRODUCTION_SETUP.md`.

Groq: ~8,000 tokens/min per model and 100 requests/day. Cohere trial: 40 calls/min, 1,000/month (rerank is capped at
25/day in code). The app degrades rather than fails: if embeddings are unavailable it searches by keywords; if the
agent can't run, a fixed pipeline answers; if the moderation models are down, messages are refused rather than waved through.

## Not in this version (and where it lives)

Business-card scanning, pre-meeting briefings and the morning brief: branch `ui-revamp-pwa`.

## Free seats and the waitlist
The first `SEAT_CAP` (25) **new** people to open the app get a free seat; accounts that already existed, the `ALLOWED_EMAILS` list and test accounts never take one (`seats.py`, `api/auth.py`, `test_accounts.py`). Seats are taken inside the database under a lock (`claim_seat`, `scripts/migration_53_seats.sql`), so two sign-ups at once can never both get the last one. When they are gone a newcomer sees "All the free seats are taken", their email is saved on the waitlist, and the landing page swaps "Try it free" for a waitlist form (public `GET /api/launch/seats`, `POST /api/launch/waitlist`). While seats are left the landing page says "Limited free spots" without the number (on purpose: the count is private; it is shown only in Admin > Launch), and once they are gone it says "All free spots are taken". Admin > Launch lists every seat holder in order with what they have done, the waitlist, and anyone who signed up but has not opened the app. Every admin number leaves out test accounts. If the migration has not been run, the cap is simply not applied and Launch says so.

Visitors: Admin > Launch > **Visitors** counts, anonymously, how many different people opened the landing page, tapped "Try it free" or the waitlist button, opened sign-in and started signing up, and how many typed into the landing page's "Try it" box (`POST /api/launch/visit`, `web lib/track.ts`, `_funnel` in `api/routers/admin.py`; stored as `funnel` events in `app_event`, so no migration and kept 30 days). A visitor is a random id made up by the browser: no address, name or account is kept. Share links as `/?src=linkedin-post1` to see where people come from; open it as `?src=me` to look without counting. Local development never counts.

Try it, no sign-up: the landing page has a box (`web components/landing/TryBox.tsx`, `POST /api/launch/try` in `api/routers/launch.py`) where a visitor types one sentence and sees how it would be filed (to-do or note, reminder, space). It uses the small AI model with a short prompt, saves nothing, and is limited to 8 tries an hour per address, 400 a day for everyone, and 10% of the day's small-model budget. When the demo is over its limit it says so and points to sign-up.

Waitlist: Admin > Launch > Waitlist has **Let in** per person (they get in even when the seats are full, without using a counted seat) and **Copy emails**. First note: an account with no spaces gets the space the model proposes made for it by its first message (`_first_note_space` in `api/routers/capture.py`, at most two), and Home suggests "Remind me to call mom tonight at 8".
