-- scripts/migration_63_private_spaces.sql - spaces no AI may read (schema.sql section 63).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

-- 63. privacy: 'smart' (AI may read it, as before) or 'private' (privacy.py: never sent to any AI, never shown to a connected app).
alter table initiative add column if not exists privacy text not null default 'smart' check (privacy in ('smart', 'private'));

insert into schema_migration (number, name) values (63, 'migration_63_private_spaces') on conflict (name) do nothing;

notify pgrst, 'reload schema';
