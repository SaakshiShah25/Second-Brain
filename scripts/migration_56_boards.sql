-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Spaces made of cards, a log of habits and readings, and what was put away on Home (backend: boards.py, now_cards.py).

-- 56. Cards on a space's board.
--     widget: one card. It is a view, not a container: to-dos, notes and lists stay where they are. initiative_id null = Others.
--         title and settings are encrypted by the backend.
--     item_log: one row each time a habit was done or a reading was taken. value is encrypted.
--     surfaced: what the person put away on Home ("Later" until a day, or "Stop showing this").
create table if not exists widget (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    initiative_id bigint references initiative(id) on delete cascade,
    kind text not null,
    title text,
    settings text,
    size text not null default 'half' check (size in ('half', 'full')),
    position int not null default 0,
    created_at timestamptz not null default now()
);
create index if not exists widget_user_space_idx on widget (user_id, initiative_id, position);
alter table widget enable row level security;

create table if not exists item_log (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    widget_id bigint not null references widget(id) on delete cascade,
    value text not null,
    logged_on date not null,
    created_at timestamptz not null default now()
);
create index if not exists item_log_widget_idx on item_log (user_id, widget_id, logged_on);
alter table item_log enable row level security;

create table if not exists surfaced (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null,
    entity_id bigint not null,
    hidden_until date,
    unique (user_id, kind, entity_id)
);
alter table surfaced enable row level security;

insert into schema_migration (number, name) values (56, 'migration_56_boards') on conflict (name) do nothing;

notify pgrst, 'reload schema';
