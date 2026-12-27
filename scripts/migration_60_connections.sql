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

notify pgrst, 'reload schema';
