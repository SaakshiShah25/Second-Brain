-- scripts/migration_66_email_reminders.sql - reminders by email, and a morning email (schema.sql section 66).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.

-- 66. task.remind_email: this to-do's reminder also goes out by email. emailed_key: the reminder last sent that way, so each goes once.
--     email_pref: the morning email (off until switched on), the person's time zone, and how many reminder emails went out today.
alter table task add column if not exists remind_email boolean not null default false;
alter table task add column if not exists emailed_key text;
create index if not exists task_remind_email_idx on task (user_id) where remind_email and status = 'open';

create table if not exists email_pref (
    user_id uuid primary key references auth.users(id) on delete cascade,
    morning_on boolean not null default false,
    morning_time text not null default '08:00',
    timezone text not null default 'UTC',
    morning_sent date,
    count_day date,
    count_sent integer not null default 0,
    updated_at timestamptz not null default now()
);
alter table email_pref enable row level security;

insert into schema_migration (number, name) values (66, 'migration_66_email_reminders') on conflict (name) do nothing;

notify pgrst, 'reload schema';
