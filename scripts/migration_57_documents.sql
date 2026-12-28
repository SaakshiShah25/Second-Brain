-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Documents (documents.py), checklists of them, and links saved on list items (links.py).

-- 57. Documents, checklists and links.
--     document: section 26's table, made here too for a database that never had it. The file itself is in the PRIVATE storage
--         bucket "documents", encrypted by the backend before it is stored. Every text column is encrypted.
--         locked = "just keep it locked": the file, its name and its details are never sent to any AI.
--         doc_type (encrypted) is what it is: passport, pan, aadhaar... renew_task_id is the to-do made from its expiry date.
--     bundle: a checklist such as "Visa documents". items is an encrypted list of {type, label, owner}.
--     task.link: a link on a list item (encrypted): address, title, picture, where it is from, minutes, who suggested it.
create table if not exists document (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null,
    description text,
    category text not null default 'Other',
    tags text,
    owner text,
    person_id bigint references person(id) on delete set null,
    initiative_id bigint references initiative(id) on delete set null,
    file_name text not null,
    mime_type text not null,
    size_bytes bigint not null,
    storage_path text,
    thumb_path text,
    extracted_text text,
    issue_date date,
    expiry_date date,
    source text not null default 'upload',
    created_at timestamptz not null default now()
);
create index if not exists document_user_id_idx on document (user_id, created_at desc);
alter table document enable row level security;
alter table document add column if not exists hidden boolean not null default false;
alter table document add column if not exists locked boolean not null default false;
alter table document add column if not exists doc_type text;
alter table document add column if not exists renew_task_id bigint references task(id) on delete set null;

create table if not exists bundle (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null,
    items text not null,
    created_at timestamptz not null default now()
);
create index if not exists bundle_user_idx on bundle (user_id);
alter table bundle enable row level security;

alter table task add column if not exists link text;

insert into schema_migration (number, name) values (57, 'migration_57_documents') on conflict (name) do nothing;

notify pgrst, 'reload schema';
