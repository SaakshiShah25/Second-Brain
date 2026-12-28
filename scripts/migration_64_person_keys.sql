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

notify pgrst, 'reload schema';
