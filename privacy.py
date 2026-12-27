"""
privacy.py - spaces no AI may read.

A space is Smart (the default) or Private. What is in a Private space is never sent to any AI and never shown to a connected app.
Three things keep that true:
  * whatever is read FOR an AI is read inside `for_ai()`: the same check connected apps go through (access.py), minus the private
    spaces. An answer, a summary or a search index can't include what the query never returned;
  * what is added to a private space, or asked in one, is handled here by rules, inside access.no_ai(): while that is in force every
    function that talks to an AI refuses to send;
  * tests/test_privacy.py records everything that leaves for an AI while the whole app is used, and looks for private words in it.

When the database can't say which spaces are private, the error is raised: nothing is assumed to be open.
"""

import re
from contextlib import contextmanager
from datetime import date, timedelta
from typing import Optional

import access
import date_utils
import db
import extraction
import intent
import search_index

SMART, PRIVATE = "smart", "private"


def is_private(user_id: str, space_id: Optional[int]) -> bool:
    return bool(space_id) and space_id in db.get_private_spaces(user_id)


def view(user_id: str, now: Optional[access.Pass] = None) -> access.Pass:
    """What may be read now, without the private spaces."""
    now = now or access.current()
    closed = db.get_private_spaces(user_id)
    if not closed:
        return now
    spaces = now.spaces if now.spaces is not None else access.spaces_of([s["id"] for s in db.get_initiatives(user_id)], others=True)
    return access.Pass(spaces=frozenset(spaces) - closed, write=now.write, documents=now.documents)


@contextmanager
def for_ai(user_id: str):
    """Around everything that reads something in order to send it to an AI."""
    with access.using(view(user_id)) as p:
        yield p


# ---------------------------------------------------------------- which space is meant

def _named(text: str, name: str) -> bool:
    """"@Health ...", "Health: ...", "... to my Health space". Not any mention: "paid for health insurance" is not addressed to it."""
    n = re.escape(" ".join(name.split()))
    return bool(re.search(rf"(?i)@{n}(?!\w)|^\s*{n}\s*[:\-–]|\b(?:to|in|into|under)\s+(?:my\s+|the\s+)?{n}(?:\s+space)?\s*(?:[.!:,]|$)", text))


def space_for(user_id: str, text: str, chosen: Optional[int]) -> Optional[int]:
    """The private space this message is for, or None. Asked before any AI sees the message."""
    closed = db.get_private_spaces(user_id)
    if not closed:
        return None
    if chosen:
        return chosen if chosen in closed else None
    for s in db.get_initiatives(user_id):
        if s["id"] in closed and _named(text, s["name"]):
            return s["id"]
    lists = db.get_lists(user_id)
    added = extraction.quick_extract(text, [r["name"] for r in lists])       # "add milk to my groceries", when that list is in one
    if added:
        name = added["follow_ups"][0]["list"].strip().lower()
        homes = {r.get("initiative_id") for r in lists if r["name"].strip().lower() == name}
        if len(homes) == 1 and homes <= closed:
            return homes.pop()
    return None


# ---------------------------------------------------------------- reading what was typed, by rules

_CUE = re.compile(r"(?i)^\s*(?:please\s+)?(?:remind me to|remember to|don'?t forget to|i (?:need|have) to|need to|have to|must|to-?do\s*[:\-])\s+")
_DAY = (r"today|tonight|tomorrow|(?:this|next)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|tues|wednes|thurs|fri|satur|sun)day|next week|"
        r"end of (?:the )?(?:week|month)|in \d{1,3} (?:days?|weeks?|months?)|\d{4}-\d\d-\d\d")
_WHEN = re.compile(rf"(?i)\b(?:by|on|before|due)?\s*\b({_DAY})\b")
_CLOCK = re.compile(r"(?i)\b(?:at|by|before)?\s*\b((?:[01]?\d|2[0-3]):[0-5]\d\s*(?:am|pm)?|(?:1[0-2]|0?[1-9])\s*(?:am|pm))(?!\w)")
_EVERY = re.compile(r"(?i)\b(every day|daily|every week|weekly|every month|monthly|every year|yearly|every weekday)\b")
_REPEAT = {"day": "daily", "daily": "daily", "week": "weekly", "weekly": "weekly", "month": "monthly", "monthly": "monthly", "year": "yearly", "yearly": "yearly",
           "weekday": "weekdays"}


def _todo(line: str, today: date) -> Optional[dict]:
    """A line that is plainly something to do, with its day, time and repeat; None for anything else."""
    cue = _CUE.match(line)
    said = line[cue.end():] if cue else line
    if len(said) > 160 or "?" in said or not (cue or intent._SELF_TODO.match(said)):
        return None
    due = time_ = repeat = None
    left = said
    if m := _EVERY.search(left):
        repeat, left = _REPEAT[m[1].lower().split()[-1]], left[:m.start()] + " " + left[m.end():]
    if m := _CLOCK.search(left):
        time_, left = date_utils.to_valid_time(m[1]), left[:m.start()] + " " + left[m.end():]
    if m := _WHEN.search(left):
        due, left = date_utils.resolve_relative_phrase(m[1], today), left[:m.start()] + " " + left[m.end():]
    elif m := date_utils.CALENDAR_DATE.search(left):
        due = next(iter(date_utils.calendar_dates(m[0], today)), None)
        left = re.sub(r"(?i)\b(?:by|on|before)\s*$", "", left[:m.start()]) + " " + left[m.end():]
    left = re.sub(r"\s+([.,!])", r"\1", " ".join(left.split())).strip(" .,-")
    words = left if left and (due or time_ or repeat) else said.strip()
    if time_ and not due:
        due = today.isoformat()
    return {"description": words[:1].upper() + words[1:], "due_date": due, "due_time": time_, "repeat": repeat, "owner": "me"}


def read(text: str, list_names: list, today: Optional[date] = None) -> dict:
    """What extraction.extract_info would give, made by rules: list entries, to-dos, and everything else as the note it is."""
    today = today or date_utils.day_written()
    todos, rest = [], []
    for line in (text or "").splitlines():
        line = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+", "", line).rstrip()
        if not line.strip():
            continue
        if added := extraction.quick_extract(line, list_names):
            todos += added["follow_ups"]
        elif todo := _todo(line, today):
            todos.append(todo)
        else:
            rest.append(line.strip())
    return {"keep_note": bool(rest), "initiative": None, "suggested_initiative": None, "date_mentioned": None, "location": None, "summary": "\n".join(rest)[:600],
            "topics": [], "concerns": [], "decisions": [], "follow_ups": todos}


# ---------------------------------------------------------------- finding by words

NO_AI = "This space is Private, so no AI reads it."


def find(user_id: str, question: str, spaces, k: int = 5, kinds=("note", "task", "document")) -> list:
    """What mentions it, in these spaces, by words alone: [{kind, id, text, date, done, by, space_id}]."""
    wanted = access.Pass(spaces=frozenset(spaces), write=False, documents=access.current().documents)
    with access.no_ai(), access.using(wanted):
        hits = search_index.search(user_id, question, kinds=list(kinds), k=k)
        notes = {n["id"]: n for n in db.get_interactions_by_ids(user_id, [h["entity_id"] for h in hits if h["kind"] == "note"])}
        todos = {t["id"]: t for t in db.get_all_tasks_with_context(user_id, ids={h["entity_id"] for h in hits if h["kind"] == "task"})} if any(h["kind"] == "task" for h in hits) else {}
        papers = {d["id"]: d for d in db.get_documents(user_id)} if any(h["kind"] == "document" for h in hits) else {}
    out = []
    for h in hits:
        row = {"note": notes, "task": todos, "document": papers}[h["kind"]].get(h["entity_id"])
        if not row:
            continue
        text = {"note": lambda: row.get("raw_text") or row.get("summary"), "task": lambda: row["description"], "document": lambda: row["title"]}[h["kind"]]()
        out.append({"kind": h["kind"], "id": row["id"], "text": " ".join((text or "").split())[:240], "date": row.get("date") or row.get("due_date"),
                    "done": row.get("status") == "done", "by": row.get("added_by_name"), "space_id": row.get("initiative_id")})
    return out


def look_up(user_id: str, space_id: int, question: str, kinds=("note", "task", "document")) -> dict:
    """The answer to a question asked in a private space: what is saved there with those words, as it was written."""
    found = find(user_id, question, [space_id], kinds=kinds)
    if not found:
        return {"answer": f"{NO_AI} I looked for those words here and found nothing.", "found": []}
    lines = [f"- {x['text']}" + (f" ({', '.join(y for y in (_day(x['date']) if x['date'] else '', x['by'] or '') if y)})" if x["date"] or x["by"] else "") + (" ✓" if x["done"] else "") for x in found]
    return {"answer": f"{NO_AI} These have your words in them:\n\n" + "\n".join(lines), "found": found}


def _day(iso) -> str:
    d = date.fromisoformat(str(iso)[:10])
    return f"{d.day} {d.strftime('%b')}" + ("" if abs(d - date.today()) < timedelta(days=300) else f" {d.year}")


def is_question(text: str) -> bool:
    return intent.fast_classify(text) == "ask" or text.strip().endswith("?")

