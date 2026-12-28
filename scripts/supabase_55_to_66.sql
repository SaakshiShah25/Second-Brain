-- scripts/supabase_55_to_66.sql - every database change of this version in one file: migrations 55 to 66, in order.
-- Paste all of it into Supabase > SQL Editor > New query > Run, once. Running it again changes nothing.
-- It only adds tables and columns; no note, to-do or account is changed or deleted. If any line fails, none of it is applied.

do $$
begin
    if to_regclass('public.person') is null or to_regclass('public.person_pending') is null then
        raise exception 'Run scripts/migration_52_people.sql and scripts/migration_54_person_facts.sql first, then this file again.';
    end if;
end $$;

-- ======== migration_55_jobs.sql ========
-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Adds a record of which migrations have run, and a list of background work that survives a server restart
-- (backend: db.py, search_index.py; scripts/migrations.py shows the record).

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

-- ======== migration_56_boards.sql ========
-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Spaces made of cards, a log of habits and readings, and what was put away on Home (backend: boards.py, now_cards.py).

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

-- ======== migration_57_documents.sql ========
-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Documents (documents.py), checklists of them, and links saved on list items (links.py).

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

-- ======== migration_58_billing.sql ========
-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Plans and payments (plans.py, billing.py, entitlements.py). Nothing here is switched on until PLANS_ON=1 is set on Render.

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

-- ======== migration_59_meetings.sql ========
-- Run this once in the Supabase SQL editor (safe to run more than once). Needs migration 58 first (it counts minutes with add_usage).
-- Recorded meetings (meetings.py).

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

-- ======== migration_60_connections.sql ========
-- scripts/migration_60_connections.sql - what Claude, ChatGPT and Google may see (schema.sql section 60).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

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

-- ======== migration_61_google_email.sql ========
-- scripts/migration_61_google_email.sql - Google Calendar, files picked from Drive, and the forward-by-email address (schema.sql section 61).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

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

-- ======== migration_62_sharing.sql ========
-- scripts/migration_62_sharing.sql - inviting people into one space (schema.sql section 62).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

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

-- ======== migration_63_private_spaces.sql ========
-- scripts/migration_63_private_spaces.sql - spaces no AI may read (schema.sql section 63).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

-- 63. privacy: 'smart' (AI may read it, as before) or 'private' (privacy.py: never sent to any AI, never shown to a connected app).
alter table initiative add column if not exists privacy text not null default 'smart' check (privacy in ('smart', 'private'));

insert into schema_migration (number, name) values (63, 'migration_63_private_spaces') on conflict (name) do nothing;

-- ======== migration_64_person_keys.sql ========
-- scripts/migration_64_person_keys.sql - one encryption key for each person (schema.sql section 64).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.
-- Nothing changes until PERSON_KEYS=1 is set on the server. Read "Encryption keys" in PRODUCTION_SETUP.md first: there is no way back.

-- 64. user_key: a random key per person, itself locked with ENCRYPTION_KEY (crypto_utils.py). Losing a row loses that person's text.
create table if not exists user_key (
    user_id uuid primary key references auth.users(id) on delete cascade,
    key_id text not null unique,
    locked_key text not null,
    created_at timestamptz not null default now()
);
alter table user_key enable row level security;

insert into schema_migration (number, name) values (64, 'migration_64_person_keys') on conflict (name) do nothing;

-- ======== migration_65_offline.sql ========
-- scripts/migration_65_offline.sql - using the app with no internet (schema.sql section 65).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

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

-- ======== migration_66_email_reminders.sql ========
-- scripts/migration_66_email_reminders.sql - reminders by email, and a morning email (schema.sql section 66).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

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

-- What has run: the list below should end with 66.
select number, name from schema_migration order by number;
