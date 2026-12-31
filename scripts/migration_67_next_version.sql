-- scripts/migration_67_next_version.sql - saved chats, name hiding, your own context, plan interest, Slack (schema.sql section 67).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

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
