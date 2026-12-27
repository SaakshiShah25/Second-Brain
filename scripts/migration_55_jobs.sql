-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Adds a record of which migrations have run, and a list of background work that survives a server restart
-- (backend: db.py, search_index.py; scripts/migrations.py shows the record).

-- 55. Which migrations have run, and work still to do.
--     schema_migration: one row per scripts/migration_*.sql that has been run. From here on every migration ends by
--         adding its own row. The older ones are recorded below only where what they created is really there.
--     job: work waiting to be done in the background. A row is written before the work starts and removed when it is
--         done, so whatever is still here when the server starts again is simply done then. payload holds ids only,
--         never anyone's words (it is not encrypted).
--     Both are read and written only by the backend's service key (RLS on, no policies), like app_event.
create table if not exists schema_migration (
    number int not null,
    name text primary key,
    applied_at timestamptz not null default now()
);
alter table schema_migration enable row level security;

create table if not exists job (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null,
    payload jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);
create index if not exists job_kind_idx on job (kind, id);
create index if not exists job_user_idx on job (user_id);
alter table job enable row level security;

insert into schema_migration (number, name)
select m.number, m.name
from (values
    (33, 'migration_33_35',                'app_event',          null),
    (36, 'migration_36_push',              'push_subscription',  null),
    (37, 'migration_37_source_note',       'interaction',        'source_id'),
    (38, 'migration_38_task_options',      'task',               'priority'),
    (40, 'migration_40_lists',             'item_list',          null),
    (41, 'migration_41_reminder_time',     'task',               'remind_time'),
    (43, 'migration_43_list_space',        'item_list',          'initiative_id'),
    (45, 'migration_45_remind_before',     'task',               'remind_before'),
    (46, 'migration_46_reminder_prefs',    'push_subscription',  'morning_on'),
    (47, 'migration_47_feedback',          'feedback',           null),
    (48, 'migration_48_mcp_revoke',        'user_preference',    'mcp_revoked_at'),
    (49, 'migration_49_activity_days',     'user_activity_day',  null),
    (51, 'migration_51_inactivity_nudge',  'push_subscription',  'nudged_on'),
    (52, 'migration_52_people',            'person_pending',     null),
    (53, 'migration_53_seats',             'waitlist',           'admitted_at'),
    (54, 'migration_54_person_facts',      'person_fact',        'valid_from')
) as m(number, name, tbl, col)
where exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = m.tbl and (m.col is null or c.column_name = m.col)
)
on conflict (name) do nothing;

insert into schema_migration (number, name)
select 43, 'migration_43_admin_storage' where exists (select 1 from pg_proc where proname = 'admin_storage_by_user')
on conflict (name) do nothing;
insert into schema_migration (number, name)
select 44, 'migration_44_list_per_space' where to_regclass('public.item_list_user_space_name_idx') is not null
on conflict (name) do nothing;

insert into schema_migration (number, name) values (55, 'migration_55_jobs') on conflict (name) do nothing;

notify pgrst, 'reload schema';
