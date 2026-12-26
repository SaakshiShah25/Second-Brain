-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Adds the free-seat cap and the waitlist (backend: seats.py, api/routers/launch.py; admin page: Launch tab).

-- 53. Free seats and the waitlist.
--     seat_claim: one row per account, recording HOW it got in, so every person is accounted for:
--         existing  - already had an account when this was run (never takes a seat)
--         invited   - on the ALLOWED_EMAILS list (never takes a seat)
--         test      - one of our own test accounts (never takes a seat)
--         new       - a new person who took one of the free seats (the only kind that is counted against the cap)
--     waitlist: emails of people who asked to join once the seats are gone - and of anyone who signed in after that.
--     Both are read and written only by the backend's service key (RLS on, no policies), like app_event.
create table if not exists seat_claim (
    user_id uuid primary key references auth.users(id) on delete cascade,
    email text,
    kind text not null check (kind in ('existing', 'invited', 'test', 'new')),
    claimed_at timestamptz not null default now()
);
create index if not exists seat_claim_kind_idx on seat_claim (kind, claimed_at);
alter table seat_claim enable row level security;

create table if not exists waitlist (
    id bigint generated always as identity primary key,
    email text not null,
    source text not null default 'landing',          -- landing | signed_in (an account that tried to use the app when it was full)
    created_at timestamptz not null default now(),
    admitted_at timestamptz                          -- set from the admin page (Launch > Waitlist > Let in): this person gets in even though the seats are full
);
alter table waitlist add column if not exists admitted_at timestamptz;
create unique index if not exists waitlist_email_idx on waitlist (lower(email));
alter table waitlist enable row level security;

-- Everyone who has an account right now keeps their place without taking a seat.
insert into seat_claim (user_id, email, kind)
    select id, lower(email), 'existing' from auth.users
    on conflict (user_id) do nothing;

-- Takes a seat for one person, or says there is none left. One person at a time (the lock), so two people signing up in the
-- same second can never both take the last seat. A person who already has a row keeps it.
create or replace function claim_seat(p_user uuid, p_email text, p_kind text, p_cap int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    cur text;
    used int;
begin
    perform pg_advisory_xact_lock(530053);
    select kind into cur from seat_claim where user_id = p_user;
    select count(*) into used from seat_claim where kind = 'new';
    if cur is not null then
        return jsonb_build_object('ok', true, 'kind', cur, 'used', used, 'new', false);
    end if;
    if p_kind = 'new' and used >= p_cap then
        return jsonb_build_object('ok', false, 'used', used);
    end if;
    insert into seat_claim (user_id, email, kind) values (p_user, lower(p_email), p_kind);
    if p_kind = 'new' then used := used + 1; end if;
    return jsonb_build_object('ok', true, 'kind', p_kind, 'used', used, 'new', true);
end;
$$;
revoke all on function claim_seat(uuid, text, text, int) from public, anon, authenticated;

notify pgrst, 'reload schema';
