-- scripts/migration_69_lock_direct_access.sql - nobody reaches the tables except the app's own server (schema.sql section 69).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once. Changes no data.

-- 69. Direct access closed.
-- The app's server is the only one that reads and writes here (with the service key). The website's public key is for signing in only, but
-- anyone can use it to talk to the database directly, so nothing is left open to it: not one's own rows either, because a row that points
-- at somebody else's note would make the server fetch that note.
alter table if exists subscription enable row level security;
alter table if exists usage_counter enable row level security;
alter table if exists user_preference enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;      -- tables made later too
alter default privileges in schema public revoke all on sequences from anon, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

do $$
declare f record;
begin
    for f in select p.oid::regprocedure as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('add_usage', 'increment_usage_counter', 'match_interactions', 'match_search_chunks', 'claim_seat', 'admin_storage_by_user')
    loop
        execute format('revoke all on function %s from public, anon, authenticated', f.name);
        execute format('grant execute on function %s to service_role', f.name);
    end loop;
end $$;

insert into schema_migration (number, name) values (69, 'migration_69_lock_direct_access') on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- To check: this must give no rows.
select table_name, grantee, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'authenticated');
