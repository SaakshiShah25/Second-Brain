-- 54. Facts about a person come in four kinds (fact_rules.py): fixed, current, set, temporary.
--     ONE table still holds all of them (person_fact). What is added:
--       kind        which of the four rules the row follows (so it survives a later change of the rules in code)
--       valid_from  since when it is true (what the note said - "since 2019" - else the note's own date)
--       task_id     for a birthday or anniversary: the yearly reminder that was made for it
--     valid_to already existed: when a fact stopped being true (a new job closes the old one) - or, for a temporary
--     fact, the day it ends. A row is CURRENT when valid_to is empty or still in the future.
--     "confirm" is a new kind of question the app can ask ("her birthday is saved as 12 March - update it?").
--     Safe to run more than once.

alter table person_fact add column if not exists kind text;
alter table person_fact add column if not exists valid_from date;
alter table person_fact add column if not exists task_id bigint references task(id) on delete set null;

update person_fact set kind = case attribute
        when 'birthday' then 'fixed' when 'anniversary' then 'fixed' when 'hometown' then 'fixed'
        when 'role' then 'current' when 'company' then 'current' when 'lives_in' then 'current' when 'diet' then 'current'
        when 'children' then 'current' when 'marital' then 'current'
        when 'away' then 'temporary'
        else 'set' end
    where kind is null;
update person_fact set valid_from = observed_on where valid_from is null and observed_on is not null;

alter table person_fact drop constraint if exists person_fact_kind_check;
alter table person_fact add constraint person_fact_kind_check check (kind in ('fixed', 'current', 'set', 'temporary'));

-- the question the app can ask now has a third form
alter table person_pending drop constraint if exists person_pending_kind_check;
alter table person_pending add constraint person_pending_kind_check check (kind in ('ask', 'offer', 'confirm'));

create index if not exists person_fact_current_idx on person_fact (user_id, person_id) where valid_to is null;
