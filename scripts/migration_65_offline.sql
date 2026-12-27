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

notify pgrst, 'reload schema';
