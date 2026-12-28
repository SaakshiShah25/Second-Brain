"""
email_reminders.py - reminders by email, for those who asked: "also by email" on a to-do's reminder, and a morning email.

Runs in the same minute-by-minute job as the notifications (push_notify.py, POST /api/push/send-due) and rings at the same moments, but
stands on its own: it needs no device with notifications on. Emails go only to the account's own confirmed address, and only for
to-dos that are the person's to do. What is in a Private space is never written into an email, because an email passes through others'
computers in plain text: it only says that there is something.

Each reminder is claimed in the database before it is sent (task.emailed_key, email_pref.morning_sent), so two runs at the same time
can't send it twice; a claim is given back when sending fails, and tried again after RETRY.

Needs RESEND_API_KEY, RESEND_FROM_EMAIL (on a domain verified at Resend) and scripts/migration_66_email_reminders.sql. Without them the
app doesn't offer it.
"""

import html
import os
import time
from datetime import date, datetime, timedelta, timezone
from typing import Callable, Optional

import date_utils
import db
import email_client
import push_notify
import sharing

MOST_A_DAY = 20             # reminder emails to one person; the rest of that day's come as notifications only
MOST_IN_ONE = 15            # to-dos named in one email
RETRY = 600                 # seconds before something that couldn't be sent is tried again
SOON_DAYS = 3
_failed: dict = {}          # what couldn't be sent -> when it may be tried again


def ready() -> bool:
    return bool(os.environ.get("RESEND_API_KEY") and os.environ.get("RESEND_FROM_EMAIL")) and db.email_reminders_supported()


def _site() -> str:
    return (os.environ.get("FRONTEND_URL", "").split(",")[0] or "").strip().rstrip("/")


def _may_try(what: tuple) -> bool:
    return _failed.get(what, 0) <= time.time()


def _couldnt(what: tuple, why: Exception) -> None:
    if len(_failed) > 5000:
        _failed.clear()
    _failed[what] = time.time() + RETRY
    print(f"[warn] a reminder email couldn't be sent: {type(why).__name__}")          # never the address or the text


def due_now(task: dict, zone: str, now_utc: Optional[datetime] = None) -> Optional[tuple]:
    """(key of this reminder, when it is for, in words) when it is due now and hasn't been emailed, else None. The same moments as a
    notification; an "every 3 hours" routine is never emailed."""
    if date_utils.repeat_hours(task.get("repeat")):
        return None
    if task.get("remind_on") and not task.get("remind_before"):
        at, now = push_notify.reminder_moment(task), push_notify._local_now(zone, now_utc).replace(tzinfo=None)
        if not at <= now <= at + push_notify.REMINDER_MAX_LATE:
            return None
        key = f"bell:{at.strftime('%Y-%m-%dT%H:%M')}"
        return None if task.get("emailed_key") == key else (key, "You asked to be reminded.")
    found = push_notify.item_reminder({**task, "reminded_key": task.get("emailed_key")}, zone, now_utc)
    return (found[0], found[1]["body"]) if found else None


def _due(task: dict) -> str:
    if not task.get("due_date"):
        return ""
    day = date.fromisoformat(str(task["due_date"])[:10]).strftime("%a %-d %b")
    hour = datetime.strptime(str(task["due_time"])[:5], "%H:%M").strftime(", %-I:%M %p") if task.get("due_time") else ""
    return f"due {day}{hour}"


def _hidden(task: dict, closed) -> bool:
    return bool(task.get("initiative_id")) and task["initiative_id"] in closed


def _write(greeting: str, parts: list, why: str) -> tuple:
    """(plain text, html). parts: [(heading, [lines])]."""
    link = f"{_site()}/today" if _site() else ""
    text, page = [greeting, ""], [f"<p>{html.escape(greeting)}</p>"]
    for heading, lines in parts:
        text += [heading, *(f"  - {line}" for line in lines), ""]
        page.append(f"<p style='margin:18px 0 6px'><b>{html.escape(heading)}</b></p><ul style='margin:0;padding-left:20px'>"
                    + "".join(f"<li style='margin:4px 0'>{html.escape(line)}</li>" for line in lines) + "</ul>")
    if link:
        text += [f"Open your to-dos: {link}", ""]
        page.append(f"<p style='margin-top:20px'><a href='{html.escape(link)}'>Open your to-dos</a></p>")
    text.append(why)
    page.append(f"<p style='margin-top:24px;color:#78716c;font-size:13px'>{html.escape(why)}</p>")
    return "\n".join(text), "<div style='font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1b1a17'>" + "".join(page) + "</div>"


def _some(tasks: list) -> list:
    lines = [" · ".join(b for b in (t["description"], _due(t)) if b) for t in tasks[:MOST_IN_ONE]]
    return lines + ([f"and {len(tasks) - MOST_IN_ONE} more"] if len(tasks) > MOST_IN_ONE else [])


def send_reminders(now_utc: Optional[datetime] = None, sender: Optional[Callable] = None) -> int:
    """Sends the reminders that are due. One email to a person per run, with everything of that minute in it."""
    sender = sender or email_client.send_email
    now_utc = now_utc or datetime.now(timezone.utc)
    tasks = db.get_tasks_to_email()
    if not tasks:
        return 0
    prefs = {p["user_id"]: p for p in db.get_email_prefs()}
    holders, by_user = sharing.Holders(), {}
    for t in tasks:
        pref = prefs.get(t["user_id"])
        if not pref or holders.of(t) != t["user_id"] or not _may_try(("task", t["id"])):
            continue                                    # given to somebody else: they never asked for an email
        found = due_now(t, pref["timezone"], now_utc)
        if found:
            by_user.setdefault(t["user_id"], []).append((t, *found))
    sent = 0
    for user_id, due in by_user.items():
        pref = prefs[user_id]
        today = push_notify._local_now(pref["timezone"], now_utc).date().isoformat()
        count = pref.get("count_sent") or 0 if str(pref.get("count_day") or "")[:10] == today else 0
        if count >= MOST_A_DAY:
            continue
        mine = [d for d in due if db.claim_email(d[0]["id"], d[0].get("emailed_key"), d[1])]
        if not mine:
            continue
        try:
            to = db.get_confirmed_email(user_id)
            if not to:
                continue                                # claimed and not sent: an address nobody confirmed gets nothing, now or later
            closed = db.get_private_spaces(user_id)
            open_ones = [t for t, _, _ in mine if not _hidden(t, closed)]
            hidden = len(mine) - len(open_ones)
            subject = f"Reminder: {push_notify._short(open_ones[0]['description'])}" if len(mine) == 1 and open_ones else ("A reminder from MyConfía" if len(mine) == 1 else f"{len(mine)} reminders from MyConfía")
            parts = [(mine[0][2] if len(mine) == 1 else "Now", _some(open_ones))] if open_ones else []
            if hidden:
                parts.append(("In a Private space", [f"{hidden} {'reminder' if hidden == 1 else 'reminders'}. Open the app to see it, because what is in a Private space isn’t put in an email."]))
            sender(to, subject, *_write("Your reminder:" if len(mine) == 1 else "Your reminders:", parts, "You switched on “Also by email” for this in MyConfía. Switch it off under the to-do’s reminder."))
            db.count_email(user_id, today, count + 1)
            sent += 1
        except Exception as e:                          # noqa: BLE001
            for t, key, _ in mine:
                db.release_email(t["id"], key, t.get("emailed_key"))
                _couldnt(("task", t["id"]), e)
    return sent


def morning_parts(user_id: str, today: str) -> list:
    """[(heading, [lines])]: overdue, today, the next three days. Empty when there is nothing with a date."""
    closed = db.get_private_spaces(user_id)
    tasks = [t for t in db.get_all_tasks_with_context(user_id, status="open") if t.get("due_date") and not t.get("assignee")]
    for t in tasks:
        if "initiative_id" not in t:
            t["initiative_id"] = ((t.get("interaction") or {}).get("initiative") or {}).get("id")
    tasks.sort(key=lambda t: (t["due_date"], str(t.get("due_time") or "99"), t["id"]))
    until = (date.fromisoformat(today) + timedelta(days=SOON_DAYS)).isoformat()
    near = [t for t in tasks if t["due_date"] <= until]
    shown = [t for t in near if not _hidden(t, closed)]
    parts = [("Overdue", [t for t in shown if t["due_date"] < today]), ("Today", [t for t in shown if t["due_date"] == today]),
             ("In the next few days", [t for t in shown if t["due_date"] > today])]
    out = [(heading, _some(rows)) for heading, rows in parts if rows]
    hidden = len([t for t in near if _hidden(t, closed)])
    return out + ([("In a Private space", [f"{hidden} with a date. Open the app to see {'it' if hidden == 1 else 'them'}."])] if hidden else [])


def send_mornings(now_utc: Optional[datetime] = None, sender: Optional[Callable] = None) -> int:
    sender = sender or email_client.send_email
    sent = 0
    for pref in db.get_email_prefs(morning=True):
        user_id = pref["user_id"]
        local = push_notify._local_now(pref["timezone"], now_utc)
        today, start = local.date().isoformat(), push_notify._minutes_of(pref.get("morning_time"), 8)
        if not start <= local.hour * 60 + local.minute < start + push_notify.WINDOW_MINUTES or str(pref.get("morning_sent") or "")[:10] == today:
            continue
        if not _may_try(("morning", user_id)) or not db.claim_morning(user_id, pref.get("morning_sent"), today):
            continue
        try:
            to = db.get_confirmed_email(user_id)
            parts = morning_parts(user_id, today) if to else []
            if not parts:
                continue                                # nothing with a date: no email that day
            name = db.get_first_name(user_id)
            text, page = _write(f"Good morning{f', {name}' if name else ''}. This is your day:", parts, "You switched on the morning email in MyConfía. Switch it off in Settings.")
            sender(to, f"Your day · {local.strftime('%a %-d %b')}", text, page)
            sent += 1
        except Exception as e:                          # noqa: BLE001
            db.release_morning(user_id, pref.get("morning_sent"))
            _couldnt(("morning", user_id), e)
    return sent


def send_due(now_utc: Optional[datetime] = None, sender: Optional[Callable] = None) -> dict:
    return {"reminder_emails": send_reminders(now_utc, sender), "morning_emails": send_mornings(now_utc, sender)}


def public(user_id: str) -> Optional[dict]:
    """For the app: None when this server can't send them."""
    if not ready():
        return None
    pref = db.get_email_pref(user_id) or {}
    return {"morning_on": pref.get("morning_on", False), "morning_time": str(pref.get("morning_time") or "08:00")[:5], "timezone": pref.get("timezone")}
