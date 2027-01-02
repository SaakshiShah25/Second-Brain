"""
now_cards.py - the few cards on Home: what needs you now, and at most one forgotten thing a day. Rules only, no AI.

Every card says why it is there. "Later" hides it for a while and "Stop showing this" for good (table `surfaced`).
"""

import random
import re
from datetime import date, datetime, timedelta
from typing import Optional

import db
import fact_rules
import links
import text_utils
import wording
from date_utils import next_occurrence

MAX_CARDS = 5
SOON_MINUTES = 120
BIRTHDAY_DAYS = 7
OLD_NOTE_DAYS = 30        # younger than this a note isn't forgotten
RECENT_DAYS = 3           # "something related came up": in what was saved in the last days
OLD_TODO_DAYS = 14
FOREVER = "9999-12-31"


def _minutes(value) -> Optional[int]:
    m = re.match(r"(\d\d):(\d\d)", str(value or ""))
    return int(m[1]) * 60 + int(m[2]) if m else None


def _clock(minutes: int) -> str:
    return f"{(minutes // 60) % 12 or 12}:{minutes % 60:02d} {'am' if minutes < 720 else 'pm'}"


def _ago(day: str, today: date) -> str:
    d = date.fromisoformat(day[:10])
    n = (today - d).days
    return f"{n} days ago" if n < 60 else f"in {d.strftime('%B')}" + (f" {d.year}" if d.year != today.year else "")


def _card(kind: str, entity_id: int, title: str, why: str, **more) -> dict:
    return {"kind": kind, "id": entity_id, "title": title, "why": why, **more}


def _due(tasks: list, today: date, now: int) -> list:
    out = []
    for t in tasks:
        due, at = t.get("due_date"), _minutes(t.get("due_time"))
        if not due or t.get("repeat") == "yearly" or t.get("priority") == "low" and due >= today.isoformat() and at is None:
            continue
        if due == today.isoformat() and at is not None:
            if at - now > SOON_MINUTES:
                continue
            why, order = (f"Due at {_clock(at)}" if at >= now else f"Was due at {_clock(at)}"), (0, abs(at - now))
        elif due < today.isoformat():
            late = (today - date.fromisoformat(due)).days
            why, order = ("Was due yesterday" if late == 1 else f"{late} days overdue"), (2 if t.get("priority") != "high" else 1, late)
        elif due == today.isoformat():
            why, order = "Due today", (1 if t.get("priority") == "high" else 3, 0)
        else:
            continue
        out.append((order, _card("todo", t["id"], t["description"], why, task_id=t["id"])))
    return [c for _o, c in sorted(out, key=lambda x: x[0])]


def _birthdays(user_id: str, tasks: list, today: date) -> list:
    found = {}
    if db.people_supported():
        names = {p["id"]: p["name"] for p in db.get_people(user_id)}
        for f in db.get_facts(user_id):
            if f["attribute"] in ("birthday", "anniversary") and (f.get("subject") or "self") == "self" and f["person_id"] in names:
                if dm := fact_rules.parse_day_month(f["value"]):
                    try:
                        day = next_occurrence(date(2000, dm[1], dm[0]).isoformat(), "yearly", today - timedelta(days=1))
                    except ValueError:
                        continue
                    who = names[f["person_id"]]
                    found[who.lower().split()[0]] = (day, _card("person_date", f["person_id"], f"{who}'s {f['attribute']}", "", person_id=f["person_id"]))
    for t in tasks:
        if t.get("repeat") == "yearly" and t.get("due_date"):
            first = (re.findall(r"\w+", t["description"].lower()) or [""])[0]
            if first not in found:
                found[f"t{t['id']}"] = (t["due_date"], _card("todo_date", t["id"], t["description"], "", task_id=t["id"]))
    out = []
    for day, card in found.values():
        away = (date.fromisoformat(day[:10]) - today).days
        if 0 <= away <= BIRTHDAY_DAYS:
            out.append((away, {**card, "why": "Today" if away == 0 else "Tomorrow" if away == 1 else f"In {away} days"}))
    return [c for _a, c in sorted(out, key=lambda x: x[0])]


def _papers(user_id: str, today: date, hidden) -> tuple:
    """(a document about to lapse, the renewal to-dos it stands for)."""
    import documents

    soon = [(days, d) for days, d in documents.expiring(user_id, today) if not hidden("document", d["id"])]
    cards = [_card("document", d["id"], documents.named(d), "Expires today" if days == 0 else f"Expires in {days} day{'s' if days != 1 else ''}" if days > 0
                   else f"Expired {-days} day{'s' if days != -1 else ''} ago", document_id=d["id"]) for days, d in soon[:1]]
    return cards, {d.get("renew_task_id") for _days, d in soon[:1]}


_MEETING = re.compile(r"\b(?:meet(?:ing)?|call|coffee|lunch|dinner|catch[- ]?up|sync|visit|interview|appointment)\b", re.I)


def _meetings(user_id: str, due: list, tasks: list, today: date, hidden) -> list:
    """A page that is ready to be checked; and on what is coming up with somebody, what was said the last time."""
    import meetings

    if not db.meetings_supported():
        return []
    past = db.get_meetings(user_id)
    out = []
    for m in past:
        if not m["checked"] and m["status"] in ("ready", "failed") and m["local_date"] >= (today - timedelta(days=3)).isoformat() and not hidden("meeting", m["id"]):
            why = "The summary is ready. Check who it was with." if m["status"] == "ready" else "The summary couldn't be written. Tap to try again."
            out.append(_card("meeting", m["id"], m.get("title") or "Your meeting", why, meeting_id=m["id"]))
    soon = [c for c in due if _MEETING.search(c["title"])]
    if soon and past:
        with_whom: dict = {}
        for task_id, person_id in db.get_task_links(user_id, item_ids=[c["id"] for c in soon]):
            with_whom.setdefault(task_id, set()).add(person_id)
        for c in soon:
            if last := meetings.last_time(user_id, with_whom.get(c["id"], set()), past, {t["id"] for t in tasks}):
                c["why"] = f"{c['why']}. {last[1]}"
    return out[:1]


def _calendar(user_id: str, now: datetime, hidden, tasks: list) -> list:
    """The next thing on the calendar today, who it is with, and what was said the last time."""
    import google_link
    import meetings
    import people

    event = next((e for e in google_link.coming_up(user_id) if e["start"].date() == now.date() and e["end"] > now and not hidden("event", e["id"])), None)
    if not event:
        return []
    known = db.get_people(user_id) if event["with"] and db.people_supported() else []
    there = []
    for name in event["with"]:
        status, found = people.match(name, known)
        there.append({"id": found[0]["id"], "name": found[0]["name"]} if status == "one" else {"id": None, "name": name})
    who = [p["name"].split()[0] for p in there]
    at = event["start"].hour * 60 + event["start"].minute
    why = ("Now, until " + _clock(event["end"].hour * 60 + event["end"].minute) if event["start"] <= now else f"At {_clock(at)}") + (
        f" with {', '.join(who[:3])}{f' and {len(who) - 3} more' if len(who) > 3 else ''}" if who else "") + (f", {event['place']}" if event["place"] and len(event["place"]) < 40 else "")
    ids = {p["id"] for p in there if p["id"]}
    if ids and db.meetings_supported() and (last := meetings.last_time(user_id, ids, db.get_meetings(user_id), {t["id"] for t in tasks})):
        why += f". {last[1]}"
    return [_card("event", event["id"], event["title"], why, event={"people": there[:10], "place": event["place"]})]


def _said(note: dict) -> str:
    return f"{note.get('summary') or ''}\n{note.get('raw_text') or ''}"


def _forgotten_note(notes: list, today: date, hidden) -> Optional[dict]:
    """An old note that shares something unusual with what was just saved: "Goa" in March, and Goa again today."""
    day = lambda n: str(n.get("date") or n.get("created_at") or "")[:10]            # noqa: E731
    recent = [n for n in notes if day(n) and day(n) >= (today - timedelta(days=RECENT_DAYS)).isoformat()]
    old = [n for n in notes if day(n) and day(n) <= (today - timedelta(days=OLD_NOTE_DAYS)).isoformat() and not hidden("note", n["id"])]
    if not recent or not old:
        return None
    words = {n["id"]: {w for w in wording.words(_said(n)) if len(w) > 2 and not w.isdigit()} for n in notes}
    seen: dict = {}
    for ws in words.values():
        for w in ws:
            seen[w] = seen.get(w, 0) + 1
    names = {w.lower() for n in recent for w in re.findall(r"(?<=[a-z,;] )[A-Z][a-z]{2,}", _said(n))}     # a name inside a sentence
    now = set().union(*(words[n["id"]] for n in recent))
    best = None
    for n in old:
        rare = {w for w in words[n["id"]] & now if seen[w] <= max(3, len(notes) // 50)}
        named = rare & names
        if named or len(rare) >= 3:
            score = (len(named), len(rare), day(n))
            if best is None or score > best[0]:
                about = sorted(named or rare, key=lambda w: (seen[w], w))[0]
                best = (score, n, about.title() if named else about)
    if not best:
        return None
    _s, n, about = best
    line = next((x.strip("- ").strip() for x in _said(n).split("\n") if x.strip("- ").strip()), "A note")
    return _card("note", n["id"], line[:140], f"You noted this {_ago(day(n), today)}. You mentioned {about} again just now.",
                 note_id=n["id"], forgotten=True)


def _old_todo(user_id: str, tasks: list, today: date, hidden) -> Optional[dict]:
    """A to-do without a date that has waited long enough, and why now: someone it is about is coming up, or it is simply old."""
    limit = (today - timedelta(days=OLD_TODO_DAYS)).isoformat()
    waiting = [t for t in tasks if not t.get("due_date") and not t.get("list_id") and str(t.get("created_at"))[:10] <= limit and not hidden("old_todo", t["id"])]
    if not waiting:
        return None
    if db.people_supported():
        who = {}
        for task_id, person_id in db.get_task_links(user_id):
            who.setdefault(person_id, set()).add(task_id)
        week = (today + timedelta(days=7)).isoformat()
        due = {t["id"]: t for t in tasks if t.get("due_date") and today.isoformat() <= t["due_date"] <= week}
        names = {p["id"]: p["name"] for p in db.get_people(user_id)} if who else {}
        for t in waiting:
            for person_id, ids in who.items():
                other = next((due[i] for i in ids if i in due), None)
                if t["id"] in ids and other and person_id in names:
                    return _card("old_todo", t["id"], t["description"], f"It is about {names[person_id]}, and “{other['description'][:50]}” is coming up.",
                                 task_id=t["id"], forgotten=True)
    oldest = min(waiting, key=lambda t: (str(t["created_at"]), t["id"]))
    return _card("old_todo", oldest["id"], oldest["description"], f"You added this {_ago(str(oldest['created_at']), today)} and it has no date.",
                 task_id=oldest["id"], forgotten=True)


def cards(user_id: str, now: Optional[datetime] = None) -> list:
    """At most five, what is due first. `now` is the person's own clock, not the server's."""
    now = now or datetime.now()
    today = now.date()
    put_away = {(r["kind"], r["entity_id"]): r.get("hidden_until") or FOREVER for r in db.get_surfaced(user_id)} if db.boards_supported() else {}

    def hidden(kind: str, entity_id: int) -> bool:
        return put_away.get((kind, entity_id), "") > today.isoformat()

    tasks = [t for t in db.get_all_tasks_with_context(user_id, "open") if not t.get("assignee")]      # given to someone else: theirs
    due = [c for c in _due(tasks, today, now.hour * 60 + now.minute) if not hidden("todo", c["id"])]
    papers, renewals = _papers(user_id, today, hidden)
    due = [c for c in due if c["id"] not in renewals]
    dates = _calendar(user_id, now, hidden, tasks) + _meetings(user_id, due, tasks, today, hidden) + papers + [c for c in _birthdays(user_id, tasks, today) if not hidden(c["kind"], c["id"])]
    # One forgotten thing a day: a note that fits what you are doing now, or else (on alternate days) a to-do left lying.
    old = _forgotten_note(db.get_all_interactions(user_id), today, hidden)
    if not old and today.toordinal() % 2 == 0:
        old = _old_todo(user_id, tasks, today, hidden)
    room = MAX_CARDS - (1 if old else 0) - min(len(dates), 2)
    return due[:max(1, min(room, 3))] + dates[:2] + ([old] if old else [])


REDISCOVER_MOST = 30


def rediscover(user_id: str, now: Optional[datetime] = None) -> list:
    """Ideas and to-dos set aside a while ago, for the person to go through when they feel like it. In a different order each day, with
    kinds mixed. Nothing that already has a day coming up, nothing given to somebody else, and nothing they let go."""
    today = (now or datetime.now()).date()
    put_away = {(r["kind"], r["entity_id"]): r.get("hidden_until") or FOREVER for r in db.get_surfaced(user_id)} if db.boards_supported() else {}
    hidden = lambda kind, i: put_away.get((kind, i), "") > today.isoformat()                 # noqa: E731
    old = (today - timedelta(days=OLD_TODO_DAYS)).isoformat()
    todos = []
    for t in db.get_all_tasks_with_context(user_id, "open"):
        made = str(t.get("created_at") or "")[:10]
        if t.get("assignee") or t.get("repeat") or not made or made > old or hidden("old_todo", t["id"]):
            continue
        if t.get("due_date") and (t["due_date"] >= today.isoformat() or t.get("priority") != "low"):
            continue                                                      # it has its day, or it is overdue and on Home already
        where = (t.get("item_list") or {}).get("name")
        what = "You saved this" if (t.get("link") or {}).get("kind", links.OPEN) != links.OPEN else f"You put this on {where}" if where else "You added this"
        todos.append(_card("old_todo", t["id"], t["description"], f"{what} {_ago(made, today)}" + (", as low priority" if t.get("priority") == "low" else "") + ".",
                           task_id=t["id"], forgotten=True))
    notes = []
    for n in db.get_all_interactions(user_id):
        day = str(n.get("date") or n.get("created_at") or "")[:10]
        line = next((x.strip("-# ").strip() for x in text_utils.plain_markdown(_said(n)).split("\n") if x.strip("-# ").strip()), "")
        if line and day and day <= (today - timedelta(days=OLD_NOTE_DAYS)).isoformat() and not hidden("note", n["id"]):
            notes.append(_card("note", n["id"], line[:200], f"You noted this {_ago(day, today)}.", note_id=n["id"], forgotten=True))
    dice = random.Random(f"{user_id}{today}")
    dice.shuffle(todos)
    dice.shuffle(notes)
    out = []
    while (todos or notes) and len(out) < REDISCOVER_MOST:                # two to-dos for each note
        out += todos[:2] + notes[:1]
        del todos[:2], notes[:1]
    return out[:REDISCOVER_MOST]


def put_away(user_id: str, kind: str, entity_id: int, action: str, today: Optional[date] = None) -> None:
    today = today or date.today()
    days = 1 if kind == "todo" else 7
    db.set_surfaced(user_id, kind, entity_id, None if action == "stop" else (today + timedelta(days=days)).isoformat())
