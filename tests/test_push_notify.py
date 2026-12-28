"""Task reminders: when a device is due, what the message says, and the send loop.
Run: python tests/test_push_notify.py"""

import os
import sys
import types
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import push_notify as pn  # noqa: E402


def utc(h, m=0, day=28):
    return datetime(2026, 10, day, h, m, tzinfo=timezone.utc)


def test_a_device_is_due_at_nine_and_five_in_its_own_time_zone():
    # 03:30 UTC is 09:00 in Kolkata (UTC+5:30)
    assert pn.due_slot("Asia/Kolkata", utc(3, 30)) == ("9am", "2026-10-28")
    assert pn.due_slot("Asia/Kolkata", utc(3, 29)) is None            # a minute early
    assert pn.due_slot("Asia/Kolkata", utc(4, 45)) == ("9am", "2026-10-28")   # still inside the window
    assert pn.due_slot("Asia/Kolkata", utc(5, 0)) is None             # window closed (10:30 local)
    assert pn.due_slot("Asia/Kolkata", utc(11, 30)) == ("5pm", "2026-10-28")
    # New York is UTC-4 on 28 Oct 2026: 5 PM there is 21:00 UTC, and the local DATE is still the 28th
    assert pn.due_slot("America/New_York", utc(21, 10)) == ("5pm", "2026-10-28")
    # the local date can differ from the UTC date: 9 AM in Auckland (UTC+13) on the 29th is 20:00 UTC on the 28th
    assert pn.due_slot("Pacific/Auckland", utc(20, 10)) == ("9am", "2026-10-29")
    # a zone that does not exist falls back to UTC instead of never sending
    assert pn.due_slot("Not/AZone", utc(9, 5)) == ("9am", "2026-10-28")


def test_timezone_names_are_validated():
    assert pn.valid_timezone("Asia/Kolkata") and pn.valid_timezone("UTC")
    assert not pn.valid_timezone("nonsense") and not pn.valid_timezone("")


def _tasks():
    def t(id, desc, due, ini):
        return {"id": id, "description": desc, "due_date": due, "due_time": None, "status": "open",
                "interaction": {"initiative": {"id": ini, "name": "x"} if ini else None}}
    return [t(1, "Send Priya the deck", "2026-10-30", 1), t(2, "Email the proposal", "2026-10-28", 1),
            t(3, "Book dentist", None, 2), t(4, "Order a notebook", None, None), t(5, "Pay rent", "2026-10-29", 2),
            t(6, "Fourth work task", "2026-11-05", 1), t(7, "Fifth work task", "2026-11-06", 1)]


def _db(tasks=None, subs=None, log=None):
    tasks = _tasks() if tasks is None else tasks
    log = log if log is not None else {"sent": [], "deleted": []}
    return types.SimpleNamespace(
        get_all_tasks_with_context=lambda uid, status=None: tasks,
        get_initiatives=lambda uid: [{"id": 1, "name": "Work"}, {"id": 2, "name": "Personal"}],
        get_push_subscriptions=lambda uid=None: [s for s in (subs or []) if not uid or s["user_id"] == uid],
        mark_push_sent=lambda sid, slot, d: log["sent"].append((sid, slot, d)),
        delete_push_subscription=lambda endpoint, user_id=None: log["deleted"].append(endpoint),
    ), log


def test_tasks_are_grouped_under_categories_nearest_deadline_first():
    pn.db, _ = _db()
    groups = pn.group_open_tasks("u")
    assert [g[0] for g in groups] == ["Work", "Personal", "Others"]
    assert groups[0][1][:2] == ["Email the proposal", "Send Priya the deck"]     # due 28th, then 30th
    assert groups[1][1] == ["Pay rent", "Book dentist"]                          # dated before undated


def test_the_message_lists_each_category_with_a_few_tasks_and_a_count():
    pn.db, _ = _db()
    msg = pn.build_message(pn.group_open_tasks("u"), "9am")
    assert msg["title"] == "Good morning · 7 open tasks" and msg["url"] == "/today"
    lines = msg["body"].split("\n")
    # a coloured square and a count per category, then one bullet per task
    assert lines[0] == "🟦 Work · 4"
    assert lines[1:5] == ["   • Email the proposal", "   • Send Priya the deck", "   • Fourth work task", "   + 1 more"]
    assert "🟧 Personal · 2" in lines and "   • Pay rent" in lines and "   • Book dentist" in lines
    assert "🟩 Others · 1" in lines and "   • Order a notebook" in lines
    assert len({line.split()[0] for line in lines if line[0] != " "}) == 3      # a different mark for each category
    assert pn.build_message(pn.group_open_tasks("u"), "5pm")["title"].startswith("Evening check-in")
    assert pn.build_message([], "9am") is None


def test_a_long_task_name_is_shortened():
    assert len(pn._short("word " * 40)) <= pn.TASK_NAME_CHARS and pn._short("  short   task ") == "short task"


def _sub(id, endpoint, tz="Asia/Kolkata", user="u1", **last):
    return {"id": id, "user_id": user, "endpoint": endpoint, "p256dh": "k", "auth": "a", "timezone": tz, **last}


def test_send_due_sends_once_per_slot_and_remembers_it():
    subs = [_sub(1, "https://push/a"), _sub(2, "https://push/b", last_9am="2026-10-28"),
            _sub(3, "https://push/c", tz="America/New_York")]
    pn.db, log = _db(subs=subs)
    delivered = []
    out = pn.send_due(utc(3, 40), sender=lambda sub, msg: delivered.append((sub["id"], msg["tag"])))
    # 1: due now. 2: already got today's 9 AM. 3: it is 23:40 the evening before in New York - not due.
    assert delivered == [(1, "tasks-9am")] and log["sent"] == [(1, "9am", "2026-10-28")]
    assert out["sent"] == 1 and out["checked"] == 3 and out["due"] == 1


def test_two_devices_of_one_user_share_one_message_and_both_get_it():
    subs = [_sub(1, "https://push/a"), _sub(2, "https://push/b")]
    pn.db, log = _db(subs=subs)
    delivered = []
    out = pn.send_due(utc(11, 40), sender=lambda sub, msg: delivered.append(sub["id"]))
    assert delivered == [1, 2] and out["sent"] == 2 and {s[1] for s in log["sent"]} == {"5pm"}


def test_nothing_is_sent_when_there_are_no_open_tasks_and_it_is_not_marked_sent():
    pn.db, log = _db(tasks=[], subs=[_sub(1, "https://push/a")])
    delivered = []
    out = pn.send_due(utc(3, 40), sender=lambda sub, msg: delivered.append(1))
    assert delivered == [] and log["sent"] == [] and out["skipped_no_tasks"] == 1


def test_a_device_that_is_gone_is_removed_and_a_failure_is_not_marked_sent():
    subs = [_sub(1, "https://push/gone"), _sub(2, "https://push/flaky")]
    pn.db, log = _db(subs=subs)

    def sender(sub, msg):
        if sub["id"] == 1:
            raise pn.SubscriptionGone()
        raise RuntimeError("push service down")

    out = pn.send_due(utc(3, 40), sender=sender)
    assert log["deleted"] == ["https://push/gone"] and log["sent"] == []
    assert out["removed"] == 1 and out["failed"] == 1 and out["sent"] == 0


def test_send_to_user_reports_how_many_devices_got_the_test():
    subs = [_sub(1, "https://push/a"), _sub(2, "https://push/b", user="someone-else")]
    pn.db, _ = _db(subs=subs)
    got = []
    assert pn.send_to_user("u1", sender=lambda sub, msg: got.append(sub["id"])) == 1 and got == [1]


def test_the_cron_endpoint_needs_the_shared_secret():
    import api.routers.push as push
    os.environ["CRON_SECRET"] = "s3cret"
    os.environ["VAPID_PUBLIC_KEY"] = "pub"
    os.environ["VAPID_PRIVATE_KEY"] = "priv"
    push.push_notify = types.SimpleNamespace(configured=lambda: True, send_due=lambda: {"sent": 0},
                                             send_task_reminders=lambda: {"reminded_tasks": 0},
                                             send_inactivity_nudges=lambda: {"nudged_users": 0})
    for bad in (None, "", "wrong"):
        try:
            push.send_due(bad)
            assert False, bad
        except Exception as e:
            assert getattr(e, "status_code", None) == 403
    assert push.send_due("s3cret") == {"sent": 0, "reminded_tasks": 0, "nudged_users": 0}
    # a failing nudge never takes the summaries and reminders down with it
    push.push_notify.send_inactivity_nudges = lambda: (_ for _ in ()).throw(RuntimeError("table missing"))
    assert push.send_due("s3cret") == {"sent": 0, "reminded_tasks": 0}


# ---- the come-back nudge: someone who has not used the app for 3 days ----

def test_the_nudge_window_is_midday_in_the_devices_own_time_zone():
    # 06:30 UTC is 12:00 in Kolkata (UTC+5:30)
    assert pn.nudge_window("Asia/Kolkata", utc(6, 30)) == "2026-10-28"
    assert pn.nudge_window("Asia/Kolkata", utc(6, 29)) is None            # a minute early
    assert pn.nudge_window("Asia/Kolkata", utc(7, 50)) == "2026-10-28"    # still inside the 90 minutes
    assert pn.nudge_window("Asia/Kolkata", utc(8, 0)) is None             # 13:30 local: closed
    # never at the same time as the 9 AM or 5 PM summary
    assert pn.due_slot("Asia/Kolkata", utc(6, 30)) is None


def test_who_gets_a_nudge_and_how_often():
    day = "2026-10-28"
    assert not pn.should_nudge(2, None, day)                   # used it two days ago: not away yet
    assert pn.should_nudge(3, None, day)                       # three days: the first one
    assert pn.should_nudge(90, None, day)                      # ...even for someone long gone
    assert not pn.should_nudge(5, "2026-10-26", day)           # nudged two days ago
    assert not pn.should_nudge(10, "2026-10-26", day)          # nudged two days ago, even if away for ages
    assert not pn.should_nudge(10, "2026-10-25", day)          # nudged three days ago: only two quiet days since
    assert pn.should_nudge(10, "2026-10-24", day)              # nudged on the 24th, quiet the 25th-27th: again on the 28th
    assert pn.should_nudge(30, "2026-10-01", day)              # still within the month
    assert not pn.should_nudge(31, "2026-10-01", day)          # away over a month and already nudged: enough
    assert pn.should_nudge(3, "2026-08-01", day)               # came back, left again, long after the last nudge


def test_a_device_with_both_summaries_off_gets_no_nudge():
    assert pn.wants_nudge({}) and pn.wants_nudge({"morning_on": False}) and pn.wants_nudge({"evening_on": False})
    assert not pn.wants_nudge({"morning_on": False, "evening_on": False})


def _tasks_for_nudge():
    def t(id, desc, due, list_id=None):
        return {"id": id, "description": desc, "due_date": due, "status": "open", "list_id": list_id}
    return [t(1, "Pay rent", "2026-10-20"), t(2, "Send Priya the deck", "2026-10-25"), t(3, "Book dentist", None),
            t(4, "Dune", None, list_id=9), t(5, "Mom's birthday", "2026-10-30", list_id=9), t(6, "Today thing", "2026-10-28")]


def test_the_nudge_counts_open_and_overdue_like_the_daily_summary_does():
    pn.db, _ = _db(tasks=_tasks_for_nudge())
    # open: the four plain to-dos (a list entry only counts once its date has come); overdue: due before today
    assert pn.nudge_counts("u", "2026-10-28") == {"open": 4, "overdue": 2, "oldest": "Pay rent"}
    pn.db, _ = _db(tasks=[])
    assert pn.nudge_counts("u", "2026-10-28") == {"open": 0, "overdue": 0, "oldest": None}


def test_the_nudge_wording_says_what_is_waiting():
    seen = set()
    for seed in ("a", "b", "c", "d", "e", "f"):
        m = pn.build_nudge_message({"open": 5, "overdue": 2, "oldest": "Pay rent"}, seed)
        assert m["url"] == "/today" and m["tag"] == "come-back-nudge" and "task_ids" not in m
        assert "“Pay rent”" in m["body"]                                # the longest-waiting one is named
        seen.add(m["title"])
    assert len(seen) == 2                                              # the wording varies, so it doesn't read the same each time
    one = pn.build_nudge_message({"open": 1, "overdue": 1, "oldest": "Pay rent"}, "x")["body"]
    assert "“Pay rent”" in one
    plain = [pn.build_nudge_message({"open": 1, "overdue": 0, "oldest": None}, s)["body"] for s in "abcdef"]
    assert all("1 to-do" in b for b in plain)
    empty = pn.build_nudge_message({"open": 0, "overdue": 0, "oldest": None}, "x")
    assert "to-do" not in empty["body"].lower() and empty["title"]
    assert pn.build_nudge_message({"open": 5, "overdue": 2, "oldest": "Pay rent"}, "same") == \
        pn.build_nudge_message({"open": 5, "overdue": 2, "oldest": "Pay rent"}, "same")


def test_the_nudge_is_personal_it_greets_by_name_and_asks_how_they_are_not_just_a_task_count():
    counts = {"open": 5, "overdue": 2, "oldest": "Pay rent"}
    seeds = "abcdefgh"
    msgs = [pn.build_nudge_message(counts, x, "Priya", 3) for x in seeds]
    assert all(m["title"].startswith("Hey Priya") for m in msgs)
    assert all(m["body"][0].isalpha() and not m["body"].lower().startswith(("2 ", "5 ")) for m in msgs)   # never opens like a report
    assert any("a few days" in m["body"] for m in msgs)                                                    # says how long it has been
    assert all("Hey Priya" not in pn.build_nudge_message(counts, x, "", 3)["title"] for x in seeds)
    assert all(pn.build_nudge_message(counts, x, "", 3)["title"].startswith("Hey,") for x in seeds)        # no name saved: just "Hey"
    long_away = [pn.build_nudge_message(counts, x, "Priya", 9) for x in seeds]
    assert any("a while" in m["body"] for m in long_away) and not any("a few days" in m["body"] for m in long_away)


def _nudge_world(last_active, subs=None, tasks=None):
    """A database with one person (u1) who last used the app on `last_active` (UTC day), and what was sent / remembered."""
    subs = subs if subs is not None else [{**_sub(1, "https://push/a", tz="Asia/Kolkata"), "nudged_on": None}]
    log = {"marked": [], "deleted": []}
    pn._nudge_checked.clear()
    pn.db = types.SimpleNamespace(
        get_push_subscriptions=lambda uid=None: subs,
        get_last_activity_day=lambda uid: last_active,
        get_first_name=lambda uid: "Priya",
        get_all_tasks_with_context=lambda uid, status=None: _tasks_for_nudge() if tasks is None else tasks,
        mark_nudged=lambda uid, d: log["marked"].append((uid, d)),
        delete_push_subscription=lambda endpoint, user_id=None: log["deleted"].append(endpoint),
    )
    sent = []
    return log, sent, (lambda sub, msg: sent.append((sub["endpoint"], msg)))


def test_someone_away_for_three_days_gets_one_nudge_at_midday_and_it_is_remembered():
    log, sent, sender = _nudge_world("2026-10-25")                     # last used 25 Oct; it is the 28th
    assert pn.send_inactivity_nudges(utc(6, 0), sender) == {"nudged_users": 0} and sent == []      # 11:30 in Kolkata: too early
    assert pn.send_inactivity_nudges(utc(6, 30), sender) == {"nudged_users": 1}
    assert len(sent) == 1 and sent[0][0] == "https://push/a" and "overdue" in sent[0][1]["body"]
    assert log["marked"] == [("u1", "2026-10-28")]
    # the next minutes of the same window say nothing more
    assert pn.send_inactivity_nudges(utc(6, 31), sender) == {"nudged_users": 0} and len(sent) == 1


def test_someone_who_used_the_app_recently_is_left_alone():
    log, sent, sender = _nudge_world("2026-10-26")                     # two days ago
    assert pn.send_inactivity_nudges(utc(6, 30), sender) == {"nudged_users": 0} and sent == [] and log["marked"] == []


def test_a_nudge_comes_again_after_three_more_quiet_days_and_every_device_gets_it_once():
    subs = [{**_sub(1, "https://push/a", tz="Asia/Kolkata"), "nudged_on": None},
            {**_sub(2, "https://push/b", tz="Asia/Kolkata"), "nudged_on": None}]
    log, sent, sender = _nudge_world("2026-10-20", subs)
    pn.send_inactivity_nudges(utc(6, 30), sender)
    assert [e for e, _ in sent] == ["https://push/a", "https://push/b"] and log["marked"] == [("u1", "2026-10-28")]
    # three days later (the database now holds the day it was sent) the person is still away: not yet
    for s in subs:
        s["nudged_on"] = "2026-10-28"
    sent.clear(); pn._nudge_checked.clear()
    assert pn.send_inactivity_nudges(utc(6, 30, day=31), sender)["nudged_users"] == 0 and sent == []
    # the 1st (three quiet days after the 28th, nudged again on the 4th day): one more
    assert pn.send_inactivity_nudges(utc(6, 30, day=28).replace(month=11, day=1), sender)["nudged_users"] == 1


def test_no_nudge_without_the_database_column_or_without_any_recorded_activity():
    # the column from migration 51 isn't there: nothing is sent (it would repeat every minute)
    log, sent, sender = _nudge_world("2026-10-01", subs=[_sub(1, "https://push/a", tz="Asia/Kolkata")])
    assert pn.send_inactivity_nudges(utc(6, 30), sender) == {"nudged_users": 0} and sent == []
    # nothing recorded about the person at all: they might be using the app right now, so say nothing
    log, sent, sender = _nudge_world(None)
    assert pn.send_inactivity_nudges(utc(6, 30), sender) == {"nudged_users": 0} and sent == []


def test_the_nudge_skips_devices_with_summaries_off_and_cleans_up_dead_ones():
    subs = [{**_sub(1, "https://push/quiet", tz="Asia/Kolkata"), "nudged_on": None, "morning_on": False, "evening_on": False},
            {**_sub(2, "https://push/gone", tz="Asia/Kolkata"), "nudged_on": None},
            {**_sub(3, "https://push/ok", tz="Asia/Kolkata"), "nudged_on": None}]
    log, sent, sender = _nudge_world("2026-10-20", subs)

    def flaky(sub, msg):
        if sub["endpoint"] == "https://push/gone":
            raise pn.SubscriptionGone()
        sender(sub, msg)

    assert pn.send_inactivity_nudges(utc(6, 30), flaky) == {"nudged_users": 1}
    assert [e for e, _ in sent] == ["https://push/ok"] and log["deleted"] == ["https://push/gone"]


def test_a_nudge_that_could_not_be_delivered_is_tried_again_and_not_remembered():
    log, sent, _ = _nudge_world("2026-10-20")
    boom = lambda s, m: (_ for _ in ()).throw(RuntimeError("push service down"))
    assert pn.send_inactivity_nudges(utc(6, 30), boom) == {"nudged_users": 0} and log["marked"] == []
    ok = lambda s, m: sent.append(m)
    assert pn.send_inactivity_nudges(utc(6, 35), ok) == {"nudged_users": 1} and log["marked"] == [("u1", "2026-10-28")]


def test_a_person_with_nothing_open_still_gets_a_friendly_nudge():
    log, sent, sender = _nudge_world("2026-10-20", tasks=[])
    assert pn.send_inactivity_nudges(utc(6, 30), sender)["nudged_users"] == 1
    assert "task" not in sent[0][1]["body"].lower()


if __name__ == "__main__":
    tests = [(n, f) for n, f in sorted(globals().items()) if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn(); print(f"  ok   {name}")
        except Exception as e:  # noqa: BLE001
            failed += 1; print(f"  FAIL {name}: {type(e).__name__}: {e}")
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)


def test_a_task_you_marked_high_leads_its_category_and_a_moved_task_is_listed_under_its_new_category():
    def t(id, desc, ini, priority, due=None, own=True):
        row = {"id": id, "description": desc, "due_date": due, "due_time": None, "status": "open", "priority": priority,
               "interaction": {"initiative": {"id": 1, "name": "x"}}}
        if own:
            row["initiative_id"] = ini
        return row
    # task 3 was written under Work (the note's category) but moved to Personal; task 1 is high but dated later
    tasks = [t(1, "Plan the launch", 1, "high", "2026-11-09"), t(2, "Send the invoice", 1, "normal", "2026-11-02"),
             t(3, "Book dentist", 2, "normal")]
    pn.db, _ = _db(tasks=tasks)
    groups = pn.group_open_tasks("u")
    assert groups == [("Work", ["Plan the launch", "Send the invoice"]), ("Personal", ["Book dentist"])]


def _reminder_world(tasks):
    """A db stand-in holding task reminders; marking one removes it from what is still pending."""
    sent, marked = [], []
    subs = [{"id": 1, "user_id": "u", "endpoint": "e1", "timezone": "Asia/Kolkata"},
            {"id": 2, "user_id": "u", "endpoint": "e2", "timezone": "Asia/Kolkata"}]
    pending = {t["id"]: {"user_id": "u", **t} for t in tasks}

    def mark(ids, d):
        marked.append((ids, d))
        for i in ids:
            pending.pop(i, None)

    pn.db = types.SimpleNamespace(
        get_push_subscriptions=lambda uid=None: subs,
        get_users_with_reminders=lambda today, since: {"u"} if pending else set(),
        get_tasks_to_remind=lambda uid, today, since: [t for t in pending.values() if since <= t["remind_on"] <= today],
        mark_tasks_reminded=mark,
        delete_push_subscription=lambda *a, **k: None,
    )
    return sent, marked, (lambda sub, msg: sent.append((sub["endpoint"], msg)))


def test_a_task_reminder_goes_out_once_its_own_time_has_passed_in_the_users_time_zone():
    tasks = [{"id": 7, "description": "Renew passport", "due_date": "2026-11-10", "priority": "high", "remind_on": "2026-10-28"},
             {"id": 8, "description": "Call the bank", "due_date": None, "remind_on": "2026-10-28", "remind_time": "15:00:00"},
             {"id": 9, "description": "Pay rent", "due_date": None, "remind_on": "2026-10-27"}]   # missed yesterday
    sent, marked, sender = _reminder_world(tasks)
    # 09:10 in Kolkata on 28 Oct: the two with no time (9 AM) are due, the 3 PM one is not yet
    out = pn.send_task_reminders(now_utc=utc(3, 40), sender=sender)
    assert out == {"reminded_users": 1, "reminded_tasks": 2}
    assert [e for e, _ in sent] == ["e1", "e2"]              # every device of the user
    msg = sent[0][1]
    assert msg["title"] == "Reminder · 2 tasks" and "Renew passport (due 2026-11-10)" in msg["body"] and "Call the bank" not in msg["body"]
    assert marked == [([7, 9], "2026-10-28")]
    # a run a few minutes later has nothing new to say
    sent.clear()
    assert pn.send_task_reminders(now_utc=utc(3, 45), sender=sender)["reminded_tasks"] == 0 and sent == []
    # 15:30 in Kolkata: now the 3 PM one goes, on its own notification tag
    out = pn.send_task_reminders(now_utc=utc(10, 0), sender=sender)
    assert out["reminded_tasks"] == 1 and sent[0][1]["title"] == "Reminder · Call the bank"
    assert sent[0][1]["tag"] == "task-reminder-8" and marked[-1] == ([8], "2026-10-28")


def test_a_reminder_that_is_days_old_is_not_sent_late():
    # set for 9 AM on the 26th, and the user's first device only appeared on the 28th: too stale to be useful
    sent, marked, sender = _reminder_world([{"id": 5, "description": "Apply for leave", "remind_on": "2026-10-26"}])
    assert pn.send_task_reminders(now_utc=utc(3, 40), sender=sender)["reminded_tasks"] == 0 and sent == []


def test_nothing_is_sent_before_a_reminders_time_and_a_failed_send_is_retried():
    sent, marked, sender = _reminder_world([{"id": 1, "description": "Call mom", "remind_on": "2026-10-28", "remind_time": "18:30"}])
    assert pn.send_task_reminders(now_utc=utc(3, 40), sender=sender)["reminded_tasks"] == 0 and sent == [] and marked == []
    boom = lambda s, m: (_ for _ in ()).throw(RuntimeError("down"))
    assert pn.send_task_reminders(now_utc=utc(13, 0), sender=boom)["reminded_tasks"] == 0 and marked == []   # 18:30 IST
    assert pn.send_task_reminders(now_utc=utc(13, 5), sender=sender)["reminded_tasks"] == 1                  # tried again


def test_a_run_with_nothing_pending_reads_the_tasks_once_not_per_user():
    reads = []
    pn.db = types.SimpleNamespace(
        get_push_subscriptions=lambda uid=None: [{"id": 1, "user_id": "u", "endpoint": "e", "timezone": "UTC"}],
        get_users_with_reminders=lambda today, since: set(),
        get_tasks_to_remind=lambda *a: reads.append(a) or [],
    )
    assert pn.send_task_reminders(now_utc=utc(9, 0), sender=lambda s, m: None) == {"reminded_users": 0, "reminded_tasks": 0}
    assert reads == []


def test_a_single_reminder_is_titled_with_the_task_and_shows_the_due_time():
    msg = pn.build_reminder_message([{"id": 1, "description": "Renew passport", "due_date": None}], "2026-10-28")
    assert msg["title"] == "Reminder · Renew passport" and msg["tag"] == "task-reminder-1"
    two = pn.build_reminder_message([{"id": 1, "description": "A", "due_date": "2026-10-30", "due_time": "18:00:00"},
                                     {"id": 2, "description": "B", "due_date": None}], "2026-10-28")
    assert "A (due 2026-10-30 at 18:00)" in two["body"]
    assert pn.build_reminder_message([], "2026-10-28") is None


# ---- a device can pick when its summaries arrive, and make reminders ring like an alarm ----

def test_a_device_can_move_or_switch_off_its_summaries():
    early = {"morning_time": "07:30", "evening_on": False}
    assert pn.due_slot("Asia/Kolkata", utc(2, 0), early) == ("9am", "2026-10-28")      # 07:30 local: the morning slot, at 07:30
    assert pn.due_slot("Asia/Kolkata", utc(1, 59), early) is None                       # a minute before it
    assert pn.due_slot("Asia/Kolkata", utc(3, 30), early) is None                       # 9 AM is no longer a slot for this device
    assert pn.due_slot("Asia/Kolkata", utc(11, 30), early) is None                      # evening switched off
    late = {"evening_time": "21:15"}
    assert pn.due_slot("Asia/Kolkata", utc(15, 45), late) == ("5pm", "2026-10-28")      # 21:15 local
    assert pn.due_slot("Asia/Kolkata", utc(3, 30), None) == ("9am", "2026-10-28")       # no preferences: 9 AM as always
    assert pn.slot_times({"morning_time": "garbage"}) == [("9am", 540), ("5pm", 1020)]  # unreadable falls back to the usual


def test_alarm_style_devices_get_alarms_for_task_reminders_only():
    reminder = {"title": "Reminder", "body": "x", "task_ids": [7]}
    assert pn.for_device({"alarm_style": True}, reminder)["alarm"] is True
    assert "alarm" not in pn.for_device({"alarm_style": False}, reminder)
    assert "alarm" not in pn.for_device({"alarm_style": True}, {"title": "Good morning", "body": "x"})   # a summary is never an alarm
    assert "alarm" not in pn.for_device({}, reminder)
