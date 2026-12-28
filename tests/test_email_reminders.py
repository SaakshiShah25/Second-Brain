"""Reminders by email: at the right moment, once, to the right person, and with nothing in them that was meant to stay private."""
import json
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

import db
import email_reminders as er
import sharing
from test_people import U, world  # noqa: F401 - `world` is a fixture

IST = "Asia/Kolkata"                                       # 5:30 ahead


def utc(h, m=0, day=28):
    return datetime(2026, 10, day, h, m, tzinfo=timezone.utc)


@pytest.fixture
def mail(world, monkeypatch):                                                         # noqa: F811
    er._failed.clear()
    monkeypatch.setenv("FRONTEND_URL", "https://app.example.test,https://other.example.test")
    monkeypatch.setattr(db, "get_confirmed_email", lambda u: f"{u}@example.test")
    monkeypatch.setattr(db, "get_first_name", lambda u: "Asha")
    monkeypatch.setattr(db, "get_private_spaces", lambda u: frozenset({9}))
    monkeypatch.setattr(sharing, "Holders", lambda: SimpleNamespace(of=lambda t: t.get("assignee") or t["user_id"]))
    db.set_email_pref(U, timezone=IST)
    out = []

    def add(description, **more):
        row = world.table("task").insert({"user_id": U, "status": "open", "owner": "me", "description": description, "remind_email": True, "due_date": None, "due_time": None, "remind_on": None,
                                          "remind_time": None, "remind_before": None, "repeat": None, "emailed_key": None, "initiative_id": None, "assignee": None, **more}).execute().data[0]
        return row["id"]
    return SimpleNamespace(add=add, out=out, store=world, send=lambda *a: out.append(a), run=lambda at: er.send_reminders(at, lambda *a: out.append(a)))


def test_it_comes_at_the_moment_of_the_reminder_and_once(mail):
    mail.add("Pay the rent", remind_on="2026-10-28", remind_time="15:00", due_date="2026-10-30")
    assert mail.run(utc(9, 29)) == 0                        # 2:59 PM there
    assert mail.run(utc(9, 30)) == 1 and mail.run(utc(9, 31)) == 0
    to, subject, text, page = mail.out[0]
    assert to == f"{U}@example.test" and subject == "Reminder: Pay the rent"
    assert "Pay the rent · due Fri 30 Oct" in text and "https://app.example.test/today" in text and "Pay the rent" in page


def test_every_kind_of_reminder_a_notification_has(mail):
    mail.add("Bank", due_date="2026-10-28", due_time="16:00")                                     # at its time
    mail.add("Train", due_date="2026-10-28", due_time="16:30", remind_before=30)                    # 30 minutes before
    mail.add("Water", due_date="2026-10-28", repeat="hours:2")                                    # never by email
    mail.add("Off", due_date="2026-10-28", due_time="16:00", remind_email=False)
    assert mail.run(utc(10, 30)) == 1                        # both at 4 PM: one email
    assert mail.out[0][1] == "2 reminders from MyConfía" and "Bank" in mail.out[0][2] and "Train" in mail.out[0][2] and "Water" not in mail.out[0][2]
    mail.add("Mom's birthday", due_date="2026-10-30", repeat="yearly")
    assert mail.run(utc(14, 30, 29)) == 1 and "Mom's birthday" in mail.out[1][2]             # 8 PM the evening before


def test_two_runs_at_once_send_one(mail):
    task = mail.add("Bank", due_date="2026-10-28", due_time="16:00")
    was = db.get_tasks_to_email()[0]
    assert db.claim_email(task, was["emailed_key"], "k") and not db.claim_email(task, was["emailed_key"], "k")
    db.set_email_pref(U, morning_on=True)
    assert db.claim_morning(U, None, "2026-10-28") and not db.claim_morning(U, None, "2026-10-28")


def test_one_that_fails_is_tried_again_later_not_every_minute(mail, monkeypatch, capsys):
    mail.add("Secret errand", due_date="2026-10-28", due_time="16:00")
    clock = [1000.0]
    monkeypatch.setattr(er.time, "time", lambda: clock[0])
    tries = []

    def down(*a):
        tries.append(a)
        raise RuntimeError(f"no: {a}")
    er.send_reminders(utc(10, 30), down)
    er.send_reminders(utc(10, 31), down)
    assert len(tries) == 1 and "errand" not in capsys.readouterr().out
    clock[0] += er.RETRY + 1
    assert mail.run(utc(10, 41)) == 1


def test_a_private_space_is_never_put_in_an_email(mail):
    mail.add("Therapy with Dr Rao", due_date="2026-10-28", due_time="16:00", initiative_id=9)
    assert mail.run(utc(10, 30)) == 1
    assert "Therapy" not in json.dumps(mail.out) and "Private space" in mail.out[0][2] and mail.out[0][1] == "A reminder from MyConfía"
    db.set_email_pref(U, morning_on=True)
    assert er.send_mornings(utc(2, 30), mail.send) == 1
    assert "Therapy" not in json.dumps(mail.out) and "1 with a date" in mail.out[1][2]


def test_only_for_your_own_and_only_to_a_confirmed_address(mail, monkeypatch):
    mail.add("Given away", due_date="2026-10-28", due_time="16:00", assignee="somebody")
    assert mail.run(utc(10, 30)) == 0
    mail.add("Mine", due_date="2026-10-28", due_time="16:00")
    monkeypatch.setattr(db, "get_confirmed_email", lambda u: "")
    assert mail.run(utc(10, 31)) == 0 and not mail.out


def test_no_more_than_so_many_a_day(mail):
    db.count_email(U, "2026-10-28", er.MOST_A_DAY)
    mail.add("One more", remind_on="2026-10-28", remind_time="15:00")
    assert mail.run(utc(9, 30)) == 0
    assert mail.run(utc(18, 31)) == 1                       # after midnight there, the count starts over


def test_the_morning_email(mail):
    db.set_email_pref(U, morning_on=True, morning_time="07:30")
    assert er.send_mornings(utc(2, 1), mail.send) == 0 and not mail.out                       # nothing with a date: no email
    db.release_morning(U, None)
    for text, due in (("Late one", "2026-10-26"), ("Today's", "2026-10-28"), ("Soon", "2026-10-30"), ("Far away", "2026-12-30")):
        mail.add(text, due_date=due, remind_email=False)
    assert er.send_mornings(utc(1, 59), mail.send) == 0                                      # 7:29 AM there
    assert er.send_mornings(utc(2, 5), mail.send) == 1 and er.send_mornings(utc(2, 6), mail.send) == 0
    text = mail.out[0][2]
    assert "Good morning, Asha" in text and text.index("Late one") < text.index("Today's") < text.index("Soon") and "Far away" not in text


def test_words_in_a_to_do_cannot_become_part_of_the_page(mail):
    mail.add("<img src=x onerror=alert(1)>", due_date="2026-10-28", due_time="16:00")
    mail.run(utc(10, 30))
    assert "<img" not in mail.out[0][3]


def test_not_offered_until_everything_is_there(mail, monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    assert er.public(U) is None
    monkeypatch.setenv("RESEND_API_KEY", "x")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "a@example.test")
    monkeypatch.setattr(db, "email_reminders_supported", lambda: False)
    assert er.public(U) is None
    monkeypatch.setattr(db, "email_reminders_supported", lambda: True)
    assert er.public(U) == {"morning_on": False, "morning_time": "08:00", "timezone": IST}
