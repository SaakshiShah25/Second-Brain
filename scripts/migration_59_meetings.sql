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

notify pgrst, 'reload schema';
