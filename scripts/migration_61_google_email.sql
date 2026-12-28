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

notify pgrst, 'reload schema';
