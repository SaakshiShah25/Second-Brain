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

notify pgrst, 'reload schema';
