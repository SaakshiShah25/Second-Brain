-- scripts/migration_51_inactivity_nudge.sql - the "come back" notification (schema.sql section 51).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once. Needs section 36 (push) and 49 (activity days).

-- 51. The come-back nudge (push_notify.send_inactivity_nudges): a person who has not used the app for 3 days gets one friendly
--     notification around midday, then at most one a week, and none once they have been away a month. nudged_on is the local
--     day the last one went out; it is kept on each of the person's devices so it is never sent twice. Until this column
--     exists the backend sends no nudges at all.
alter table push_subscription add column if not exists nudged_on date;
notify pgrst, 'reload schema';
