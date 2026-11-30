# WhatsApp for MyConfía: analysis and plan

Status: proposal, 30 Nov 2026. Nothing below is built yet.

Goal: the person messages one MyConfía WhatsApp number to do what they already do in the app or through Claude:
save a note or to-do, ask a question about their notes, see today, tick things off, and get reminders. It is built
directly on **Meta's WhatsApp Cloud API**, with no Twilio or other provider in between.

---

## 1. Summary

- **WhatsApp is not "another MCP client".** Claude has its own model: it reads our tool list (`mcp_tools.py`) and
  decides which tool to call, and Anthropic pays for that thinking. WhatsApp only delivers raw text and voice notes,
  so *our* server has to decide what each message means.
- **We already have that brain.** `/api/chat` runs moderation → commands → intent → capture / ask. WhatsApp should be
  a thin adapter: receive the webhook, find the user, run the same pipeline, and format the reply as WhatsApp text.
  Almost no new AI logic is needed.
- **@space carries over for free.** `@Work call the bank tomorrow` on WhatsApp takes the cheap path we just
  shipped: no intent model call and a shorter extraction prompt. A few plain words ("today", "done 3", "undo")
  can skip the AI entirely by calling `mcp_tools` functions directly.
- **Cost:** going direct to Meta is the cheapest option, because providers add a per-message markup on top of Meta's
  price. Replies to the person are free or close to free. The only real WhatsApp cost is **reminders and digests sent
  when the person hasn't messaged in the last 24 hours**. Those need a pre-approved "utility" template, at about
  ₹0.115 each in India (see §5). The LLM cost per message is the same as in the app.
- **Biggest non-technical risk:** since January 2026, Meta's terms ban *general-purpose AI assistants* on the
  WhatsApp Business Platform, while *task-specific* bots stay allowed. MyConfía fits the allowed side: it is a
  notes and to-dos tool that answers only from the person's own data and already refuses out-of-scope requests. It
  must be built and described that way, never as "chat with an AI on WhatsApp" (see §7).
- **Rough effort:** 1–3 days of Meta setup (most of it is waiting on verification), then about 2 weeks of build
  across three phases. A usable text-only version is possible in about 4 days.

---

## 2. How it differs from the Claude connection

| | Claude (MCP), today | WhatsApp, proposed |
|---|---|---|
| Who decides what to do | Claude's model picks a tool from `mcp_tools.TOOLS` | **Our** pipeline (`chat.py`): moderation → commands → intent → capture/ask |
| How the user is identified | OAuth sign-in → MyConfía access token (`mcp_oauth.py`, `mcp_tokens.py`) | Their WhatsApp phone number, linked once to their account |
| Transport | Claude calls `POST /mcp` | Meta calls our webhook. We reply through Meta's Graph API (`POST /{phone-number-id}/messages`) |
| Voice | Not applicable | Voice notes arrive as media. Download → Groq Whisper (`voice.py`) → same pipeline |
| Can we message first? | No | Yes, but only with an approved template outside the 24-hour window. Reminders depend on this |
| LLM cost | Claude's thinking is on Anthropic. Our capture/ask calls are on us | All of it is on us, the same as the app's chat |
| Disconnect | `mcp_revoked_at` + Settings button | Same idea: unlink in Settings, or send "stop" |

What is reused unchanged: `moderation.py`, `commands.py`, `intent.py`, `capture._capture_text_core`,
`chat._answer_question`, `voice.transcribe_audio`, `entitlements`, the `mcp_tools` functions (show_today,
complete_task, list_tasks…), the invite check (`is_invited`), and the reminder engine in `push_notify.py`.

---

## 3. Part 1: setting up the Meta side

You do this once, in the browser. It doesn't depend on any code.

### 3.1 Accounts
1. **Meta Business portfolio** at business.facebook.com, under the MyConfía business name.
2. **Business verification** (Business settings → Security centre). In India, GST, Udyam (MSME) or incorporation
   documents work, and a sole proprietorship is fine. *You can start before it is approved*: unverified accounts
   can still send, with a low daily cap on business-started messages (about 250 people a day). That is fine for an
   invite-only beta. Verification raises the cap and is needed for a display name like "MyConfía".
3. **Developer app** at developers.facebook.com → Create app → type **Business** → add the **WhatsApp** product.
   Meta gives you a free **test number** and a temporary token, enough to build Phase 1 before buying a real number.
   The test number can message up to 5 phone numbers that you add.

### 3.2 The real phone number
- It needs a number that **is not registered on the WhatsApp or WhatsApp Business app**. A Cloud API number can't
  also be used in the app. Get a new SIM or a virtual number that can receive an SMS or voice OTP, and keep it
  forever: changing numbers later breaks every user's chat.
- Add it in WhatsApp Manager → Phone numbers, verify the OTP, and submit the **display name** (MyConfía) for review.
- Set the business profile: logo, a one-line description ("Your notes and to-dos, saved from WhatsApp"), website,
  and privacy policy URL (the existing public privacy page).

### 3.3 A permanent token
The temporary token expires in 24 hours. For production:
Business settings → **System users** → add a system user (Admin) → assign it the app and the WhatsApp Business
Account → **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`. This token does
not expire. Store it only on Render.

You do **not** need Meta App Review, because we only message from our own business's number. App Review is for
platforms that send messages on behalf of other businesses.

### 3.4 The webhook
App dashboard → WhatsApp → Configuration:
- **Callback URL:** `https://<render-backend>/api/whatsapp/webhook`
- **Verify token:** any random string, which must match `WHATSAPP_VERIFY_TOKEN` on Render.
- **Subscribe to the field:** `messages`. It brings inbound messages, button taps and delivery/read statuses.
- Note the **App secret** (App settings → Basic). We use it to check that every webhook really came from Meta.

### 3.5 Payment and templates
- WhatsApp Manager → **Payment settings**: add a card. Needed once we send templates.
- **Message templates.** Submit them early, because approval takes minutes to a day. Keep them in the **Utility**
  category and strictly transactional. Meta re-classifies anything promotional as Marketing, which costs about
  8× more.

  | Name | Category | Body (example) |
  |---|---|---|
  | `task_reminder` | Utility | `Reminder: {{1}} - due {{2}}.` + quick-reply buttons **Done**, **Snooze 1h** |
  | `daily_digest` | Utility | `Today: {{1}} due, {{2}} overdue. First up: {{3}}.` |
  | `link_confirmed` | Utility | `Your WhatsApp is now connected to MyConfía. Send "help" to see what you can do.` |

### 3.6 Render environment variables

| Variable | What |
|---|---|
| `WHATSAPP_TOKEN` | The system-user token (§3.3) |
| `WHATSAPP_PHONE_NUMBER_ID` | From WhatsApp → API setup. This is an id, not the phone number |
| `WHATSAPP_BUSINESS_NUMBER` | The real number in international format, used for the `wa.me/...` link in Settings |
| `WHATSAPP_APP_SECRET` | For checking webhook signatures |
| `WHATSAPP_VERIFY_TOKEN` | Must match the dashboard (§3.4) |
| `WHATSAPP_GRAPH_VERSION` | Pin the Graph API version (e.g. `v2x.0`) so a Meta upgrade never changes behaviour silently |

WhatsApp is switched off by default. The feature only turns on when all of these are set, the same way push and
Google behave today.

---

## 4. Part 2: connecting it to the current API

### 4.1 New pieces

```
whatsapp.py                    Graph API client: send_text, send_buttons, send_list, send_template,
                               download_media, mark_read (+ typing indicator). No other module talks to Meta.
api/routers/whatsapp.py        GET  /api/whatsapp/webhook   - Meta's one-time verify (hub.challenge)
                               POST /api/whatsapp/webhook   - inbound messages, button taps, statuses
                               POST /api/whatsapp/link      - (signed-in) make a link code for Settings
                               DELETE /api/whatsapp/link    - (signed-in) disconnect
whatsapp_format.py             Pipeline result -> WhatsApp text (*bold*, lists, <= 4096 chars, buttons)
scripts/migration_49_whatsapp.sql
frontend: WhatsAppSettings.tsx  "Connect WhatsApp" card in Settings (next to ClaudeSettings)
tests/test_whatsapp.py         signature check, linking, routing, formatting, dedupe, window logic
```

One refactor is needed in `chat.py`: pull the body of `chat()` into
`async def handle_message(user_id, body, request) -> dict`. Then `/api/chat`, `/api/chat/stream` and WhatsApp all
call the same function. Do not copy the pipeline.

### 4.2 Database (`migration_49_whatsapp.sql`)

```sql
create table whatsapp_link (
  user_id         uuid primary key references auth.users on delete cascade,
  phone_hash      text unique not null,     -- sha256(ENCRYPTION_KEY-derived salt + E.164): looked up on every message
  phone_enc       text not null,            -- the number itself, encrypted like other content (db._encrypt_fields)
  linked_at       timestamptz not null default now(),
  last_inbound_at timestamptz,              -- start of the 24h free-reply window
  reminders_on    boolean not null default true,
  digest_on       boolean not null default false
);
create table whatsapp_link_code (
  code       text primary key,              -- 6 chars, one use
  user_id    uuid not null references auth.users on delete cascade,
  expires_at timestamptz not null           -- now() + 10 minutes
);
create table whatsapp_seen (                -- Meta retries webhooks: each message id is handled once
  wamid   text primary key,
  seen_at timestamptz not null default now()
);
-- RLS on, no policies: only the service key (backend) touches these.
```

The number is stored hashed for lookup and encrypted for display, never in plain text. That matches the
honest-security approach used elsewhere.

### 4.3 Linking a number to an account (the identity question)
The goal is to prove that the person owns **both** the MyConfía account and the WhatsApp number, without SMS OTPs
of our own:

1. Settings → **Connect WhatsApp** → `POST /api/whatsapp/link` returns a one-use code (`K7Q2XM`, valid 10 minutes).
2. The button opens `https://wa.me/<WHATSAPP_BUSINESS_NUMBER>?text=link%20K7Q2XM`. WhatsApp opens with the message
   already typed, and the person taps Send.
3. The webhook sees `link K7Q2XM` from number N. It checks the code, checks the account is still invited
   (`is_invited`, same as `mcp.py._still_invited`), stores the link, deletes the code, and replies "Connected ✅".
4. A message from an **unknown number** gets one fixed reply ("Connect from MyConfía → Settings first") and nothing
   else. No AI call is made and nothing is saved.

Unlinking from Settings, sending "stop", or deleting the account removes the row. Re-linking the same number to
another account moves it there (one number = one account).

### 4.4 What happens to each message

```
Meta ──POST──▶ /api/whatsapp/webhook
  1. Check X-Hub-Signature-256 (HMAC-SHA256 of the raw body with WHATSAPP_APP_SECRET); bad → 403
  2. Return 200 straight away; do the work in a background task. Meta retries slow or failed webhooks,
     and Render's free plan can be slow to wake
  3. Skip if the wamid is already in whatsapp_seen
  4. Statuses (sent/delivered/read) → ignore for now (or log)
  5. Number → user (whatsapp_link.phone_hash). Unknown → the "connect first" reply. Uninvited → polite refusal
  6. Update last_inbound_at; mark_read + typing indicator (shows "typing…" while extraction runs)
  7. By message type:
       text        → route (below)
       audio       → entitlements("voice_transcriptions") → download_media → voice.transcribe_audio → route
       interactive → button / list replies: Undo, Change space, Done, Snooze, pick a space
       image/doc   → Phase 3 (receipts); until then: "I can save text and voice notes for now"
  8. Send the formatted reply
```

**Routing a text, cheapest path first:**

| Message | What runs | LLM calls |
|---|---|---|
| `help`, `stop`, `link XXXXXX` | Fixed replies | 0 |
| `today` / `what's on` | `mcp_tools.show_today` | 0 |
| `done 12` / button **Done** | `mcp_tools.complete_task` | 0 |
| `undo` / button **Undo** | Same as the app's `deleteCapture`: deletes what the last capture made | 0 |
| `add milk, eggs to groceries` | `extraction.quick_extract`, already free | 0 (+ moderation) |
| `@Work send Priya the deck Friday` | Leading-@space parse → `initiative_id` → capture | Moderation + **short** extraction, no intent call |
| Anything else | `chat.handle_message`, the full pipeline | Moderation + intent + extraction or agent |

The leading-`@Space` parser should be a Python port of `frontend/src/lib/mention.ts → splitLeadingMention`, so
WhatsApp and the app behave the same way, longest space name first. With no `@`, reply with a **list message**
(up to 10 rows) of the person's spaces whenever the model suggested a new space, so changing it is one tap.

**Short follow-up context.** "What did Rohan promise?" → "and when?" needs the last turn or two. Keep the last 4
turns per user in memory with a 30-minute expiry, and pass them as `history` to the pipeline, as the app does. Do
not store them in the database: there's no need, and it keeps less data.

### 4.5 Reply format
WhatsApp shows a small set of formatting (`*bold*`, `_italic_`, lists). A capture reply should look like:

```
Saved in *Work* ✅
• Priya worried about pricing
To-dos:
1. Send Priya the deck — Fri 5 Dec
2. Call the bank — tomorrow, 10:00
```
plus reply buttons **Undo** · **Change space** (WhatsApp allows up to 3). Answers from `ask` include the sources as
short lines. Keep everything under WhatsApp's 4096-character limit and cut long answers with a "more in the app"
link.

### 4.6 Reminders and the daily digest on WhatsApp
`push_notify.send_due` already decides what is due every minute (pg_cron). Add WhatsApp as one more channel next to
web push and native:

```
for each due reminder of a user with whatsapp_link.reminders_on:
    if last_inbound_at within 24h  -> send_text(...)                     # in the free reply window
    else                           -> send_template("task_reminder", ...) # paid utility message
```
The **Done / Snooze 1h** buttons come back as `interactive` webhooks: complete the task or move the reminder, with
no AI. Settings gets two toggles: "Reminders on WhatsApp" and "Morning summary on WhatsApp" (off by default, since
it is the main recurring cost).

### 4.7 Safeguards (all existing, just applied)
- **Moderation** runs on every free-text message and transcript, the same as `capture_text` and `chat()`.
- **Entitlements and rate limits:** the same monthly counters as the app, plus about 20 messages a minute per number
  (like `/api/chat`).
- **Invite list:** checked at link time and re-checked with the same 5-minute cache as MCP.
- **Deleting things:** never from a single WhatsApp message. Deletes need a confirm button, like `delete_space`
  in chat.
- **Webhook authenticity:** signature check on every POST, and wamid dedupe.

---

## 5. Cost

**WhatsApp cost.** Meta moved to per-message pricing in July 2025. Most third-party sources give these Indian rates
(excluding GST):
- *Marketing* about ₹0.86 per message. We should never send these.
- *Utility* and *authentication* about ₹0.115 per message.

Messages the *person* sends are free. Our replies inside the 24-hour window are "service" messages. Sources
disagree on the details after Meta's 1 Oct 2026 change: some say service messages are fully free, others say the
first 1,000 a month **per business number** are free and the rest are billed at about the utility rate. **Check
Meta's official pricing page before deciding**, because this is the one number that changes the estimate:

| Per user per month (India) | Replies free | Replies billed after the first 1,000 |
|---|---|---|
| Light: 2 notes/day, 1 reminder/day, half outside the window | ~₹2 | ~₹9 |
| Heavy: 10 notes/day, 3 reminders/day, digest on | ~₹14 | ~₹50 |

Ways to keep this low, already in the plan: one reply per message (never two), reminders sent as free text whenever
the window is open, the digest off by default, Utility templates only, and no "we miss you" style messages
(marketing rate and bad for quality rating). Read receipts and the typing indicator are not billed as messages.

**AI cost.** The same per message as typing into the app. On average it is *lower*, because the @space path, the
plain commands and `quick_extract` skip model calls. A voice note adds one Whisper call, as in the app.

**Why direct Meta beats a provider.** Twilio, Gupshup, Interakt and others charge Meta's fee **plus** their own
per-message or monthly fee. Going direct, we pay only Meta, and the Cloud API hosting itself is free. The price is
that we handle webhooks, templates and retries ourselves (§4).

---

## 6. Phases

| Phase | What ships | Effort |
|---|---|---|
| **0. Meta setup** | Business portfolio, app, test number, webhook verified, templates submitted, verification started | 1–3 days (mostly waiting) |
| **1. Text MVP** | Migration, `whatsapp.py`, webhook with signature + dedupe, linking from Settings, `handle_message` refactor, @space, today/done/help, formatted replies, tests | ~4 days |
| **2. Voice + buttons** | Voice notes → Whisper, Undo / Change space buttons, space picker list, short follow-up context | ~3 days |
| **3. Reminders + digest** | WhatsApp channel in `send_due` (free text vs template), Done/Snooze buttons, Settings toggles | ~3 days |
| **4. Later** | Images/receipts and documents → existing receipts flow, weekly review, a WhatsApp MCP-style "shortcuts" menu | — |

Build Phases 1–2 against Meta's **free test number**. Only Phase 3, and inviting real users, needs the real
number and a payment method.

---

## 7. Risks and open questions

1. **Meta's 2026 AI policy.** General-purpose AI assistants are not allowed on the Business Platform. Task-specific
   ones are. Keep MyConfía clearly task-specific:
   - It answers only from the person's own notes.
   - It keeps the existing out-of-scope refusal (`_OUT_OF_SCOPE_MESSAGE`).
   - Its WhatsApp profile and description say "notes and to-dos", not "AI assistant".

   Read the exact wording of the current *WhatsApp Business Solution Terms* before launch, since the secondary
   sources paraphrase it.
2. **Template re-classification.** If Meta decides a "utility" template reads as promotional, it becomes marketing,
   about 8× the price. Keep templates dry and tied to a task the person created.
3. **Quality rating and blocks.** If many people block or report the number, Meta lowers its limits or pauses it.
   Prevention:
   - Message only linked, opted-in users.
   - Make "stop" work instantly.
   - Keep the digest off by default.
4. **Privacy wording.** WhatsApp messages are end-to-end encrypted between the person and Meta's Cloud API. Meta's
   servers then decrypt them and pass them to us, so "end-to-end encrypted to MyConfía" would be untrue. Update the
   privacy page and terms to say that messages sent on WhatsApp are processed by Meta as our provider. Once stored,
   they are encrypted at rest like everything else.
5. **The number is permanent.** Changing it later breaks every user's chat and history. Pick it carefully, and make
   sure the business, not one person's SIM, owns it.
6. **Render free plan.** The pg_cron ping already keeps it awake. Webhooks still need to return 200 before doing the
   work (§4.4) so a slow capture never causes Meta to retry.
7. **Open question: pricing.** Confirm on Meta's own pricing page whether replies inside the 24-hour window are
   still free after 1 Oct 2026 (§5). It decides whether the heavy-user cost is ~₹14 or ~₹50 a month.
8. **Open question: one shared number for everyone, or premium only?** WhatsApp can be gated like other premium
   features through `entitlements`, if template costs need covering.

---

## 8. Recommended next steps
1. Start Meta Business verification today, because it is the slowest part.
2. Create the developer app and get the free test number. Submit the three Utility templates.
3. Build Phase 1 against the test number: the `handle_message` refactor first, then the webhook and linking.
4. Decide the pricing question (§7.7) before Phase 3 turns on reminders for real users.
