-- 52. People: who a note or to-do involves (people.py, api/routers/people.py). Reuses the person / interaction_person /
--     person_fact tables from earlier versions, so people saved back then come back. Safe to run more than once.

create table if not exists person (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,                       -- plain on purpose: matching needs it (see section 22)
    aliases jsonb default '[]'::jsonb,
    role text default '',
    company text default '',
    first_met_date date,
    created_at timestamptz default now()
);
alter table person add column if not exists relation text default '';   -- how they relate to the user ("Sister")

create table if not exists interaction_person (
    id bigint generated always as identity primary key,
    user_id uuid references auth.users(id) on delete cascade,
    interaction_id bigint not null references interaction(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    relation text default '',
    created_at timestamptz default now()
);

create table if not exists person_fact (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    attribute text not null,
    subject text not null default 'self',
    subject_name text,                        -- encrypted
    value text not null,                      -- encrypted
    value_norm text,
    confidence text not null default 'stated',
    is_sensitive boolean not null default false,
    source_type text,
    source_id bigint,
    observed_on date,
    valid_to date,
    superseded_by bigint references person_fact(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists task_person (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    task_id bigint not null references task(id) on delete cascade,
    person_id bigint not null references person(id) on delete cascade,
    created_at timestamptz not null default now(),
    unique (task_id, person_id)
);

-- A question waiting for the user: "which Priya?" (kind 'ask') or "add Ravi to People?" (kind 'offer').
create table if not exists person_pending (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null check (kind in ('ask', 'offer')),
    name text not null,                       -- encrypted
    payload text not null,                    -- encrypted JSON: which notes / to-dos / facts are waiting
    created_at timestamptz not null default now()
);

-- Deleting a person must NEVER delete notes or to-dos. The first schema linked a note to its person with
-- "on delete cascade"; change that to "set null".
alter table interaction add column if not exists person_id bigint references person(id) on delete set null;
alter table task add column if not exists person_id bigint references person(id) on delete set null;
do $$
declare c record;
begin
    for c in
        select conname, conrelid::regclass::text as tbl
        from pg_constraint
        where contype = 'f' and confrelid = 'public.person'::regclass and confdeltype <> 'n'
          and conrelid in ('public.interaction'::regclass, 'public.task'::regclass)
    loop
        execute format('alter table %s drop constraint %I', c.tbl, c.conname);
        execute format('alter table %s add constraint %I foreign key (person_id) references person(id) on delete set null',
                       c.tbl, c.conname);
    end loop;
end $$;

create index if not exists person_user_id_idx on person (user_id);
create index if not exists interaction_person_user_id_idx on interaction_person (user_id);
create index if not exists task_person_user_idx on task_person (user_id, person_id);
create index if not exists person_fact_person_idx on person_fact (user_id, person_id);
create index if not exists person_pending_user_idx on person_pending (user_id);

alter table person enable row level security;
alter table interaction_person enable row level security;
alter table person_fact enable row level security;
alter table task_person enable row level security;
alter table person_pending enable row level security;
drop policy if exists "Users manage their own task people" on task_person;
create policy "Users manage their own task people" on task_person
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage their own pending people" on person_pending;
create policy "Users manage their own pending people" on person_pending
    for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

notify pgrst, 'reload schema';
