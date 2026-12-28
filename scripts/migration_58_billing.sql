-- Run this once in the Supabase SQL editor (safe to run more than once).
-- Plans and payments (plans.py, billing.py, entitlements.py). Nothing here is switched on until PLANS_ON=1 is set on Render.

-- 58. Plans and payments.
--     billing_subscription: one row per subscription made at Razorpay, following what Razorpay says about it. paid_until is the
--         end of what has been paid for: access never outlives it by more than a short grace, and never ends before it.
--         No card or UPI details are ever stored.
--     payment_event: every signed message from Razorpay, by its own id, so the same one twice has no second effect.
--     plan_grant: free access given by an admin to an email, with an optional last day.
--     add_usage: adds any amount to a counter in one step (the AI allowance counts in units).
create table if not exists billing_subscription (
    id text primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    plan text not null check (plan in ('pro', 'max')),
    period text not null check (period in ('month', 'year')),
    provider_plan_id text not null,
    status text not null default 'created',
    starts_at timestamptz,
    paid_until timestamptz,
    last_event_at bigint not null default 0,
    created_at timestamptz not null default now()
);
create index if not exists billing_subscription_user_idx on billing_subscription (user_id);
alter table billing_subscription enable row level security;

create table if not exists payment_event (
    id text primary key,
    kind text not null,
    subscription_id text,
    payment_id text,
    amount bigint,
    happened_at bigint,
    done boolean not null default false,
    created_at timestamptz not null default now()
);
create index if not exists payment_event_subscription_idx on payment_event (subscription_id);
alter table payment_event enable row level security;

create table if not exists plan_grant (
    id bigint generated always as identity primary key,
    email text not null unique,
    until date,
    note text,
    granted_by text,
    created_at timestamptz not null default now()
);
alter table plan_grant enable row level security;

create or replace function add_usage (p_user_id uuid, p_resource text, p_period date, p_amount integer)
returns integer
language sql
as $$
    insert into usage_counter (user_id, resource, period, count)
    values (p_user_id, p_resource, p_period, p_amount)
    on conflict (user_id, resource, period)
    do update set count = usage_counter.count + p_amount
    returning count;
$$;

insert into schema_migration (number, name) values (58, 'migration_58_billing') on conflict (name) do nothing;

notify pgrst, 'reload schema';
