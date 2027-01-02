-- schema.sql
-- Run this once in your Supabase project's SQL Editor (Project -> SQL Editor -> New query).
-- Sets up: pgvector extension, the three core tables, a real vector similarity
-- search function (used by db.py's search_interactions_by_embedding), and an
-- ANN index so that search stays fast as your interaction count grows.

-- 1. Enable pgvector (gives Postgres a real `vector` column type + similarity operators)
create extension if not exists vector;

-- 2. Person table
create table if not exists person (
    id bigint generated always as identity primary key,
    user_id uuid references auth.users(id) on delete cascade,
    name text not null,
    aliases jsonb default '[]'::jsonb,        -- list of alternate names/nicknames
    description text default '',              -- general/stable appearance + personality (NOT role/company)
    role text default '',                     -- job title/role, e.g. "Procurement Manager"
    company text default '',                  -- organization/company they're affiliated with
    phone text default '',                    -- e.g. from a scanned business card
    email text default '',                    -- e.g. from a scanned business card
    tags jsonb default '[]'::jsonb,           -- e.g. ["client","friend"]
    first_met_date date,
    created_at timestamptz default now()
);

-- 3. Interaction table
--    embedding dimension is 384 to match the sentence-transformers model
--    "all-MiniLM-L6-v2" used in capture.py. If you swap embedding models,
--    update this dimension to match (and re-embed existing rows).
create table if not exists interaction (
    id bigint generated always as identity primary key,
    user_id uuid references auth.users(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    raw_text text not null,                   -- untouched original note (source of truth)
    date date,
    location text,
    appearance text default '',               -- what they wore/looked like AT THIS SPECIFIC meeting
                                               -- (distinct from person.description, which is stable/general)
    summary text,
    sentiment jsonb default '[]'::jsonb,      -- list of {"topic":..., "sentiment":...} objects
    topics jsonb default '[]'::jsonb,
    extracted_facts jsonb default '{}'::jsonb,
    embedding vector(384),                    -- real vector type, not a JSON list in a text column
    created_at timestamptz default now()
);

-- 4. Task table
create table if not exists task (
    id bigint generated always as identity primary key,
    user_id uuid references auth.users(id) on delete cascade,
    interaction_id bigint references interaction(id) on delete cascade,
    description text not null,
    due_date date,
    status text default 'open',               -- open | done
    created_at timestamptz default now()
);

-- 5. Multi-user: user_id on an existing table from before Supabase Auth
--    existed. The CREATE TABLE statements above already include user_id
--    for new installs - these ALTERs backfill an existing table (a no-op
--    on a fresh install, since the columns already exist), and are safe
--    to re-run. Must run BEFORE match_interactions() below, since that
--    function references interaction.user_id directly - on an existing
--    database, "create table if not exists" alone won't have added it.
--    Nullable for now (existing rows predate any user) - see the
--    backfill step near the bottom of this file.
alter table person add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table interaction add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table task add column if not exists user_id uuid references auth.users(id) on delete cascade;

-- 6. ANN index for fast approximate nearest-neighbor search over embeddings.
--    ivfflat + cosine distance, matching the <=> operator used below.
--    "lists" is a tuning knob - 100 is a reasonable default for a prototype
--    (up to tens of thousands of rows); increase it as your data grows.
create index if not exists interaction_embedding_idx
    on interaction using ivfflat (embedding vector_cosine_ops)
    with (lists = 100);

-- 7. Similarity search function, callable via supabase.rpc("match_interactions", {...})
--    from db.py. This is what makes it a genuine vector search (using the
--    index + cosine distance operator) rather than a Python-side loop.
create or replace function match_interactions (
    query_embedding vector(384),
    match_count int default 5,
    filter_person_id bigint default null,
    filter_user_id uuid default null
)
returns table (
    id bigint,
    person_id bigint,
    raw_text text,
    date date,
    summary text,
    similarity float
)
language sql stable
as $$
    select
        interaction.id,
        interaction.person_id,
        interaction.raw_text,
        interaction.date,
        interaction.summary,
        1 - (interaction.embedding <=> query_embedding) as similarity
    from interaction
    where interaction.embedding is not null
      and (filter_person_id is null or interaction.person_id = filter_person_id)
      and (filter_user_id is null or interaction.user_id = filter_user_id)
    order by interaction.embedding <=> query_embedding
    limit match_count;
$$;

-- 8. Secondary-person links: people mentioned in a note besides its
--    primary person (e.g. "Rhea, Priya's sister") get linked here instead
--    of being buried as text in interaction.extracted_facts, so they're
--    independently queryable later even if they never get their own
--    primary note. Populated by capture.py's resolve_and_link_other_people().
create table if not exists interaction_person (
    id bigint generated always as identity primary key,
    user_id uuid references auth.users(id) on delete cascade,
    interaction_id bigint not null references interaction(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    relation text default '',   -- how they relate to the primary person/note in THIS interaction
    created_at timestamptz default now()
);

-- Backfill for an existing interaction_person table (see note in step 5 -
-- same reasoning, just has to come after this table's own CREATE above).
alter table interaction_person add column if not exists user_id uuid references auth.users(id) on delete cascade;

create index if not exists interaction_person_person_idx on interaction_person(person_id);
create index if not exists interaction_person_interaction_idx on interaction_person(interaction_id);

create index if not exists person_user_id_idx on person(user_id);
create index if not exists interaction_user_id_idx on interaction(user_id);
create index if not exists task_user_id_idx on task(user_id);
create index if not exists interaction_person_user_id_idx on interaction_person(user_id);

-- 9. phone/email on an existing `person` table from before business card
--    capture (card_scan.py) existed. The CREATE TABLE above already
--    includes these for new installs - this is only needed to backfill
--    an existing table, and is safe to re-run.
alter table person add column if not exists phone text default '';
alter table person add column if not exists email text default '';

-- 10. Row Level Security: every table is now scoped to user_id. The
--     backend (db.py) always uses the service_role key, which bypasses
--     RLS entirely, so these policies don't change app behavior - they're
--     defense-in-depth (Supabase's own recommendation for any table with
--     a user_id column) in case anything ever queries these tables with
--     the anon key directly instead of going through the API.
alter table person enable row level security;
alter table interaction enable row level security;
alter table task enable row level security;
alter table interaction_person enable row level security;

drop policy if exists "Users manage their own people" on person;
create policy "Users manage their own people" on person
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage their own interactions" on interaction;
create policy "Users manage their own interactions" on interaction
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage their own tasks" on task;
create policy "Users manage their own tasks" on task
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage their own interaction_person links" on interaction_person;
create policy "Users manage their own interaction_person links" on interaction_person
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 11. ONE-TIME BACKFILL - done (2026-08-15, backfilled onto
--     sanket3shah@gmail.com's account via a one-off script). Left here for
--     reference / in case a fresh install ever needs it again: find your
--     user id in the Supabase dashboard (Authentication -> Users), or run
--     `select id, email from auth.users;`, then:
--
-- update person set user_id = 'YOUR-USER-UUID-HERE' where user_id is null;
-- update interaction set user_id = 'YOUR-USER-UUID-HERE' where user_id is null;
-- update task set user_id = 'YOUR-USER-UUID-HERE' where user_id is null;
-- update interaction_person set user_id = 'YOUR-USER-UUID-HERE' where user_id is null;

-- 12. Now that every row has an owner, enforce it going forward - run
--     this block in the SQL Editor:
alter table person alter column user_id set not null;
alter table interaction alter column user_id set not null;
alter table task alter column user_id set not null;
alter table interaction_person alter column user_id set not null;

-- 13. Phase 6: Google Calendar sync (per-task, manual "Add to Calendar")
--     + opt-in device location on capture.

-- task.calendar_event_id: set once a task has been pushed to the user's
-- Google Calendar (see google_calendar.py) - lets the UI show "already
-- synced" and lets a later "remove" action find the event to delete.
alter table task add column if not exists calendar_event_id text;

-- interaction geo_* columns: an opt-in device location captured AT THE
-- TIME OF LOGGING the note (see ChatInput.tsx's location toggle) -
-- deliberately separate from the existing free-text `location` column
-- above, which is whatever the note's TEXT says (e.g. "at their office
-- downtown", extracted by the LLM) - a different, less precise thing
-- than a device GPS coordinate. maps_url needs no API key (it's a plain
-- Google Maps URL scheme); geo_address is only ever populated if a
-- GOOGLE_MAPS_API_KEY is configured (see google_maps.py) - both are
-- null whenever the user didn't opt in for that note.
alter table interaction add column if not exists geo_lat double precision;
alter table interaction add column if not exists geo_lng double precision;
alter table interaction add column if not exists geo_address text;
alter table interaction add column if not exists maps_url text;

-- google_credentials: one row per user who has connected Google
-- Calendar - holds the OAuth access/refresh token pair. Never returned
-- in any API response; read only server-side by google_calendar.py.
create table if not exists google_credentials (
    user_id uuid primary key references auth.users(id) on delete cascade,
    access_token text not null,
    refresh_token text not null,
    expires_at timestamptz not null,
    scope text default '',
    created_at timestamptz default now()
);

-- oauth_state: short-lived, single-use nonces bridging the "authenticated
-- API call" world and the "unauthenticated browser redirect" world that
-- OAuth's own consent-screen hop requires - see google_calendar.py /
-- api/routers/calendar.py for how `state` carries the user id across
-- that redirect. Consumed (deleted) immediately on use; a row older than
-- ~10 minutes is treated as invalid by the callback handler.
create table if not exists oauth_state (
    state text primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    created_at timestamptz default now()
);

alter table google_credentials enable row level security;
alter table oauth_state enable row level security;

drop policy if exists "Users manage their own google credentials" on google_credentials;
create policy "Users manage their own google credentials" on google_credentials
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage their own oauth state" on oauth_state;
create policy "Users manage their own oauth state" on oauth_state
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 14. Phase 7: richer meeting capture - follow-up ownership, personal
--     notes (kept separate from professional description), meeting
--     type, decisions, and concerns. See extraction.py's schema for how
--     these get populated and retrieval.py's _format_interaction_block
--     for how they surface in Ask/briefing answers.

-- person.personal_notes: same append-on-update convention as
-- person.description (db.update_person_personal_notes) - family,
-- hobbies, interests, life events, kept out of `description` (which is
-- professional/stable demeanor+appearance only).
alter table person add column if not exists personal_notes text default '';

-- task.owner: 'me' (the note-taker owes this) or 'them' (the other
-- person owes it) - plain text like task.status already is, validated
-- at the API layer rather than a DB enum.
alter table task add column if not exists owner text default 'me';

-- interaction.meeting_type: discovery/demo/negotiation/check-in/
-- networking/contract/support/internal/other - free text (not a DB
-- enum) for flexibility, but extraction.py's prompt constrains the LLM
-- to that fixed set.
--
-- REMOVED as a feature (redundant once notes are already sorted into
-- user-managed initiatives) - extraction.py no longer asks the LLM for
-- it, nothing writes it going forward, and the UI no longer reads or
-- edits it. Column kept, not dropped, same as the client/contract tables
-- above - existing rows already tagged aren't destroyed, just no longer
-- shown.
alter table interaction add column if not exists meeting_type text default '';

-- interaction.decisions: settled outcomes reached in the meeting,
-- distinct from the task table's still-open follow-ups.
alter table interaction add column if not exists decisions jsonb default '[]'::jsonb;

-- interaction.concerns: specific objections/hesitations raised, distinct
-- from the general topic-level `sentiment` column.
alter table interaction add column if not exists concerns jsonb default '[]'::jsonb;

-- 15. Phase 10: Clients dashboard. REMOVED from the app (frontend pages,
--     api/routers/clients.py, document_extract.py, and storage.py are all
--     deleted) - these two tables are deliberately left here rather than
--     dropped, so any contract data already saved isn't destroyed; they're
--     just dormant now. Original comment, kept for context: once a deal
--     closed, the finalized agreement (PDF/.docx/scanned photo) was
--     uploaded, structured into these fields, and the original file kept
--     in Supabase Storage - client.document_path was a storage path, not
--     the file itself, served back out via a short-lived signed URL.

create table if not exists client (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    company text not null default '',
    client_legal_name text default '',
    provider_legal_name text default '',
    effective_date date,
    term_months integer,
    end_date date,                            -- explicit from the doc, or effective_date + term_months
    auto_renews boolean default false,
    renewal_notice_days integer,
    fee_amount numeric,
    fee_currency text default '',
    fee_frequency text default '',            -- monthly/quarterly/annual/one-time/other
    payment_terms text default '',
    termination_terms text default '',
    other_terms text default '',              -- catch-all: confidentiality, exclusivity, SLAs, governing law, etc.
    status text default 'active',             -- active/expired/terminated - plain text like task.status
    document_path text,                       -- Supabase Storage path, null if no document was attached
    document_filename text default '',
    created_at timestamptz default now()
);

-- client_signatory: the people named in the agreement (both sides), one
-- row per person. `person_id` links to an existing Person record when a
-- confident name match was found (same person_match.find_confident_match
-- auto-link pattern capture.py's resolve_and_link_other_people already
-- uses for secondary mentions) - null if no confident match, so the name
-- is still kept even when it can't be tied to a Person yet.
create table if not exists client_signatory (
    id bigint generated always as identity primary key,
    client_id bigint not null references client(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,
    role text default '',
    side text default 'client',               -- 'client' or 'provider'
    person_id bigint references person(id) on delete set null,
    created_at timestamptz default now()
);

create index if not exists idx_client_user on client(user_id);
create index if not exists idx_client_signatory_client on client_signatory(client_id);

alter table client enable row level security;
alter table client_signatory enable row level security;

drop policy if exists "Users manage their own clients" on client;
create policy "Users manage their own clients" on client
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage their own client signatories" on client_signatory;
create policy "Users manage their own client signatories" on client_signatory
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 16. person.personal_notes: migrated from a single append-only text blob
--     to a dated timeline (jsonb array of {"date":..., "note":...}
--     objects). The old flat-text version conflated permanent facts
--     ("from Bangalore") with point-in-time ones ("expecting a baby next
--     month") with no way to tell how stale a fact is - a briefing
--     6 months later would state the pregnancy as still-current. Dated
--     entries let both the UI and the briefing LLM reason about recency.
--     Existing text (if any) is migrated into a single entry dated at
--     migration time, since the old format didn't preserve per-note dates.
do $$
begin
    if exists (
        select 1 from information_schema.columns
        where table_name = 'person' and column_name = 'personal_notes' and data_type = 'text'
    ) then
        alter table person rename column personal_notes to personal_notes_old;
        alter table person add column personal_notes jsonb default '[]'::jsonb;
        update person set personal_notes = case
            when personal_notes_old is not null and personal_notes_old != ''
                then jsonb_build_array(jsonb_build_object('date', current_date, 'note', personal_notes_old))
            else '[]'::jsonb
        end;
        alter table person drop column personal_notes_old;
    end if;
end $$;

-- 17. Switch embeddings from local sentence-transformers (384-dim,
--     all-MiniLM-L6-v2) to Cohere's hosted embed-english-v3.0 API
--     (1024-dim) - see embeddings.py. Running the local model in-process
--     was OOM-crashing the deployed backend on Render's free tier
--     (confirmed live: crashed mid-request, every time, computing an
--     embedding). A hosted API call has no local memory footprint.
--
-- All existing data is wiped here rather than migrated - the old 384-dim
-- embeddings are incompatible with the new 1024-dim column regardless
-- (there's no way to "convert" a vector from one model's space to
-- another's), and this is explicitly a clean-slate reset before testing
-- the new setup, not a preserve-old-data migration.
-- GUARDED: this wipe belongs to the one-time switch only. It runs solely while the old 384-number column is still
-- there, so running this whole file again on a live database deletes nothing.
do $$
begin
    if (select format_type(atttypid, atttypmod) from pg_attribute
        where attrelid = 'public.interaction'::regclass and attname = 'embedding') = 'vector(384)' then
        truncate table client_signatory, client, interaction_person, task, interaction, person
            restart identity cascade;
    end if;
end $$;

drop function if exists match_interactions(vector(384), int, bigint, uuid);

alter table interaction alter column embedding type vector(1024);

drop index if exists interaction_embedding_idx;
create index interaction_embedding_idx
    on interaction using ivfflat (embedding vector_cosine_ops)
    with (lists = 100);

create or replace function match_interactions (
    query_embedding vector(1024),
    match_count int default 5,
    filter_person_id bigint default null,
    filter_user_id uuid default null
)
returns table (
    id bigint,
    person_id bigint,
    raw_text text,
    date date,
    summary text,
    similarity float
)
language sql stable
as $$
    select
        interaction.id,
        interaction.person_id,
        interaction.raw_text,
        interaction.date,
        interaction.summary,
        1 - (interaction.embedding <=> query_embedding) as similarity
    from interaction
    where interaction.embedding is not null
      and (filter_person_id is null or interaction.person_id = filter_person_id)
      and (filter_user_id is null or interaction.user_id = filter_user_id)
    order by interaction.embedding <=> query_embedding
    limit match_count;
$$;

-- 18. Per-account settings (theme/font-size preference, Terms of Service
--     acceptance) - one row per user, created on first read by
--     db.get_user_preference(). Kept server-side (not just localStorage)
--     so a preference/acceptance made on the web app also applies on the
--     Android app, since both point at the same account.
create table if not exists user_preference (
    user_id uuid primary key references auth.users(id) on delete cascade,
    theme text not null default 'dark',        -- 'dark' | 'light'
    font_size text not null default 'default', -- 'small' | 'default' | 'large'
    terms_accepted_at timestamptz,             -- null until the user accepts the Terms gate
    updated_at timestamptz not null default now()
);

-- 19. Opt-OUT flag for the scheduled daily-brief email (see
--     api/routers/brief.py's POST /send-daily-emails, run on a schedule
--     by .github/workflows/morning-brief.yml). Defaults to true - the
--     whole point of a daily brief is that it reaches you whether or not
--     you open the app that day, so it should arrive automatically
--     unless someone turns it off, not sit dormant until they discover
--     an opt-in toggle in Settings. The "Send now" button on the Digest
--     page is a separate, explicit per-click resend and is unaffected by
--     this flag either way.
alter table user_preference add column if not exists daily_brief_email_enabled boolean not null default true;

-- 20. Phase 11: Notes / Initiatives. A note (interaction) no longer has
--     to be about a specific person - it can be a standalone idea/
--     reminder (person_id now nullable). Notes can also be classified
--     into a user-managed "initiative" (Tenaxis AI, Personal, Job,
--     Fitness, etc.) - a per-NOTE category, distinct from person.tags
--     (which tags a PERSON, e.g. "client"/"friend").

alter table interaction alter column person_id drop not null;

create table if not exists initiative (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,
    color text,                              -- optional hex, nullable - no v1 color-picker UI
    created_at timestamptz not null default now()
);

create unique index if not exists initiative_user_id_lower_name_idx
    on initiative (user_id, lower(name));

alter table initiative enable row level security;
drop policy if exists "Users manage their own initiatives" on initiative;
create policy "Users manage their own initiatives" on initiative
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ON DELETE SET NULL - deleting an initiative un-categorizes its notes
-- rather than destroying them or blocking the delete.
alter table interaction add column if not exists initiative_id
    bigint references initiative(id) on delete set null;

-- 21. A follow-up task can be about someone OTHER than the interaction's
--     primary person (e.g. a note about a meeting with two people, where
--     the follow-up is specifically for the secondary one) - task.person_id
--     lets a task carry its own specific person instead of always
--     inheriting the interaction's primary person for display. Nullable
--     and ON DELETE SET NULL: null means "use the interaction's primary
--     person" (the existing/default behavior, and what every pre-existing
--     task already implicitly does), not an error state.
alter table task add column if not exists person_id
    bigint references person(id) on delete set null;

-- 22. Encrypt-at-rest for note/person/task content (see crypto_utils.py
--     and db.py's _encrypt_fields()/_decrypt_row()). The app-level key
--     (ENCRYPTION_KEY) encrypts before every write and decrypts after
--     every read - this DDL alone does NOT encrypt any existing data.
--     Existing rows are migrated by the one-off
--     scripts/encrypt_existing_data.py, run once after ENCRYPTION_KEY is
--     in place. No column-type changes needed here: jsonb happily stores
--     a scalar string (a Fernet ciphertext token is just base64 text,
--     and `"a-string"` is valid JSON), so sentiment/topics/
--     extracted_facts/decisions/concerns/personal_notes stay jsonb -
--     confirmed live against production before writing this migration.
--
--     NOT encrypted, deliberately: person.name/aliases/role/company/
--     phone/email/tags and initiative.name - these are used for actual
--     server-side matching (candidate resolution during capture, ilike
--     company grouping, alias lookup) and encrypting them would break
--     that matching.

-- Onboarding tour "seen it" flag - same shape/reasoning as
-- user_preference.terms_accepted_at (section 18): stored server-side,
-- not localStorage, so it follows the account across the web app and
-- the Android app rather than needing to be re-shown on each. Null
-- until the user finishes or skips the tour (see
-- POST /api/settings/complete-tour); both finishing and skipping set it
-- the same way, since there's no separate "explicitly skipped" state to
-- track - either way, don't auto-show it again.
alter table user_preference add column if not exists tour_completed_at timestamptz;

-- 23. The `client`/`client_signatory` tables (section 15) were kept
--     dormant, not dropped, when the Clients/Contracts feature itself
--     was removed from the app - purely so any contract data already
--     saved at the time wasn't destroyed. Confirmed empty (0 rows in
--     both, already truncated back when the feature was removed) and no
--     application code references them anymore (db.py has no
--     client/client_signatory functions at all). Safe to actually drop
--     now - uncomment and run these two lines yourself when ready
--     (left commented rather than run automatically, since dropping a
--     table is irreversible and this file's other statements are all
--     deliberately non-destructive create/alter-if-not-exists):
-- drop table if exists client_signatory;
-- drop table if exists client;

-- 24. Free/premium subscriptions (see entitlements.py). Kept as its own
--     table rather than more columns on user_preference - this maps
--     directly onto a payment provider's own webhook events
--     (checkout completed / subscription updated / canceled), so it's
--     natural for a webhook handler to upsert this whole row wholesale
--     without touching unrelated UI settings. `tier` is the source of
--     truth entitlements.py reads; the provider fields exist so a
--     webhook can find the right row and so support can look up "what
--     did this user actually pay for" without leaving this table.
create table if not exists subscription (
    user_id uuid primary key references auth.users(id) on delete cascade,
    tier text not null default 'free',              -- 'free' | 'premium'
    status text not null default 'active',          -- 'active' | 'canceled' | 'past_due'
    provider text,                                   -- e.g. 'stripe' - null while still on free
    provider_customer_id text,
    provider_subscription_id text,
    current_period_end timestamptz,                  -- premium access is honored through this date
                                                       -- even after cancellation (paid-through period)
    created_at timestamptz default now(),
    updated_at timestamptz default now()
);

-- Monthly usage counters for free-tier metering (see entitlements.py's
-- check_and_increment()). One row per (user, resource, calendar month) -
-- `period` is the month's first day (e.g. '2026-09-01'), so "this
-- month's count" is always a single-row lookup, and old rows are just
-- inert history (nothing needs to actively reset them at month-end).
create table if not exists usage_counter (
    user_id uuid not null references auth.users(id) on delete cascade,
    resource text not null,      -- e.g. 'interactions_logged', 'ai_questions_asked'
    period date not null,        -- first day of the calendar month this count applies to
    count integer not null default 0,
    primary key (user_id, resource, period)
);

-- Atomic "insert or +1" for usage_counter, called via
-- supabase.rpc("increment_usage_counter", {...}) from db.increment_usage().
-- Needed because two concurrent requests each doing a Python-side
-- read-then-write (get count, add 1, write) could both read the same
-- starting value and one increment would be lost - `on conflict ... do
-- update` pushes the read-modify-write into a single atomic statement
-- instead.
create or replace function increment_usage_counter (
    p_user_id uuid,
    p_resource text,
    p_period date
)
returns integer
language sql
as $$
    insert into usage_counter (user_id, resource, period, count)
    values (p_user_id, p_resource, p_period, 1)
    on conflict (user_id, resource, period)
    do update set count = usage_counter.count + 1
    returning count;
$$;

-- 25. What the account is used for - 'work', 'personal' or 'both' -
--     asked once during onboarding (frontend UsageModeSheet) and editable
--     in Settings. Drives which features/wording the app leads with
--     (business-card scan and company briefings are work features, Home
--     shortcuts and Today's wording adapt, the morning brief's tone
--     shifts) - it never hides or changes stored data. Nullable on
--     purpose: null = "not asked yet", which is what makes the
--     onboarding question appear, including once for every existing
--     account.
alter table user_preference add column if not exists usage_mode text
    check (usage_mode in ('work', 'personal', 'both'));

-- 26. Document organizer - uploaded files (IDs, statements, contracts,
--     decks...) that organize themselves (documents.py asks Gemini for a
--     title/category/owner/expiry on upload) and can be pulled back up
--     from chat ("pull my aadhaar and photo"). The file bytes live in a
--     PRIVATE Supabase Storage bucket ("documents", created by
--     documents.ensure_bucket()), Fernet-encrypted by the app before
--     upload exactly like note content - so storage access alone yields
--     ciphertext. This row is the searchable index over those files;
--     title/description/file_name/extracted_text/tags/owner are encrypted
--     too (search runs in Python after decryption - personal scale - not
--     in SQL). `source` is 'upload' today; it exists so a future Google
--     Drive import can land in the same table.
create table if not exists document (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null,                         -- encrypted
    description text,                            -- encrypted
    category text not null default 'Other',      -- one of documents.CATEGORIES
    tags text,                                   -- encrypted JSON list
    owner text,                                  -- encrypted: 'Me' or whose document it is
    person_id bigint references person(id) on delete set null,
    initiative_id bigint references initiative(id) on delete set null,
    file_name text not null,                     -- encrypted
    mime_type text not null,
    size_bytes bigint not null,
    storage_path text not null,
    thumb_path text,
    extracted_text text,                         -- encrypted; what Gemini read off the file
    issue_date date,
    expiry_date date,
    embedding vector(1024),                      -- Cohere, from title/description/text
    source text not null default 'upload',
    created_at timestamptz not null default now()
);

create index if not exists document_user_id_idx on document (user_id, created_at desc);

alter table document enable row level security;
drop policy if exists "Users manage their own documents" on document;
create policy "Users manage their own documents" on document
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 27. One Google connection for everything + Google Drive import.
--     google_credentials now backs every Google feature (google_oauth.py):
--     its `scope` says which ones are granted (calendar, drive), and
--     google_email labels which account is connected in Settings.
--     drive_folder = a Drive folder the user added to their documents;
--     google_drive.py syncs its files into `document` rows with
--     source='gdrive' - indexed (AI-filed, searchable, with an encrypted
--     thumbnail) but NOT copied: the bytes are fetched live from Drive when
--     opened or shared, hence storage_path becoming nullable. `hidden`
--     marks a Drive file the user removed from MyConfía so the next sync
--     doesn't bring it back (it's never deleted from Drive itself).
alter table google_credentials add column if not exists google_email text;

create table if not exists drive_folder (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    folder_id text not null,                     -- Google Drive folder id
    name text not null,
    status text not null default 'pending',      -- pending | syncing | ready | error
    total_files int not null default 0,
    synced_files int not null default 0,
    error text,
    last_synced_at timestamptz,
    created_at timestamptz not null default now(),
    unique (user_id, folder_id)
);

alter table drive_folder enable row level security;
drop policy if exists "Users manage their own drive folders" on drive_folder;
create policy "Users manage their own drive folders" on drive_folder
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table document alter column storage_path drop not null;
alter table document add column if not exists drive_file_id text;
alter table document add column if not exists drive_folder_id bigint references drive_folder(id) on delete cascade;
alter table document add column if not exists drive_modified_time text;
alter table document add column if not exists hidden boolean not null default false;
create unique index if not exists document_drive_file_idx
    on document (user_id, drive_file_id) where drive_file_id is not null;

-- 28. Unified retrieval index (search_index.py) - ONE searchable layer over
--     every source, used by the retrieval agent (agent.py). Each row is a
--     "chunk": a short, self-contained text for one entity (a note, a task,
--     a person's profile card, a document) plus filterable metadata.
--     DERIVED data: rebuilt from the source tables at any time
--     (scripts/reindex_search.py), and refreshed automatically after every
--     write, so it can never become the source of truth.
--     `text` is Fernet-encrypted like all other content - keyword (BM25)
--     scoring therefore runs in Python after decryption (personal scale);
--     vector similarity runs in SQL via match_search_chunks() below.
create table if not exists search_chunk (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null,                  -- note | task | person | document
    entity_id bigint not null,           -- id in the source table for `kind`
    title text,                          -- encrypted, short label for citations
    text text not null,                  -- encrypted, what gets searched / shown to the agent
    embedding vector(1024),
    item_date date,                      -- note date / task due / doc created
    person_ids bigint[] not null default '{}',
    initiative_id bigint,
    meta jsonb not null default '{}',    -- non-sensitive extras (status, owner, category)
    updated_at timestamptz not null default now(),
    unique (user_id, kind, entity_id)
);

create index if not exists search_chunk_user_kind_idx on search_chunk (user_id, kind);
create index if not exists search_chunk_embedding_idx
    on search_chunk using hnsw (embedding vector_cosine_ops);

alter table search_chunk enable row level security;
drop policy if exists "Users manage their own search chunks" on search_chunk;
create policy "Users manage their own search chunks" on search_chunk
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function match_search_chunks (
    query_embedding vector(1024),
    filter_user_id uuid,
    match_count int default 40,
    filter_kinds text[] default null,
    filter_person_id bigint default null,
    filter_initiative_id bigint default null,
    date_from date default null,
    date_to date default null
)
returns table (id bigint, kind text, entity_id bigint, similarity float)
language sql stable
as $$
    select c.id, c.kind, c.entity_id, 1 - (c.embedding <=> query_embedding) as similarity
    from search_chunk c
    where c.user_id = filter_user_id
      and c.embedding is not null
      and (filter_kinds is null or c.kind = any(filter_kinds))
      and (filter_person_id is null or filter_person_id = any(c.person_ids))
      and (filter_initiative_id is null or c.initiative_id = filter_initiative_id)
      and (date_from is null or c.item_date >= date_from)
      and (date_to is null or c.item_date <= date_to)
    order by c.embedding <=> query_embedding
    limit match_count;
$$;

-- 29. Knowledge graph + facts (graph.py). Derived deterministically from what
--     note extraction / filing already returns - no extra LLM calls.
--     (entity_edge and fact, first defined here, are now relationship and
--     person_fact - see section 31, which also upgrades a database that
--     already has the old names.)
--     organization: companies as real records, matched case- and
--       suffix-insensitively via name_key ("Northwind Pvt Ltd" = "northwind").
--     entity_edge: typed links between entities - person works_at
--       organization (with valid_from/valid_to, so job changes keep
--       history), person family/colleague/friend/related_to person (label
--       keeps the words used, e.g. "Priya's sister"), document belongs_to
--       person/organization. Polymorphic (type + id), so deletes/merges are
--       handled in graph.py rather than by foreign keys.
--     fact: one attribute value about one entity, with provenance (which
--       note/document/edit it came from), when it was observed, and
--       supersession: a new role/company/phone never overwrites the old one,
--       it supersedes it - so "where did Priya work before?" is answerable.
create table if not exists organization (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,
    name_key text not null,
    created_at timestamptz not null default now(),
    unique (user_id, name_key)
);

alter table organization enable row level security;
drop policy if exists "Users manage their own organizations" on organization;
create policy "Users manage their own organizations" on organization
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 30. Daily brief cache (morning_brief.py). The brief used to be re-written
--     by the LLM on every visit to the Today tab, so its wording changed
--     each time and each visit cost a model call. Now one brief is kept
--     per user per day, and reused as long as the facts it was written
--     from (tasks, calendar, quiet contacts) haven't changed - the
--     `fingerprint`. The in-app view, the "Email" button and the morning
--     cron therefore all show the same text. `brief` is encrypted like
--     every other content field. Safe to run more than once.
create table if not exists daily_brief (
    user_id uuid not null references auth.users(id) on delete cascade,
    brief_date date not null,
    fingerprint text not null,
    brief text not null,                 -- encrypted
    created_at timestamptz not null default now(),
    primary key (user_id, brief_date)
);
alter table daily_brief enable row level security;
drop policy if exists "Users read their own daily brief" on daily_brief;
create policy "Users read their own daily brief" on daily_brief
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 31. Memory layer: person_fact, relationship, key_date (graph.py,
--     memory_schema.py). What the app REMEMBERS about people, in typed rows
--     that can be filtered and joined - not one free-text blob per person.
--     person_fact   one attribute value about a person (likes, hobby, diet,
--                   lives_in, role, ...), about themself or a relative
--                   (subject = self | spouse | child | parent | ...). Old
--                   values are superseded, never overwritten, so history
--                   stays answerable. `value` is encrypted; `value_norm` is
--                   a plain lower-case copy kept ONLY for non-sensitive
--                   attributes, so "which friends are vegetarian" is a query;
--                   sensitive ones (health) are flagged and get no plain copy.
--     relationship  who is linked to whom (person - person, person works_at
--                   organization, document belongs_to person). `rel_type`
--                   says what src IS to dst (spouse | parent | child |
--                   sibling | relative | friend | colleague | other); the
--                   inverse is worked out in code, not stored twice.
--     key_date      recurring dates: birthday, anniversary, custom. Month
--                   and day are plain columns so "whose birthday is next
--                   month" is a query; label and names are encrypted. A
--                   month with no day is allowed ("turns 5 in June").
--     person_fact and relationship were first created as `fact` and
--     `entity_edge` (section 29, first version): a database that has those
--     gets them renamed and extended in place, keeping every row. Safe to
--     run more than once.

do $$
begin
    if to_regclass('public.fact') is not null and to_regclass('public.person_fact') is null then
        alter table fact rename to person_fact;
    end if;
    if to_regclass('public.entity_edge') is not null and to_regclass('public.relationship') is null then
        alter table entity_edge rename to relationship;
    end if;
end $$;

create table if not exists person_fact (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    attribute text not null,             -- likes | dislikes | hobby | diet | lives_in | role | company | ... (memory_schema.py)
    subject text not null default 'self',-- self | spouse | child | parent | sibling | pet | other
    subject_name text,                   -- encrypted: "Anya" when the fact is about a relative
    value text not null,                 -- encrypted
    value_norm text,                     -- plain, lower-case; NULL for sensitive attributes
    confidence text not null default 'stated',   -- stated | likely (hearsay)
    is_sensitive boolean not null default false,
    source_type text,                    -- interaction | document | manual | backfill
    source_id bigint,
    observed_on date,                    -- when the app learned it
    valid_to date,                       -- when it stopped being true / was replaced
    superseded_by bigint references person_fact(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- Bring a renamed `fact` table up to the same shape.
do $$
begin
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'person_fact' and column_name = 'entity_id') then
        delete from person_fact where entity_type <> 'person';
        alter table person_fact rename column entity_id to person_id;
        alter table person_fact drop column entity_type;
    end if;
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'person_fact' and column_name = 'superseded_on') then
        alter table person_fact rename column superseded_on to valid_to;
    end if;
end $$;
alter table person_fact add column if not exists subject text not null default 'self';
alter table person_fact add column if not exists subject_name text;
alter table person_fact add column if not exists value_norm text;
alter table person_fact add column if not exists confidence text not null default 'stated';
alter table person_fact add column if not exists is_sensitive boolean not null default false;
alter table person_fact add column if not exists updated_at timestamptz not null default now();
delete from person_fact where person_id not in (select id from person);
do $$
begin
    if not exists (select 1 from pg_constraint
                   where conrelid = 'public.person_fact'::regclass and confrelid = 'public.person'::regclass) then
        alter table person_fact add constraint person_fact_person_fk
            foreign key (person_id) references person(id) on delete cascade;
    end if;
end $$;
drop index if exists fact_entity_idx;
create index if not exists person_fact_person_idx on person_fact (user_id, person_id);
create index if not exists person_fact_attr_idx on person_fact (user_id, attribute, value_norm);

create table if not exists relationship (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    src_type text not null,              -- person | organization | document | interaction
    src_id bigint not null,
    rel text not null,                   -- works_at | family | colleague | friend | related_to | belongs_to
    dst_type text not null,
    dst_id bigint not null,
    rel_type text,                       -- what src IS to dst: spouse | parent | child | sibling | relative | friend | colleague | other
    label text,                          -- encrypted: the words used ("Priya's sister", "VP Operations")
    source_type text,                    -- interaction | document | manual | backfill
    source_id bigint,
    valid_from date,
    valid_to date,                       -- null = current
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, src_type, src_id, rel, dst_type, dst_id)
);
alter table relationship add column if not exists rel_type text;
alter table relationship add column if not exists updated_at timestamptz not null default now();
drop index if exists entity_edge_src_idx;
drop index if exists entity_edge_dst_idx;
create index if not exists relationship_src_idx on relationship (user_id, src_type, src_id);
create index if not exists relationship_dst_idx on relationship (user_id, dst_type, dst_id);

create table if not exists key_date (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    date_type text not null check (date_type in ('birthday', 'anniversary', 'custom')),
    label text,                          -- encrypted: "Birthday", "Wedding anniversary", "Son's annual day"
    subject text not null default 'self',-- whose date: self | spouse | child | parent | sibling | other
    subject_name text,                   -- encrypted: "Anya"
    month smallint not null check (month between 1 and 12),
    day smallint check (day between 1 and 31),   -- null = month known, day not
    year smallint check (year between 1900 and 2100),   -- birth year / wedding year, only when stated
    remind_days_before smallint,
    source_type text,                    -- interaction | manual | backfill
    source_id bigint,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists key_date_person_idx on key_date (user_id, person_id);
create index if not exists key_date_month_day_idx on key_date (user_id, month, day);

alter table person_fact enable row level security;
alter table relationship enable row level security;
alter table key_date enable row level security;
drop policy if exists "Users manage their own facts" on person_fact;
drop policy if exists "Users manage their own person facts" on person_fact;
create policy "Users manage their own person facts" on person_fact
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage their own edges" on relationship;
drop policy if exists "Users manage their own relationships" on relationship;
create policy "Users manage their own relationships" on relationship
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage their own key dates" on key_date;
create policy "Users manage their own key dates" on key_date
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 32. A task's deadline can carry a time of day ("finish the project by 7pm").
--     due_time is null for the usual date-only deadline. Safe to run more than once.
alter table task add column if not exists due_time time;

-- 33. Initiative digest cache (initiative_digest.py). The Notes page shows
--     each initiative as ONE living page - a one-line summary and the
--     points from all its notes, organised into short sections. That is
--     written by the LLM only when the initiative's notes change (the
--     `fingerprint`), then served from here. initiative_id 0 = notes with
--     no initiative ("Others"). `digest` is encrypted JSON text.
--     Safe to run more than once.
create table if not exists initiative_digest (
    user_id uuid not null references auth.users(id) on delete cascade,
    initiative_id bigint not null,
    fingerprint text not null,
    digest text not null,                -- encrypted JSON {summary, sections}
    created_at timestamptz not null default now(),
    primary key (user_id, initiative_id)
);
alter table initiative_digest enable row level security;
drop policy if exists "Users read their own initiative digests" on initiative_digest;
create policy "Users read their own initiative digests" on initiative_digest
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 34. The user's own order for initiatives (the chip row and the Notes
--     page follow it). Null = not ordered yet, sorted after the ordered
--     ones by creation time. Safe to run more than once.
alter table initiative add column if not exists position integer;

-- 35. Observability (observability.py). One row per thing worth knowing:
--     an API request, an LLM or Cohere call (model, tokens, feature), a
--     capture/question, a limit being hit, or an error (with the reference
--     code the user was shown). Feeds the admin page and the daily report;
--     rows older than 30 days are deleted by the daily report job. Never
--     holds note or question text. Server-side only: RLS on, no policies,
--     so only the backend's service key can read or write it.
--     Safe to run more than once.
create table if not exists app_event (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    user_id uuid references auth.users(id) on delete cascade,
    kind text not null,          -- request | llm | cohere | usage | limit | error | refused | client_error
    name text not null,          -- route, feature, limit or place of the error
    status integer,
    duration_ms integer,
    model text,
    tokens integer,
    error_id text,
    detail jsonb not null default '{}'::jsonb
);
create index if not exists app_event_created_at_idx on app_event (created_at);
create index if not exists app_event_user_created_idx on app_event (user_id, created_at);
alter table app_event enable row level security;

-- 36. Web Push subscriptions (push_notify.py) - one row per browser/device that turned on
--     task reminders. `timezone` is the device's IANA zone ("Asia/Kolkata") so 9 AM and 5 PM
--     are the user's own 9 and 5. last_9am / last_5pm hold the local DATE a reminder was last
--     sent in that slot, so the half-hourly job never sends one twice. The endpoint is the
--     push service's address for the device (unique). Safe to run more than once.
create table if not exists push_subscription (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    endpoint text not null unique,
    p256dh text not null,
    auth text not null,
    timezone text not null default 'UTC',
    last_9am date,
    last_5pm date,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists push_subscription_user_idx on push_subscription (user_id);
alter table push_subscription enable row level security;
drop policy if exists "Users manage their own push subscriptions" on push_subscription;
create policy "Users manage their own push subscriptions" on push_subscription
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 37. One message, several initiatives (api/routers/capture.py): the notes made from one message are saved as one
--     note per initiative. The first holds the original text; the others point at it with source_id instead of
--     repeating it, and are deleted with it (on delete cascade, which also removes their tasks). Safe to run more
--     than once. Until it has been run, the app keeps the original text on every note, as before.
alter table interaction add column if not exists source_id bigint references interaction(id) on delete cascade;
create index if not exists interaction_source_idx on interaction (source_id);
notify pgrst, 'reload schema';

-- 38. Task options (api/routers/tasks.py, push_notify.py): a priority the user sets (high / normal / low), a reminder date
--     (remind_on - a push at 9 AM that day; reminded_on remembers it was sent), and the task's own category
--     (initiative_id), so a task can be moved to another category without moving the note it came from. Existing tasks
--     take their note's category. Safe to run more than once. Until it has been run, tasks still list and save
--     as before; changing priority, reminder or category says to run this first.
alter table task add column if not exists priority text not null default 'normal';
alter table task add column if not exists remind_on date;
alter table task add column if not exists reminded_on date;
alter table task add column if not exists initiative_id bigint references initiative(id) on delete set null;
update task set initiative_id = interaction.initiative_id
  from interaction
  where task.interaction_id = interaction.id and task.initiative_id is null and interaction.initiative_id is not null;
create index if not exists task_initiative_idx on task (initiative_id);
create index if not exists task_remind_on_idx on task (remind_on) where remind_on is not null;
notify pgrst, 'reload schema';

-- 40. Lists. Everything to do or keep track of is an item (a `task` row); a list is a named
--     pile of items - Movies, Books, Groceries, Birthdays, Routines. An item with no list is a
--     plain to-do in the main Tasks list. A list name is matched server-side when a capture
--     says "add X to my reading list", so (like initiative.name) it is not encrypted.
create table if not exists item_list (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,
    emoji text,
    position integer,
    created_at timestamptz not null default now()
);
create unique index if not exists item_list_user_lower_name_idx on item_list (user_id, lower(name));
alter table item_list enable row level security;
drop policy if exists "Users manage their own lists" on item_list;
create policy "Users manage their own lists" on item_list
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- An item no longer needs a note: "add Dune to my reading list" saves only the item.
--   list_id       - its list (null = the main Tasks list); deleting a list deletes its items
--   initiative_id - its category, set directly now that there may be no note to inherit it from
--   repeat        - null | daily | weekdays | weekly | monthly | yearly | hours:N
--   detail        - extra context kept with the item (encrypted, like description)
--   reminded_key  - the occurrence its push reminder was last sent for, so it is sent once
alter table task add column if not exists list_id bigint references item_list(id) on delete cascade;
alter table task add column if not exists initiative_id bigint references initiative(id) on delete set null;
alter table task add column if not exists repeat text;
alter table task add column if not exists detail text;
alter table task add column if not exists reminded_key text;
create index if not exists task_list_id_idx on task (list_id);

-- Existing tasks take their category from the note they came from.
update task t set initiative_id = i.initiative_id
from interaction i
where t.interaction_id = i.id and t.initiative_id is null and i.initiative_id is not null;

-- A "Shopping"/"Groceries" initiative was really a list: turn it into one, move its to-dos
-- across, and drop the initiative (its notes stay, uncategorized).
insert into item_list (user_id, name, emoji)
select user_id, name, '🛒' from initiative where lower(name) in ('shopping', 'groceries')
on conflict do nothing;
update task t set list_id = l.id, initiative_id = null
from initiative ini, item_list l
where t.initiative_id = ini.id and lower(ini.name) in ('shopping', 'groceries')
  and l.user_id = ini.user_id and lower(l.name) = lower(ini.name);
delete from initiative where lower(name) in ('shopping', 'groceries');

-- 41. A task's reminder (remind_on, the day) can now say WHEN that day: remind_time. Null means the default,
--     9 AM, so every reminder set before this keeps arriving at 9 AM. The scheduler (api/routers/push.py ->
--     push_notify.send_task_reminders) sends it once that time has passed on that day in the device's own
--     time zone; reminded_on remembers it was sent. Until this has run, reminders work as before (9 AM) and
--     choosing a time says to run this first.
alter table task add column if not exists remind_time time;
notify pgrst, 'reload schema';

-- 42. The reminder job runs every minute from Supabase (pg_cron + pg_net + Vault), not GitHub
--     Actions. Fill in the two placeholders in scripts/migration_42_reminder_cron.sql and run it.

-- 43. Per-user storage totals for the admin page (api/routers/admin.py). Counts and byte sizes only,
--     service-role only. Run scripts/migration_43_admin_storage.sql.

-- 43. "Create a reading list in Personal": a list (label) can now say which space it lives in. New entries added
--     to it without a space of their own go there, and the space's page shows the label even before it holds
--     anything. Null = no home yet (it shows under Others, and takes the space of its first entry as before).
--     Deleting the space just clears this (the list stays). Until it has run, lists work as before.
alter table item_list add column if not exists initiative_id bigint references initiative(id) on delete set null;
notify pgrst, 'reload schema';

-- 44. Until now "Reading list" was one list for the whole account, with entries from several spaces. Now each space has
--     its own lists: the same name can exist in two spaces. This
--       1. makes a list's name unique per space (not per account),
--       2. gives every list a space (the one most of its entries are in, if it had none),
--       3. splits a list that holds entries from other spaces: each of those spaces gets its own list of the same
--          name, and the entries move onto it, and
--       4. puts the entries that had no space into their list's space.
--     Nothing is deleted. Entries keep their wording, dates and ticks.
drop index if exists item_list_user_lower_name_idx;
create unique index if not exists item_list_user_space_name_idx on item_list (user_id, coalesce(initiative_id, 0), lower(name));

do $$
declare
    l record;
    x record;
    home bigint;
    copy_id bigint;
begin
    for l in select * from item_list loop
        home := l.initiative_id;
        if home is null then
            select t.initiative_id into home from task t
            where t.list_id = l.id and t.initiative_id is not null
            group by t.initiative_id order by count(*) desc, t.initiative_id limit 1;
            if home is not null then
                update item_list set initiative_id = home where id = l.id;
            end if;
        end if;

        -- entries filed under another space move to that space's own list of the same name
        for x in select distinct t.initiative_id as space from task t
                 where t.list_id = l.id and t.initiative_id is not null and t.initiative_id is distinct from home loop
            select id into copy_id from item_list
            where user_id = l.user_id and initiative_id = x.space and lower(name) = lower(l.name);
            if copy_id is null then
                insert into item_list (user_id, name, emoji, initiative_id)
                values (l.user_id, l.name, l.emoji, x.space) returning id into copy_id;
            end if;
            update task set list_id = copy_id where list_id = l.id and initiative_id = x.space;
        end loop;

        -- entries with no space of their own live where their list lives
        if home is not null then
            update task set initiative_id = home where list_id = l.id and initiative_id is null;
        end if;
    end loop;
end $$;
notify pgrst, 'reload schema';

-- 45. "Remind me before": minutes before a task's due time to be reminded (null = none).
alter table task add column if not exists remind_before integer;

-- 46. Per device (a row of push_subscription): the morning and evening summary can each be switched off and moved to a
--     time of the user's choosing (the device's local time, "HH:MM"); alarm_style makes the reminders for individual
--     tasks ring like an alarm (a full-screen card with sound and vibration) instead of a quiet notification.
--     The defaults are exactly what every device had before: 9 AM and 5 PM, no alarm.
alter table push_subscription add column if not exists morning_on boolean not null default true;
alter table push_subscription add column if not exists morning_time text not null default '09:00';
alter table push_subscription add column if not exists evening_on boolean not null default true;
alter table push_subscription add column if not exists evening_time text not null default '17:00';
alter table push_subscription add column if not exists alarm_style boolean not null default false;

-- 47. User feedback: a "how is it going?" rating, reported problems, and "ask me later" markers (so the
--     rating card is asked once per account, not once per device). Read and written only by the backend's
--     service key (RLS on, no policies), like app_event. Shown on the admin page (api/routers/admin.py).
--     Safe to run more than once.
create table if not exists feedback (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null check (kind in ('rating', 'issue', 'snooze')),
    rating smallint check (rating between 1 and 4),      -- 1 poor, 2 okay, 3 good, 4 loving it (kind = 'rating')
    tags text[] not null default '{}',                    -- the reasons / category the person picked
    message text,                                         -- optional, written by the person
    screen text,                                          -- where in the app it was sent from
    context jsonb not null default '{}'::jsonb,           -- app version, last error reference, optional pasted reply
    status text not null default 'new' check (status in ('new', 'seen', 'fixed'))
);
create index if not exists feedback_created_at_idx on feedback (created_at);
create index if not exists feedback_user_created_idx on feedback (user_id, created_at);
alter table feedback enable row level security;
notify pgrst, 'reload schema';

-- 48. When a person last disconnected Claude from their account. Every Claude sign-in token issued BEFORE this moment
--     stops working at once (api/routers/mcp.py checks it), so "Disconnect" in Settings really cuts access instead of
--     waiting for the tokens to expire. Null = never disconnected.
alter table user_preference add column if not exists mcp_revoked_at timestamptz;
notify pgrst, 'reload schema';

-- 49. One row per person per day they used the app, kept for good. The detailed usage events are deleted after 30 days
--     (api/routers/admin.py), so without this "how many days has this person used the app?" could only look 30 days back.
--     Filled by the backend as people use the app (observability.py); the inserts below add what we still know from before.
--     Counts days only - never what was done. Read only by the backend's service key. Safe to run more than once.
create table if not exists user_activity_day (
    user_id uuid not null references auth.users(id) on delete cascade,
    day date not null,
    primary key (user_id, day)
);
alter table user_activity_day enable row level security;
insert into user_activity_day (user_id, day)
    select distinct user_id, (created_at at time zone 'utc')::date from app_event
    where user_id is not null and kind in ('request', 'usage', 'llm')
    on conflict do nothing;
insert into user_activity_day (user_id, day)
    select distinct user_id, (created_at at time zone 'utc')::date from interaction
    where user_id is not null and created_at is not null
    on conflict do nothing;
notify pgrst, 'reload schema';

-- 51. The come-back nudge (push_notify.send_inactivity_nudges): a person who has not used the app for 3 days gets one friendly
--     notification around midday, then at most one a week, and none once they have been away a month. nudged_on is the local
--     day the last one went out; it is kept on each of the person's devices so it is never sent twice. Until this column
--     exists the backend sends no nudges at all.
alter table push_subscription add column if not exists nudged_on date;
notify pgrst, 'reload schema';

-- 52. People: who a note or to-do involves (people.py, api/routers/people.py). Reuses the person / interaction_person /
--     person_fact tables from earlier versions, so people saved back then come back. Safe to run more than once.

create table if not exists person (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,                       -- plain on purpose: matching needs it (see section 22)
    aliases jsonb default '[]'::jsonb,
    role text default '',
    company text default '',
    first_met_date date,
    created_at timestamptz default now()
);
alter table person add column if not exists relation text default '';   -- how they relate to the user ("Sister")

create table if not exists interaction_person (
    id bigint generated always as identity primary key,
    user_id uuid references auth.users(id) on delete cascade,
    interaction_id bigint not null references interaction(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    relation text default '',
    created_at timestamptz default now()
);

create table if not exists person_fact (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    attribute text not null,
    subject text not null default 'self',
    subject_name text,                        -- encrypted
    value text not null,                      -- encrypted
    value_norm text,
    confidence text not null default 'stated',
    is_sensitive boolean not null default false,
    source_type text,
    source_id bigint,
    observed_on date,
    valid_to date,
    superseded_by bigint references person_fact(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists task_person (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    task_id bigint not null references task(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    created_at timestamptz not null default now(),
    unique (task_id, person_id)
);

-- A question waiting for the user: "which Priya?" (kind 'ask') or "add Ravi to People?" (kind 'offer').
create table if not exists person_pending (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null check (kind in ('ask', 'offer')),
    name text not null,                       -- encrypted
    payload text not null,                    -- encrypted JSON: which notes / to-dos / facts are waiting
    created_at timestamptz not null default now()
);

-- Deleting a person must NEVER delete notes or to-dos. The first schema linked a note to its person with
-- "on delete cascade"; change that to "set null".
alter table interaction add column if not exists person_id bigint references person(id) on delete set null;
alter table task add column if not exists person_id bigint references person(id) on delete set null;
do $$
declare c record;
begin
    for c in
        select conname, conrelid::regclass::text as tbl
        from pg_constraint
        where contype = 'f' and confrelid = 'public.person'::regclass and confdeltype <> 'n'
          and conrelid in ('public.interaction'::regclass, 'public.task'::regclass)
    loop
        execute format('alter table %s drop constraint %I', c.tbl, c.conname);
        execute format('alter table %s add constraint %I foreign key (person_id) references person(id) on delete set null',
                       c.tbl, c.conname);
    end loop;
end $$;

create index if not exists person_user_id_idx on person (user_id);
create index if not exists interaction_person_user_id_idx on interaction_person (user_id);
create index if not exists task_person_user_idx on task_person (user_id, person_id);
create index if not exists person_fact_person_idx on person_fact (user_id, person_id);
create index if not exists person_pending_user_idx on person_pending (user_id);

alter table person enable row level security;
alter table interaction_person enable row level security;
alter table person_fact enable row level security;
alter table task_person enable row level security;
alter table person_pending enable row level security;
drop policy if exists "Users manage their own task people" on task_person;
create policy "Users manage their own task people" on task_person
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage their own pending people" on person_pending;
create policy "Users manage their own pending people" on person_pending
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 53. Free seats and the waitlist.
--     seat_claim: one row per account, recording HOW it got in, so every person is accounted for:
--         existing  - already had an account when this was run (never takes a seat)
--         invited   - on the ALLOWED_EMAILS list (never takes a seat)
--         test      - one of our own test accounts (never takes a seat)
--         new       - a new person who took one of the free seats (the only kind that is counted against the cap)
--     waitlist: emails of people who asked to join once the seats are gone - and of anyone who signed in after that.
--     Both are read and written only by the backend's service key (RLS on, no policies), like app_event.
create table if not exists seat_claim (
    user_id uuid primary key references auth.users(id) on delete cascade,
    email text,
    kind text not null check (kind in ('existing', 'invited', 'test', 'new')),
    claimed_at timestamptz not null default now()
);
create index if not exists seat_claim_kind_idx on seat_claim (kind, claimed_at);
alter table seat_claim enable row level security;

create table if not exists waitlist (
    id bigint generated always as identity primary key,
    email text not null,
    source text not null default 'landing',          -- landing | signed_in (an account that tried to use the app when it was full)
    created_at timestamptz not null default now(),
    admitted_at timestamptz                          -- set from the admin page (Launch > Waitlist > Let in): this person gets in even though the seats are full
);
alter table waitlist add column if not exists admitted_at timestamptz;
create unique index if not exists waitlist_email_idx on waitlist (lower(email));
alter table waitlist enable row level security;

-- Everyone who has an account right now keeps their place without taking a seat.
insert into seat_claim (user_id, email, kind)
    select id, lower(email), 'existing' from auth.users
    on conflict (user_id) do nothing;

-- Takes a seat for one person, or says there is none left. One person at a time (the lock), so two people signing up in the
-- same second can never both take the last seat. A person who already has a row keeps it.
create or replace function claim_seat(p_user uuid, p_email text, p_kind text, p_cap int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    cur text;
    used int;
begin
    perform pg_advisory_xact_lock(530053);
    select kind into cur from seat_claim where user_id = p_user;
    select count(*) into used from seat_claim where kind = 'new';
    if cur is not null then
        return jsonb_build_object('ok', true, 'kind', cur, 'used', used, 'new', false);
    end if;
    if p_kind = 'new' and used >= p_cap then
        return jsonb_build_object('ok', false, 'used', used);
    end if;
    insert into seat_claim (user_id, email, kind) values (p_user, lower(p_email), p_kind);
    if p_kind = 'new' then used := used + 1; end if;
    return jsonb_build_object('ok', true, 'kind', p_kind, 'used', used, 'new', true);
end;
$$;
revoke all on function claim_seat(uuid, text, text, int) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- 54. Facts about a person come in four kinds (fact_rules.py): fixed, current, set, temporary.
--     ONE table still holds all of them (person_fact). What is added:
--       kind        which of the four rules the row follows (so it survives a later change of the rules in code)
--       valid_from  since when it is true (what the note said - "since 2019" - else the note's own date)
--       task_id     for a birthday or anniversary: the yearly reminder that was made for it
--     valid_to already existed: when a fact stopped being true (a new job closes the old one) - or, for a temporary
--     fact, the day it ends. A row is CURRENT when valid_to is empty or still in the future.
--     "confirm" is a new kind of question the app can ask ("her birthday is saved as 12 March - update it?").
--     Safe to run more than once.

alter table person_fact add column if not exists kind text;
alter table person_fact add column if not exists valid_from date;
alter table person_fact add column if not exists task_id bigint references task(id) on delete set null;

update person_fact set kind = case attribute
        when 'birthday' then 'fixed' when 'anniversary' then 'fixed' when 'hometown' then 'fixed'
        when 'role' then 'current' when 'company' then 'current' when 'lives_in' then 'current' when 'diet' then 'current'
        when 'children' then 'current' when 'marital' then 'current'
        when 'away' then 'temporary'
        else 'set' end
    where kind is null;
update person_fact set valid_from = observed_on where valid_from is null and observed_on is not null;

alter table person_fact drop constraint if exists person_fact_kind_check;
alter table person_fact add constraint person_fact_kind_check check (kind in ('fixed', 'current', 'set', 'temporary'));

-- the question the app can ask now has a third form
alter table person_pending drop constraint if exists person_pending_kind_check;
alter table person_pending add constraint person_pending_kind_check check (kind in ('ask', 'offer', 'confirm'));

create index if not exists person_fact_current_idx on person_fact (user_id, person_id) where valid_to is null;

-- 55. Which migrations have run, and work still to do.
--     schema_migration: one row per scripts/migration_*.sql that has been run. From here on every migration ends by
--         adding its own row. The older ones are recorded below only where what they created is really there.
--     job: work waiting to be done in the background. A row is written before the work starts and removed when it is
--         done, so whatever is still here when the server starts again is simply done then. payload holds ids only,
--         never anyone's words (it is not encrypted).
--     Both are read and written only by the backend's service key (RLS on, no policies), like app_event.
create table if not exists schema_migration (
    number int not null,
    name text primary key,
    applied_at timestamptz not null default now()
);
alter table schema_migration enable row level security;

create table if not exists job (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null,
    payload jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);
create index if not exists job_kind_idx on job (kind, id);
create index if not exists job_user_idx on job (user_id);
alter table job enable row level security;

insert into schema_migration (number, name)
select m.number, m.name
from (values
    (33, 'migration_33_35',                'app_event',          null),
    (36, 'migration_36_push',              'push_subscription',  null),
    (37, 'migration_37_source_note',       'interaction',        'source_id'),
    (38, 'migration_38_task_options',      'task',               'priority'),
    (40, 'migration_40_lists',             'item_list',          null),
    (41, 'migration_41_reminder_time',     'task',               'remind_time'),
    (43, 'migration_43_list_space',        'item_list',          'initiative_id'),
    (45, 'migration_45_remind_before',     'task',               'remind_before'),
    (46, 'migration_46_reminder_prefs',    'push_subscription',  'morning_on'),
    (47, 'migration_47_feedback',          'feedback',           null),
    (48, 'migration_48_mcp_revoke',        'user_preference',    'mcp_revoked_at'),
    (49, 'migration_49_activity_days',     'user_activity_day',  null),
    (51, 'migration_51_inactivity_nudge',  'push_subscription',  'nudged_on'),
    (52, 'migration_52_people',            'person_pending',     null),
    (53, 'migration_53_seats',             'waitlist',           'admitted_at'),
    (54, 'migration_54_person_facts',      'person_fact',        'valid_from')
) as m(number, name, tbl, col)
where exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = m.tbl and (m.col is null or c.column_name = m.col)
)
on conflict (name) do nothing;

insert into schema_migration (number, name)
select 43, 'migration_43_admin_storage' where exists (select 1 from pg_proc where proname = 'admin_storage_by_user')
on conflict (name) do nothing;
insert into schema_migration (number, name)
select 44, 'migration_44_list_per_space' where to_regclass('public.item_list_user_space_name_idx') is not null
on conflict (name) do nothing;

insert into schema_migration (number, name) values (55, 'migration_55_jobs') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 56. Cards on a space's board.
--     widget: one card. It is a view, not a container: to-dos, notes and lists stay where they are. initiative_id null = Others.
--         title and settings are encrypted by the backend.
--     item_log: one row each time a habit was done or a reading was taken. value is encrypted.
--     surfaced: what the person put away on Home ("Later" until a day, or "Stop showing this").
create table if not exists widget (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    initiative_id bigint references initiative(id) on delete cascade,
    kind text not null,
    title text,
    settings text,
    size text not null default 'half' check (size in ('half', 'full')),
    position int not null default 0,
    created_at timestamptz not null default now()
);
create index if not exists widget_user_space_idx on widget (user_id, initiative_id, position);
alter table widget enable row level security;

create table if not exists item_log (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    widget_id bigint not null references widget(id) on delete cascade,
    value text not null,
    logged_on date not null,
    created_at timestamptz not null default now()
);
create index if not exists item_log_widget_idx on item_log (user_id, widget_id, logged_on);
alter table item_log enable row level security;

create table if not exists surfaced (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null,
    entity_id bigint not null,
    hidden_until date,
    unique (user_id, kind, entity_id)
);
alter table surfaced enable row level security;

insert into schema_migration (number, name) values (56, 'migration_56_boards') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 57. Documents, checklists and links.
--     document: section 26's table, made here too for a database that never had it. The file itself is in the PRIVATE storage
--         bucket "documents", encrypted by the backend before it is stored. Every text column is encrypted.
--         locked = "just keep it locked": the file, its name and its details are never sent to any AI.
--         doc_type (encrypted) is what it is: passport, pan, aadhaar... renew_task_id is the to-do made from its expiry date.
--     bundle: a checklist such as "Visa documents". items is an encrypted list of {type, label, owner}.
--     task.link: a link on a list item (encrypted): address, title, picture, where it is from, minutes, who suggested it.
create table if not exists document (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null,
    description text,
    category text not null default 'Other',
    tags text,
    owner text,
    person_id bigint references person(id) on delete set null,
    initiative_id bigint references initiative(id) on delete set null,
    file_name text not null,
    mime_type text not null,
    size_bytes bigint not null,
    storage_path text,
    thumb_path text,
    extracted_text text,
    issue_date date,
    expiry_date date,
    source text not null default 'upload',
    created_at timestamptz not null default now()
);
create index if not exists document_user_id_idx on document (user_id, created_at desc);
alter table document enable row level security;
alter table document add column if not exists hidden boolean not null default false;
alter table document add column if not exists locked boolean not null default false;
alter table document add column if not exists doc_type text;
alter table document add column if not exists renew_task_id bigint references task(id) on delete set null;

create table if not exists bundle (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null,
    items text not null,
    created_at timestamptz not null default now()
);
create index if not exists bundle_user_idx on bundle (user_id);
alter table bundle enable row level security;

alter table task add column if not exists link text;

insert into schema_migration (number, name) values (57, 'migration_57_documents') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 58. Plans and payments.
--     billing_subscription: one row per subscription made at Razorpay, following what Razorpay says about it. paid_until is the
--         end of what has been paid for: access never outlives it by more than a short grace, and never ends before it.
--         No card or UPI details are ever stored.
--     payment_event: every signed message from Razorpay, by its own id, so the same one twice has no second effect.
--     plan_grant: free access given by an admin to an email, with an optional last day.
--     add_usage: adds any amount to a counter in one step (the AI allowance counts in units).
create table if not exists billing_subscription (
    id text primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    plan text not null check (plan in ('pro', 'max')),
    period text not null check (period in ('month', 'year')),
    provider_plan_id text not null,
    status text not null default 'created',
    starts_at timestamptz,
    paid_until timestamptz,
    last_event_at bigint not null default 0,
    created_at timestamptz not null default now()
);
create index if not exists billing_subscription_user_idx on billing_subscription (user_id);
alter table billing_subscription enable row level security;

create table if not exists payment_event (
    id text primary key,
    kind text not null,
    subscription_id text,
    payment_id text,
    amount bigint,
    happened_at bigint,
    done boolean not null default false,
    created_at timestamptz not null default now()
);
create index if not exists payment_event_subscription_idx on payment_event (subscription_id);
alter table payment_event enable row level security;

create table if not exists plan_grant (
    id bigint generated always as identity primary key,
    email text not null unique,
    until date,
    note text,
    granted_by text,
    created_at timestamptz not null default now()
);
alter table plan_grant enable row level security;

create or replace function add_usage (p_user_id uuid, p_resource text, p_period date, p_amount integer)
returns integer
language sql
as $$
    insert into usage_counter (user_id, resource, period, count)
    values (p_user_id, p_resource, p_period, p_amount)
    on conflict (user_id, resource, period)
    do update set count = usage_counter.count + p_amount
    returning count;
$$;

insert into schema_migration (number, name) values (58, 'migration_58_billing') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 59. Meetings.
--     meeting: one recording and the page made from it. title, place, who and the page itself are encrypted by the app.
--         client_id is made on the phone, so a piece sent twice, or a meeting begun offline, is never saved twice.
--     meeting_piece: the words of each minute, encrypted. The sound itself is never stored.
create table if not exists meeting (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    client_id text not null,
    status text not null default 'recording' check (status in ('recording', 'working', 'ready', 'empty', 'failed')),
    started_at timestamptz not null,
    local_date date not null,
    seconds integer not null default 0,
    title text,
    place text,
    who text,
    card text,
    initiative_id bigint references initiative(id) on delete set null,
    interaction_id bigint references interaction(id) on delete set null,
    checked boolean not null default false,
    created_at timestamptz not null default now(),
    unique (user_id, client_id)
);
create index if not exists meeting_user_idx on meeting (user_id, started_at desc);
alter table meeting enable row level security;

create table if not exists meeting_piece (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    meeting_id bigint not null references meeting(id) on delete cascade,
    seq integer not null,
    seconds integer not null default 0,
    text text,
    unique (meeting_id, seq)
);
alter table meeting_piece enable row level security;

insert into schema_migration (number, name) values (59, 'migration_59_meetings') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 60. One row per app the person connected (connections.py): which spaces it may see, whether documents, whether it may change
--     anything, and whether it is paused. A disconnected one is kept (revoked_at), so an old sign-in can never bring it back.
--     connection_log: every time it read or changed something, in words (encrypted).
create table if not exists connection (
    id text primary key,                          -- made from the person and the app's registration
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,
    host text,
    all_spaces boolean not null default false,    -- true only for apps connected before this existed, or chosen by the person
    spaces bigint[] not null default '{}',
    others boolean not null default false,        -- things that are in no space
    can_write boolean not null default false,
    documents boolean not null default false,
    paused boolean not null default false,
    created_at timestamptz not null default now(),
    used_at timestamptz,
    revoked_at timestamptz
);
create index if not exists connection_user_idx on connection (user_id);
alter table connection enable row level security;

create table if not exists connection_log (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    connection_id text not null references connection(id) on delete cascade,
    tool text not null,
    said text not null,                           -- encrypted: "Read 3 notes about Priya, from Work"
    refused boolean not null default false,
    created_at timestamptz not null default now()
);
create index if not exists connection_log_user_idx on connection_log (user_id, id desc);
alter table connection_log enable row level security;

insert into schema_migration (number, name) values (60, 'migration_60_connections') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 61. google_grant: one row per Google feature a person switched on (google_link.py); the tokens are encrypted. Calendar events are never
--     stored. inbound_address: the private address a person forwards bills and tickets to (inbound_email.py); inbound_mail remembers which
--     emails were handled, so one sent twice is filed once.
create table if not exists google_grant (
    user_id uuid not null references auth.users(id) on delete cascade,
    feature text not null check (feature in ('calendar', 'drive')),
    access_token text not null,                   -- encrypted
    refresh_token text not null,                  -- encrypted
    expires_at timestamptz not null,
    email text,                                   -- encrypted: which Google account it is
    created_at timestamptz not null default now(),
    primary key (user_id, feature)
);
alter table google_grant enable row level security;

create table if not exists inbound_address (
    address text primary key,
    user_id uuid not null unique references auth.users(id) on delete cascade,
    created_at timestamptz not null default now()
);
alter table inbound_address enable row level security;

create table if not exists inbound_mail (
    id text primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    created_at timestamptz not null default now()
);
create index if not exists inbound_mail_user_idx on inbound_mail (user_id);
alter table inbound_mail enable row level security;

insert into schema_migration (number, name) values (61, 'migration_61_google_email') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 62. Everything in a shared space stays its owner's (user_id). space_member: who else may open it (sharing.py checks this on every
--     request); someone who left is kept with left_at, so what they added still says who it was. space_invite: one link lets in one
--     person, once; only a fingerprint of the link is stored. added_by: empty = the owner. assignee: whose reminder it is.
create table if not exists space_member (
    initiative_id bigint not null references initiative(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    owner_id uuid not null references auth.users(id) on delete cascade,
    role text not null check (role in ('edit', 'view')),
    name text not null,                           -- encrypted
    email text,                                   -- encrypted: shown to the owner only
    joined_at timestamptz not null default now(),
    left_at timestamptz,
    primary key (initiative_id, user_id)
);
create index if not exists space_member_user_idx on space_member (user_id);
create index if not exists space_member_owner_idx on space_member (owner_id);
alter table space_member enable row level security;

create table if not exists space_invite (
    id bigint generated always as identity primary key,
    initiative_id bigint not null references initiative(id) on delete cascade,
    owner_id uuid not null references auth.users(id) on delete cascade,
    role text not null check (role in ('edit', 'view')),
    token_hash text not null unique,
    expires_at timestamptz not null,
    used_by uuid references auth.users(id) on delete set null,
    used_at timestamptz,
    created_at timestamptz not null default now()
);
create index if not exists space_invite_space_idx on space_invite (initiative_id);
alter table space_invite enable row level security;

alter table interaction add column if not exists added_by uuid;
alter table task add column if not exists added_by uuid;
alter table task add column if not exists assignee uuid references auth.users(id) on delete set null;
create index if not exists task_assignee_idx on task (assignee) where assignee is not null;

insert into schema_migration (number, name) values (62, 'migration_62_sharing') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 63. privacy: 'smart' (AI may read it, as before) or 'private' (privacy.py: never sent to any AI, never shown to a connected app).
alter table initiative add column if not exists privacy text not null default 'smart' check (privacy in ('smart', 'private'));

insert into schema_migration (number, name) values (63, 'migration_63_private_spaces') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 64. user_key: a random key per person, itself locked with ENCRYPTION_KEY (crypto_utils.py). Losing a row loses that person's text.
create table if not exists user_key (
    user_id uuid primary key references auth.users(id) on delete cascade,
    key_id text not null unique,
    locked_key text not null,
    created_at timestamptz not null default now()
);
alter table user_key enable row level security;

insert into schema_migration (number, name) values (64, 'migration_64_person_keys') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 65. sync_op: every change made offline has an id of its own, claimed here before it is carried out, so one that is sent twice is
--     saved once (sync.py). done: it was carried out. result_id: the to-do or note it made. No text is kept here.
create table if not exists sync_op (
    user_id uuid not null references auth.users(id) on delete cascade,
    op_id text not null,
    done boolean not null default false,
    result_id bigint,
    created_at timestamptz not null default now(),
    primary key (user_id, op_id)
);
create index if not exists sync_op_created_idx on sync_op (created_at);
alter table sync_op enable row level security;

insert into schema_migration (number, name) values (65, 'migration_65_offline') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 66. task.remind_email: this to-do's reminder also goes out by email. emailed_key: the reminder last sent that way, so each goes once.
--     email_pref: the morning email (off until switched on), the person's time zone, and how many reminder emails went out today.
alter table task add column if not exists remind_email boolean not null default false;
alter table task add column if not exists emailed_key text;
create index if not exists task_remind_email_idx on task (user_id) where remind_email and status = 'open';

create table if not exists email_pref (
    user_id uuid primary key references auth.users(id) on delete cascade,
    morning_on boolean not null default false,
    morning_time text not null default '08:00',
    timezone text not null default 'UTC',
    morning_sent date,
    count_day date,
    count_sent integer not null default 0,
    updated_at timestamptz not null default now()
);
alter table email_pref enable row level security;

insert into schema_migration (number, name) values (66, 'migration_66_email_reminders') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 67. conversation: a chat, kept so it is there on every device. title and messages are encrypted. version: goes up by one with every
--     save, so two devices never overwrite each other unseen (conversations.py).
create table if not exists conversation (
    id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null default '',
    messages text,
    message_count integer not null default 0,
    space_id bigint references initiative(id) on delete set null,
    version integer not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists conversation_user_idx on conversation (user_id, updated_at desc);
alter table conversation enable row level security;

-- name_alias: the list of stand-ins AI sees instead of names, phone numbers and email addresses (names_hidden.py). value is encrypted.
create table if not exists name_alias (
    user_id uuid not null references auth.users(id) on delete cascade,
    alias text not null,
    kind text not null,
    value text not null,
    created_at timestamptz not null default now(),
    primary key (user_id, alias)
);
alter table name_alias enable row level security;
alter table user_preference add column if not exists hide_names boolean not null default true;

-- my_context: what the person wrote about themself for Claude and ChatGPT, and which parts they share. about is encrypted.
create table if not exists my_context (
    user_id uuid primary key references auth.users(id) on delete cascade,
    about text,
    parts jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);
alter table my_context enable row level security;

-- plan_interest: who asked for a paid plan before payments are switched on.
create table if not exists plan_interest (
    user_id uuid primary key references auth.users(id) on delete cascade,
    email text not null,
    plan text not null,
    created_at timestamptz not null default now()
);
alter table plan_interest enable row level security;

-- slack_grant: the person's own Slack sign-in, read only. The token is encrypted.
create table if not exists slack_grant (
    user_id uuid primary key references auth.users(id) on delete cascade,
    access_token text not null,
    team text,
    slack_user text,
    created_at timestamptz not null default now()
);
alter table slack_grant enable row level security;

alter table google_grant drop constraint if exists google_grant_feature_check;
alter table google_grant add constraint google_grant_feature_check check (feature in ('calendar', 'drive', 'gmail', 'drive_search'));
alter table plan_grant add column if not exists plan text not null default 'tester';   -- which plan an admin gave

insert into schema_migration (number, name) values (67, 'migration_67_next_version') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 68. task.sort_order: its place among the ones beside it, once somebody has moved them. Null = by date, as before.
alter table task add column if not exists sort_order integer;

insert into schema_migration (number, name) values (68, 'migration_68_todo_order') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 69. Direct access closed.
-- The app's server is the only one that reads and writes here (with the service key). The website's public key is for signing in only, but
-- anyone can use it to talk to the database directly, so nothing is left open to it: not one's own rows either, because a row that points
-- at somebody else's note would make the server fetch that note.
alter table if exists subscription enable row level security;
alter table if exists usage_counter enable row level security;
alter table if exists user_preference enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;      -- tables made later too
alter default privileges in schema public revoke all on sequences from anon, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

do $$
declare f record;
begin
    for f in select p.oid::regprocedure as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('add_usage', 'increment_usage_counter', 'match_interactions', 'match_search_chunks', 'claim_seat', 'admin_storage_by_user')
    loop
        execute format('revoke all on function %s from public, anon, authenticated', f.name);
        execute format('grant execute on function %s to service_role', f.name);
    end loop;
end $$;

insert into schema_migration (number, name) values (69, 'migration_69_lock_direct_access') on conflict (name) do nothing;

notify pgrst, 'reload schema';
