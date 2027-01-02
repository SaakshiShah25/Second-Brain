# MyConfía: production setup checklist

Everything here stays on free plans. The code side is done; these are the dashboard steps only you can do.
Tick each box as you go.

**Already done:**
- Database migration (sections 33–35): initiative order, saved initiative pages, the event log for analytics.
- `RESEND_API_KEY` and `ALERT_EMAIL` set in the local `.env`. A test alert was sent to sanket3shah@gmail.com.

---

## 1. Commit, push, pick the deploy branch (most important)

- [ ] Ask Claude to **commit and push** the work on `version/1.0`.
- [ ] Decide what Render and Vercel deploy from. `main` is behind `version/1.0`, so either:
  - merge `version/1.0` into `main` through a pull request on GitHub, **or**
  - point both Render and Vercel at the `version/1.0` branch.

## 2. Render: backend environment variables (most important)

Render dashboard → your service (`second-brain-api`) → **Environment** → add or update:

| Variable | Value | Why |
|---|---|---|
| `RESEND_API_KEY` | your `re_…` key, the same as in `.env` | Sends alerts and the daily report |
| `ALERT_EMAIL` | `sanket3shah@gmail.com` | Where every alert goes; also who can open the admin page |
| `SEAT_CAP` | `25` | Free seats for new people. The first 25 new people to open the app get in; everyone who already had an account, the `ALLOWED_EMAILS` list and test accounts never take a seat. After that, newcomers see "All the free seats are taken", their email goes on the waitlist, and the landing page shows a waitlist form instead of "Try it free". `0` = no limit. Needs `scripts/migration_53_seats.sql` run once in the Supabase SQL editor **before** the launch; until then the cap is not applied. Admin page > Launch shows every seat and everyone waiting. |
| `ALLOWED_EMAILS` | e.g. `sanket3shah@gmail.com, friend@x.com` (or `@company.com` for a whole domain) | Invite-only. Anyone not listed sees "You're not on the list yet". |
| `APP_ENV` | `production` | Only your real frontend may call the API |
| `MCP_TOKEN_SECRET` | optional - a long random string | "Connect to Claude" (`/mcp`) works without it (its key is derived from `ENCRYPTION_KEY`); set this only to use a separate secret |
| `FRONTEND_URL` | your Vercel URL, e.g. `https://myconfia.vercel.app` | CORS (which websites may call the API) |
| `CRON_SECRET` | a long random string (see below) | Protects the scheduled jobs; must match GitHub |
| `GEMINI_FALLBACK` | `off` | Gemini's free tier may use data for training |
| `NVIDIA_API_KEY` | your key from build.nvidia.com | Backup for EVERY AI step (safety check, note or question, reading a note, answers; see `docs/AI_BACKUPS.md`): when a Groq model's budget is used up, or two people log in the same minute, NVIDIA's Qwen / Nemotron / MiniMax models take over instead of failing. Set `NVIDIA_FALLBACK=off` to switch it off and `NVIDIA_MAX_RPM` (default 30) to change how many requests a minute the app sends there. Read NVIDIA's API terms on data use first. |
| `CAPTURE_FLOW`, `SHORT_SAVE`, `CLEAN_CHUNKS` | leave out (on) | Set one to `off` to switch off the newer way of saving, saving small notes by code, or the shorter search entries. After switching `CLEAN_CHUNKS`, run `scripts/reindex_search.py` so older notes follow |
| `ANSWER_FLOW` | leave out (on) | `off` goes back to the older way of answering questions |
| `PICK_TOOLS` | leave out (on) | `off`: rules instead of an AI call decide where to look for an answer (about 280 tokens and one AI call less a question) |
| `DOCUMENT_AI_KEY` | optional - a Gemini API key from a **paid** Google project | Lets "Read and file it" read photos and PDFs. Never put a free-tier key here: Google may use what free keys are sent. Without it those files are named from the person's own words. |

Keep the variables that are already there (`GROQ_API_KEY`, `COHERE_API_KEY`, `SUPABASE_URL`, `SUPABASE_KEY`, `ENCRYPTION_KEY`, …).

To make a random string, run this in Terminal: `openssl rand -hex 32`

Render redeploys by itself after you save.

**To invite someone later:** add their email to `ALLOWED_EMAILS` and save. You'll also get an email whenever someone who isn't on the list tries to sign in.

## 3. GitHub: repo secrets for the scheduled jobs

GitHub → `SaakshiShah25/Second-Brain` → **Settings → Secrets and variables → Actions → New repository secret**.
The repo belongs to Saakshi, so they may need to add these or give you admin access.

| Secret | Value | Used by |
|---|---|---|
| `RENDER_API_URL` | your Render backend URL, e.g. `https://second-brain-api-xxxx.onrender.com` | Task reminders, daily report |
| `CRON_SECRET` | **the same value** as on Render | Task reminders, daily report |
| `DATABASE_URL` | Supabase → **Connect** → *Session pooler* connection string, with the password filled in | Nightly backup |
| `BACKUP_PASSPHRASE` | a long random string (`openssl rand -hex 32`) | Encrypts the nightly backup |

`RENDER_API_URL` and `CRON_SECRET` may already exist from an earlier workflow. If so, just check that they match Render.

What runs automatically once these are set:

| Workflow | When (IST) | What it does |
|---|---|---|
| CI | every push | Runs the tests, type check and build |
| Daily report | 9:00pm | Emails you users, usage, AI budget, limits hit and errors; deletes events older than 30 days |
| Nightly backup | 3:00am | Encrypted database dump, kept 14 days under **Actions → Nightly backup → a run → Artifacts** |

Reminders don't run from GitHub: a Supabase pg_cron job calls the backend every minute (set up with
`scripts/migration_42_reminder_cron.sql`, see README → Task reminders). It sends the 9 AM / 5 PM task summary and the
reminders set on tasks, at the time chosen (each device's own time zone), and keeps the free Render service awake.
The workflow is still there to fire one tick by hand.

## 4. UptimeRobot: uptime monitor and keep-awake (free)

- [ ] Sign up at https://uptimerobot.com with sanket3shah@gmail.com.
- [ ] **Add New Monitor** → type **HTTP(s)** → URL `https://<your-render-url>/api/health` → interval **5 minutes**.
- [ ] Alert contact: sanket3shah@gmail.com.

Why it matters:
- Render's free plan sleeps after 15 minutes idle, and Supabase's free plan pauses after a quiet week. The ping keeps both awake, because the health check runs a real database query.
- It emails you if the server is down. That's the one problem the app can't email you about itself.

## 5. Save two secrets offline

Put both in a password manager, plus one offline copy:

- [ ] `ENCRYPTION_KEY` (from `.env`, also on Render). **If it's lost, every note becomes unreadable, backups included.**
- [ ] `BACKUP_PASSPHRASE` (from step 3). Needed to open a backup.

## 6. Supabase: auth URLs

Supabase → **Authentication → URL Configuration**:

- [ ] **Site URL:** your Vercel URL.
- [ ] **Redirect URLs:** add your Vercel URL (e.g. `https://myconfia.vercel.app/**`).

Without this, sign-up confirmation and password-reset links point to the wrong place.

### 6b. Supabase: sign-up emails

Create account sends a confirmation link (Supabase → Authentication → Providers → Email → "Confirm email" is on). Supabase's built-in
mailer is for testing only: it sends a handful of emails an hour and, on many plans, only to your own team's addresses, so real users may
never get the link. For real sign-ups set up your own SMTP: **Authentication → Emails → SMTP Settings** (Resend, Brevo or Gmail all work).
Note the app is invite-only (`ALLOWED_EMAILS`): someone can create and confirm an account, but sees "You're not on the list yet" until added.

### 6c. Google sign-in ("Continue with Google")

The button only appears once Google is switched on in Supabase.

1. Google Cloud Console → **APIs & Services → OAuth consent screen**: create it (External), app name MyConfía, your support email; add `openid`, `email`, `profile`. While in "Testing" only listed test users can sign in - publish the app to open it up.
2. **Credentials → Create credentials → OAuth client ID → Web application.** Under *Authorised redirect URIs* add `https://<your-project-ref>.supabase.co/auth/v1/callback` (the project URL from Supabase → Project Settings → API, plus `/auth/v1/callback`). Copy the **Client ID** and **Client secret**.
3. Supabase → **Authentication → Providers → Google**: switch it on and paste the Client ID and secret. Save.
4. Supabase → **Authentication → URL Configuration**: the Site URL and Redirect URLs from section 6 must include the Vercel URL (and `http://localhost:5173/**` for local testing).

## 7. Vercel: frontend environment variables

Vercel → project → **Settings → Environment Variables**:

| Variable | Value |
|---|---|
| `VITE_API_URL` | your Render backend URL |
| `VITE_SUPPORT_EMAIL` | the address people should write to when something goes wrong (the error popup's "Contact us" button; hidden if unset) |
| `VITE_SUPABASE_URL` | same as `frontend/.env.development` |
| `VITE_SUPABASE_ANON_KEY` | same as `frontend/.env.development` |

Then redeploy.

## 8. After it's deployed: test once

- [ ] Open the app with an email that is in `ALLOWED_EMAILS`, then with one that isn't. The second should see "You're not on the list yet", and you should get an email about it.
- [ ] Settings → **Admin** (visible only to the admin emails). Four sections: **Overview** (people active, notes saved, what went wrong), **People**, **Feedback**, **System** (AI budget and backups).
- [ ] GitHub → Actions → **Daily report** → *Run workflow*. You should get the report email.
- [ ] GitHub → Actions → **Nightly backup** → *Run workflow*. The run should finish with an artifact.
- [ ] Tell Claude the results, and it will check everything end to end.

---

## Plans and payments (Razorpay)

Off until you do this. Try it all with Razorpay's **Test mode** keys first.

1. Run `scripts/migration_58_billing.sql` in the Supabase SQL editor.
2. Decide the prices and allowances in `plans.py` (they are suggestions). Have an accountant say whether GST applies, and a lawyer read `/pricing`, `/refunds`, `/contact` and the Terms.
3. Razorpay dashboard: make four **Plans** (Pro monthly, Pro yearly, Max monthly, Max yearly) with exactly the amounts in `plans.py`. If an amount differs, the app refuses to sell that plan and emails you.
4. Razorpay dashboard → Webhooks: add `https://<your Render address>/api/billing/webhook`, choose every `subscription.*` event, and set a secret (`openssl rand -hex 32`).
5. Render → Environment. Type the keys there yourself; never into chat or the code:

| Variable | Value |
|---|---|
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay → API keys |
| `RAZORPAY_WEBHOOK_SECRET` | the secret from step 4 |
| `RAZORPAY_PLAN_PRO_MONTH`, `RAZORPAY_PLAN_PRO_YEAR`, `RAZORPAY_PLAN_MAX_MONTH`, `RAZORPAY_PLAN_MAX_YEAR` | the four `plan_…` ids |
| `PLANS_ON` | `1`. Without the keys, limits apply but nobody can pay |

6. Vercel: set `VITE_SUPPORT_EMAIL`, which `/contact` shows.
7. In Test mode go through "Plans and payments" in `docs/TEST_PACK.md`, then swap in the live keys and live plan ids.

The Render free plan sleeps. Razorpay sends a message again if it isn't answered, so nothing is lost, but a plan can take longer to come on.

## Optional

- **Rotate the Resend key.** It was pasted in chat. In Resend, create a new key, update `.env` and Render, then delete the old key.
- **Verify a sending domain in Resend.** Only needed if you want to email anyone other than yourself. Alerts to you work without it.
- **Sentry** (free) for extra error tracking: create a project, then set `SENTRY_DSN` on Render. Not required; the built-in alerts already cover errors.

## What you'll get by email (sanket3shah@gmail.com)

| Alert | When |
|---|---|
| Error in … (with a reference code) | Any server error or app crash. The user sees the same code. |
| AI budget past 80% | A Groq model has used 80% of its free daily tokens |
| Groq daily limit hit | Captures and questions fail until it resets |
| Monthly cap reached | A user hit their 50 captures or 50 questions for the month |
| Cohere limit hit | Search falls back to keyword-only; notes saved meanwhile are embedded later (tried again for about an hour, then at the next restart) |
| Not on the invite list | Someone signed in who isn't in `ALLOWED_EMAILS` |
| Daily report | Every evening at 9pm IST |

The same alert is sent at most once an hour, and at most 40 alerts a day (Resend's free plan allows 100 emails a day).

## Free-tier capacity (shared by all users)

These are measured numbers. The admin page shows the live figures.

- About **5.1k AI tokens per capture** and **4.7k per question**. Each Groq model allows 200k tokens a day, **100 requests a day** and 8k tokens a minute (from its response headers), so on Groq alone expect roughly **35–50 captures plus 25–40 questions a day** across everyone. The backup chains (`docs/AI_BACKUPS.md`) add a second and third Groq model and NVIDIA's free models, which publish no daily limit: the admin page's Backup AI card shows how much they carry.
- Each free account has a **daily allowance** for the actions that call an AI model: **10 notes, 3 questions and 12 voice recordings a day** (the day starts over at 5:30 AM India time). To-dos and list entries added by hand call no model and are never limited. Change the numbers on Render without a deploy: `DAILY_CAP_NOTES`, `DAILY_CAP_QUESTIONS`, `DAILY_CAP_VOICE` (`off` removes a cap). Every step now has a backup chain (`llm_chain.py`, table in `docs/AI_BACKUPS.md`), so a question or a note fails only when all of its models are used up. NVIDIA publishes no daily token figure for its free key (only a request rate, reported as about 40 a minute), so watch the admin page's Backup AI card and raise or lower the caps from what it shows.
- Cohere's trial key allows **1,000 calls a month**. Search reranking is capped at 25 a day.

## Meetings

1. Run `scripts/migration_58_billing.sql` (it counts the minutes) and then `scripts/migration_59_meetings.sql` in the Supabase SQL editor. Until then the app says meetings aren't switched on.
2. The words are made by Groq Whisper and the page by a Groq text model. An hour of talk is about 60 short uploads, so the free Groq limits run out quickly: use a paid Groq plan with a spend limit, and turn on zero data retention, before other people use it.
3. To check the writing after changing the prompt or the model: `python -m evals.meetings --env .env` (three made-up conversations, 14 checks, uses no database).

## Connected apps (Claude, ChatGPT)

- [ ] Run `scripts/migration_60_connections.sql`. Until then a connected app sees everything, as it always did, and there is no log.
- [ ] Apps connected before it keep full access (documents excepted) until their owner narrows them in Settings.

## Shared spaces

- [ ] Run `scripts/migration_62_sharing.sql`. Until then the Share button isn't shown.
- [ ] `FRONTEND_URL` on Render must be set: its address is the one in the invite links.
- [ ] Someone invited still needs an account, so the seat limit and the waitlist apply to them too.

## Private spaces

- [ ] Run `scripts/migration_63_private_spaces.sql`. Until then the lock isn't shown and every space is Smart.

## Database: all of 55 to 66 at once

- [ ] Take a backup, then paste `scripts/supabase_55_to_66.sql` into Supabase → SQL Editor and run it. It ends by listing what has run: 52, 53 and 54 must be in the list too. The file only adds; the live version/1.0 keeps working beside it.

## Reminders by email

- [ ] Run `scripts/migration_66_email_reminders.sql` (part of the file above).
- [ ] Resend: verify your domain (Domains → Add), then on Render set `RESEND_API_KEY` and `RESEND_FROM_EMAIL` (an address on that domain). Without the second one the app doesn't offer it. The free plan sends 100 a day.
- The job that sends notifications every minute (`migration_42_reminder_cron.sql`) sends these too.

## Offline

- [ ] Run `scripts/migration_65_offline.sql`. Until then the app still opens and shows its copy with no internet, but adding and changing need a connection.

## Encryption keys

Today one key (`ENCRYPTION_KEY`) opens everybody's text. With this on, each person's text has its own key, and those keys are stored locked with `ENCRYPTION_KEY`. One person's key leaking then opens only that person's text. Someone who has both the database **and** `ENCRYPTION_KEY` can still open everything, so keep them apart.

- [ ] First make sure **every** server that uses this database runs this version. An older one would show the new text as scrambled letters, and going back to an older version later would too. That includes `version/1.0` on Render while it is live.
- [ ] Take a database backup. From now on the `user_key` table matters as much as `ENCRYPTION_KEY`: without a person's row, their text can't be read.
- [ ] Run `scripts/migration_64_person_keys.sql`, then set `PERSON_KEYS=1` on Render. New text uses the new keys.
- [ ] Move what is already there: `PERSON_KEYS=1 python scripts/rekey.py` counts, `--go` does it, `--go --files` does the documents too. It can be stopped and started again. When it counts 0 everywhere, the move is complete.
- A shared space uses its owner's key.

## The redesign: saved chats, hidden names, My context, plan requests, Slack

- [ ] Run `scripts/migration_67_next_version.sql`. Until then the app works, but chats stay on the device they were written on, names go to AI providers as written, and My context, plan requests, Gmail, Slack and Drive search are off.
- [ ] Run `scripts/migration_68_todo_order.sql`. Until then the app works, but to-dos and list entries can't be dragged into another order (cards and spaces can).
- [ ] Run `scripts/migration_69_lock_direct_access.sql` (**security, run it first**). It closes the tables to the website's public key, so only the app's server can read or write them. It changes no data; its last lines list what is still open, which must be nothing.
- Names are hidden from AI for everybody once it has run. Search vectors made before then were made with the real names; they are replaced as notes are changed, and looking for a name goes by the words meanwhile, so nothing needs rebuilding.
- **Check NVIDIA's terms.** The free NVIDIA endpoints are meant for trying models out. Read what they say about keeping or using what is sent, and about real users, before inviting more people. The privacy page doesn't promise anything on NVIDIA's behalf.

## Plans without payments

Works as soon as migration 67 has run; no payment settings needed. People see their allowance and the plans under You → Plan and press **Ask for Pro**. You see who asked in Admin → Plans and press **Give Pro**. With `PLANS_ON=1` the monthly allowances apply; without it the daily ones do.

## Gmail, Slack and Drive

Each is off until its settings exist. Needs migrations 61 and 67.

**Gmail and Drive search** (Google Cloud Console, the project from "Google and email" below):

- [ ] Enable the Gmail API and the Google Drive API.
- [ ] Consent screen: add `gmail.readonly` and `drive.readonly`. Google counts both as **restricted**: until it has reviewed the app, only the test users you list can connect, and the review can include a paid security assessment. For yourself and a few testers no review is needed.
- [ ] The redirect address and the two `GOOGLE_…` settings are the same as below.

**Slack** (api.slack.com → Your apps → Create New App → From scratch):

- [ ] OAuth & Permissions → add the redirect address `https://<your website>/slack-connected`.
- [ ] User Token Scopes: `search:read` only. No bot is needed.
- [ ] Render: `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`.
- [ ] It works in the workspace it was made in. For others: Manage Distribution. A workspace's admin may have to approve it.

## Google and email

Everything here is off until its settings exist. Run `scripts/migration_61_google_email.sql` first.

**Calendar and Drive** (Google Cloud Console, the project that already serves “Continue with Google”):

- [ ] Enable the Google Calendar API, the Google Drive API and the Google Picker API.
- [ ] Consent screen: add the scopes `calendar.events.readonly` and `drive.file`. `drive.file` is a non-sensitive scope. Google decides whether the calendar scope needs its verification; until that is through, only the test users you list can connect.
- [ ] OAuth client (web application): add the redirect address `https://<your website>/google-connected`.
- [ ] Render: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. `FRONTEND_URL` must be set; its first address is the one Google sends people back to.

**Forwarded email** (Resend):

- [ ] Emails → Receiving: use the `….resend.app` address Resend gives you, or a subdomain of your own with the MX record it shows. Don't use the domain your own inbox is on.
- [ ] Webhooks → add `https://<your backend>/api/inbound/webhook` for the event `email.received`.
- [ ] Render: `INBOUND_EMAIL_DOMAIN` (what comes after the @), `INBOUND_WEBHOOK_SECRET` (the signing secret, `whsec_…`), and `RESEND_RECEIVING_KEY` if `RESEND_API_KEY` is allowed only to send.
