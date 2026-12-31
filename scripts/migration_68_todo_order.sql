-- scripts/migration_68_todo_order.sql - the order you drag to-dos and list entries into (schema.sql section 68).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

-- 68. task.sort_order: its place among the ones beside it, once somebody has moved them. Null = by date, as before.
alter table task add column if not exists sort_order integer;

insert into schema_migration (number, name) values (68, 'migration_68_todo_order') on conflict (name) do nothing;

notify pgrst, 'reload schema';
