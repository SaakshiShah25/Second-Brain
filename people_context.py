"""
people_context.py - what the answer model is shown about ONE person, chosen by the question.

Before: the same pack for every question - the last 20 facts of any kind and the latest 5 notes, whole. A note that
mentions two people brought the other person's details into this one's pack, and the answer to an older detail could
lose to five newer, unrelated notes.

Now (code only, no extra AI call):

  1. identity card - name, relation, role, company, first met, last noted. Always, it is tiny.
  2. safety net    - open to-dos that are overdue or due within a week, and key dates (a birthday...) in the next
                     30 days. Always, so something important is never missed because the question was about something else.
  3. the question's topic decides the lookups (topics()): "where does she work" reads work facts only; "what do I owe
     her" reads to-dos; "when did I last speak to her" reads the last-noted date; "tell me about her" or anything
     unclear reads everything, with caps.
  4. facts     - only the types the topic needs, current ones only (a new job replaced the old one when it was saved),
                 newest first, ranked by the question's own words when there are more than fit.
  5. notes     - searched with the question (the search index, filtered to this person's notes), best match first, and
                 cut down to the LINES THAT NAME THIS PERSON. In a note that involves someone else too, a line about
                 the other person is dropped; a note that involves only this person keeps its short key points.
                 A line saying something that has since changed ("lives in Mumbai", when Bangalore is saved now) is left out
                 unless the question asks about the past: only one value is ever true, and only that one is shown.
  6. enough?   - when the topic found nothing at all, one wider try: every fact type, and the latest notes through the
                 same line filter. Still nothing -> the pack says so, and the answer says "not saved".

Every cap is a constant below. The result is a plain dict (build) and a short text block (as_text).
"""

import re
from datetime import date, timedelta
from typing import Optional

import access
import date_utils
import db
import fact_rules
import people
import search_index

SOON_DAYS = 7                 # to-dos due within this many days always go in
DATES_AHEAD_DAYS = 30         # key dates this close always go in
FACTS_FOR_A_TOPIC = 8
FACTS_WHEN_BROAD = 12
TODOS_CAP = 8
SOON_CAP = 5
DATES_CAP = 6
NOTES_CAP = 5
NOTES_WHEN_FACTS_ANSWER = 2   # a topic question the facts already answer needs little from notes
LINES_PER_NOTE = 3
LINES_WHEN_SHOWN = 6            # the last conversation, read by the person themselves
LINE_CHARS = 240
SEARCH_K = 15

# topic -> (words that say it, the fact types that answer it)
_TOPICS = {
    "work": (r"work|works|working|job|role|company|employer|employed|profession|career|designation|title|office|business|startup",
             ("role", "company")),
    "likes": (r"like|likes|love|loves|prefer|prefers|favou?rite|enjoy|enjoys|hobby|hobbies|food|eat|eats|diet|vegetarian|vegan"
              r"|dislike|dislikes|hate|hates|interests?|gift",
              ("likes", "dislikes", "hobby", "diet")),
    "family": (r"family|wife|husband|spouse|partner|kids?|children|child|son|daughter|mom|mother|dad|father|brother|sister"
               r"|married|marital|single|siblings?|parents?",
               ("family", "children", "marital")),
    "away": (r"vacation|holiday|holidays|away|travell?ing|trip|out of office|unavailable",
             ("away",)),
    "place": (r"live|lives|living|city|town|hometown|based|stays?|located|address|where (?:is|are) \w+ from|from where",
              ("lives_in", "hometown")),
    "education": (r"study|studied|studies|degree|college|school|university|education|graduat\w*|alumni", ("education",)),
}
_HISTORY = re.compile(r"\b(?:before|used to|previously|earlier|formerly|former|ex-|back then|at that time|originally|"
                      r"in 20\d\d|last year|ago|no longer|stopped|quit|changed|history|past|then|moved from|left)\b", re.I)
_DATES = re.compile(r"\b(?:birthday|bday|b'day|anniversary|born|key dates?|dates?|upcoming|when is)\b", re.I)
_TODOS = re.compile(r"\b(?:owe|owes|owed|to-?dos?|tasks?|pending|promised|due|overdue|follow[- ]?ups?|remind\w*|need to|"
                    r"waiting on|open items?)\b", re.I)
_CONTACT = re.compile(r"\b(?:last (?:spoke|talked|met|heard|contact\w*|noted|time)|when did i (?:last )?(?:meet|talk|speak|call|"
                      r"see)|how long (?:since|ago)|last contact)\b", re.I)
_BROAD = re.compile(r"\b(?:tell me about|what do i know|who is|who's|brief me|everything|summary|summari[sz]e|catch me up|"
                    r"background)\b", re.I)

_STOP = set("""a an the of in on at to for and or is are was were be been do does did what whats which who whom whose when where
how why my me i you your he she him her his hers they them their it its this that these those about with from as by not
no yes any some tell know remember have has had can could would should will just please also more most very really
""".split())


def topics(question: str) -> set:
    """What the question is about: a subset of work / likes / family / place / education / dates / todos / contact, or
    {"broad"} when it asks for everything or the wording says nothing specific."""
    q = question or ""
    found = {name for name, (pattern, _types) in _TOPICS.items() if re.search(rf"\b(?:{pattern})\b", q, re.I)}
    if _DATES.search(q):
        found.add("dates")
    if _TODOS.search(q):
        found.add("todos")
    if _CONTACT.search(q):
        found.add("contact")
    if _BROAD.search(q) or not found:
        return {"broad"}
    return found


def _words(text: str) -> set:
    return {w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if len(w) > 2 and w not in _STOP}


def _overlap(text: str, wanted: set) -> int:
    return len(_words(text) & wanted)


def _types_for(topic_set: set) -> Optional[set]:
    """The fact types a topic set needs; None = every type."""
    if "broad" in topic_set:
        return None
    types = set()
    for name in topic_set:
        types |= set(_TOPICS.get(name, (None, ()))[1])
    return types or None


# ---------------------------------------------------------------- lines that name the person

_SENTENCES = re.compile(r"(?<=[.!?])\s+|\n+")


def _clean_line(line: str) -> str:
    return re.sub(r"^[\s\-*•]+", "", " ".join((line or "").split()))[:LINE_CHARS]


def _lines_of(note: dict) -> list:
    """The note's own sentences and its distilled points, de-duplicated, in order."""
    raw = [s for s in _SENTENCES.split(note.get("raw_text") or "") if s.strip()]
    points = [p for p in _SENTENCES.split(note.get("summary") or "") if p.strip()]
    extra = [*(note.get("decisions") or []), *(note.get("concerns") or [])]
    out, seen = [], set()
    for line in [*points, *extra, *raw]:
        line = _clean_line(str(line))
        if len(line) > 2 and line.lower() not in seen:
            seen.add(line.lower())
            out.append(line)
    return out


def said_once(lines: list, names: str = "") -> list:
    """Without the lines that repeat what the ones before them say. The note's summary comes first (_lines_of), so what is left of
    the person's own sentences is only what the summary doesn't have: "I met Abhishek today, he is the lead of Java at IBM" goes
    when the summary says "Met Abhishek, lead of Java at IBM". `names` are in every line, so they show nothing."""
    out, told, numbers, names = [], set(), set(), {w[:5] for w in _words(names)}
    for line in lines:
        words = {w[:5] for w in _words(line)} - _EMPTY - names  # "completing" and "complete" are one word here
        new_numbers = set(re.findall(r"\d+", line)) - numbers            # an amount or a date nobody said yet is always kept
        if words and not new_numbers and len(words & told) * 2 > len(words):
            continue
        told |= words
        numbers |= new_numbers
        out.append(line)
    return out


_EMPTY = {"today", "yeste", "tomor", "also", "said", "told", "she", "his", "her", "him", "they", "that", "this"}


def note_lines(note: dict, person: dict, others: list, sole: bool, wanted: set, gist: bool = False) -> list:
    """The lines of one note that are about `person`. In a note that involves only them, every short key point is theirs;
    in a note that involves other people too, only a line that names this person (and not only someone else) is kept."""
    mine = people._surfaces(person)
    theirs = [s for o in others for s in people._surfaces(o)]
    keep = []
    for line in _lines_of(note):
        names_me = any(people.appears(line, s) for s in mine)
        names_other = any(people.appears(line, s) for s in theirs)
        if sole or names_me:
            if names_other and not names_me:
                continue
            keep.append(line)
    keep.sort(key=lambda l: -_overlap(l, wanted))     # stable: the note's own order breaks ties
    by = note.get("added_by_name")                    # someone the space is shared with: their "I" is not the user's
    keep = said_once(keep, " ".join([*mine, *theirs]))[:LINES_WHEN_SHOWN] if gist else keep[:LINES_PER_NOTE]
    return [f"{by} wrote: {line}" if by else line for line in keep]


# ---------------------------------------------------------------- what is no longer true

# How a note says each thing that has only one value at a time. (Children, diet and marital status are recognised by their old value.)
_WHEN_WORDS = r"(?!\s*(?:\d+\w*|(?:mon|tues|wednes|thurs|fri|satur|sun)day|mon|tue|wed|thu|fri|sat|sun|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|next|the|a|an|this|that|later|tomorrow)\b)"
_SAYS = {
    "lives_in": re.compile(r"\b(?:lives?|lived|living|stays?|staying|based|settled|residing|resides)\b(?:\s+\w+){0,2}?\s+(?:in|near)\b|"
                           r"\b(?:moved|moving|moves|shifted|shifting|shifts|relocated|relocating)\s+(?:(?:back|home|base|house)\s+)?(?:to|in)\b" + _WHEN_WORDS +
                           r"|\bmein (?:reh|rah)\w+", re.I),
    "company": re.compile(r"\b(?:works?|worked|working|employed)\s+(?:at|for)\b|\bjoined\b(?!\s+(?:the|us|me|our|a|an|in|late|from|by|on)\b)", re.I),
    "role": re.compile(r"\b(?:works?|worked|working|promoted|job)\s+as\b", re.I),
}


def _mentions(line: str, value: str) -> bool:
    big = [w for w in re.findall(r"\w+", (value or "").lower()) if len(w) > 3] or re.findall(r"\w+", (value or "").lower())
    said = set(re.findall(r"\w+", line.lower()))
    return any(w in said for w in big)


def outdated(line: str, noted_on: Optional[str], facts: list, history: list) -> bool:
    """A line of a note about someone that says something since replaced. `facts` / `history`: people.profile()'s rows. A note
    newer than the saved value is never outdated: it may be the news itself."""
    for f in facts:
        if fact_rules.kind_of(f["type"]) != fact_rules.CURRENT or not f.get("own") or _mentions(line, f["value"]):
            continue
        if noted_on and f.get("noted_on") and str(noted_on)[:10] > str(f["noted_on"])[:10]:
            continue
        says = _SAYS.get(f["type"])
        if (says and says.search(line)) or any(h["type"] == f["type"] and h.get("own") and _mentions(line, h["value"]) for h in history):
            return True
    return False


def without_outdated(text: str, noted_on: Optional[str], person: dict, others: list, facts: list, history: list) -> str:
    """The same for a whole passage (a search result): its sentences, minus the ones about this person that are outdated."""
    theirs = [s for o in others for s in people._surfaces(o)]
    mine = people._surfaces(person)
    keep = []
    for line in text.split("\n"):
        parts = [p for p in re.split(r"(?<=[.!?])\s+", line)
                 if not (outdated(p, noted_on, facts, history) and (any(people.appears(p, s) for s in mine) or not any(people.appears(p, s) for s in theirs)))]
        if parts or not line.strip():
            keep.append(" ".join(parts))
    return "\n".join(keep)


# ---------------------------------------------------------------- the pieces

def wants_history(question: str) -> bool:
    """The question asks about the past ("where did she work before", "did he used to ..."), so facts that stopped being
    true are worth showing - dated, and apart from the current ones. Otherwise they stay out of the way."""
    return bool(_HISTORY.search(question or ""))


def _facts(profile: dict, types: Optional[set], wanted: set, cap: int, key: str = "facts") -> list:
    rows = [f for f in profile[key] if f["type"] not in fact_rules.DATE_TYPES   # dates are shown as dates
            and (types is None or f["type"] in types)]
    rows.sort(key=lambda f: (f.get("noted_on") or "", f["id"]), reverse=True)           # newest first
    if len(rows) > cap and wanted:
        rows.sort(key=lambda f: -_overlap(f["text"], wanted))                           # then the question's words (stable)
    return rows[:cap]


def _todos(profile: dict, today: str, cap: int) -> list:
    rows = [t for t in profile["tasks"] if t.get("status") == "open"]
    rows.sort(key=lambda t: (t.get("due_date") is None, t.get("due_date") or ""))        # overdue/soonest first, undated last
    return [{"id": t["id"], "description": t["description"], "due": t.get("due_date"),
             "overdue": bool(t.get("due_date") and t["due_date"] < today), "initiative_id": t.get("initiative_id"),
             "in_list": bool(t.get("list_id"))} for t in rows[:cap]]


def _due_soon(todos_all: list, today: str, horizon: str) -> list:
    return [t for t in todos_all if t["due"] and t["due"] <= horizon][:SOON_CAP]


def _dates(profile: dict, today: str, horizon: Optional[str]) -> list:
    rows = [d for d in profile["dates"] if d.get("date") and (horizon is None or today <= d["date"] <= horizon)]
    rows.sort(key=lambda d: d["date"])
    return rows[:DATES_CAP]


def yearly(d: dict) -> str:
    """A birthday or anniversary for an AI. Given only the date it next falls on, a model once worked out an age from that year."""
    day = date.fromisoformat(str(d["date"])[:10])
    return f"{d['description']}: every year on {day.day} {day:%B}, next on {day.isoformat()} (not the year it began: no age can be told from it)"


def _ranked_note_ids(user_id: str, question: str, person_id: int, allowed: set) -> list:
    """This person's notes, best match for the question first (the search index, filtered to their notes)."""
    try:
        hits = search_index.search(user_id, question, kinds=["note"], k=SEARCH_K, person_id=person_id)
    except Exception as e:  # noqa: BLE001 - search being down must not stop the answer
        print(f"[warn] person notes search failed: {e}")
        hits = []
    ids = []
    for h in hits:
        if h["entity_id"] in allowed and h["entity_id"] not in ids:
            ids.append(h["entity_id"])
    return ids


def _notes(user_id: str, question: str, profile: dict, wanted: set, cap: int, ranked: bool, all_links: dict,
           known: dict, as_written: bool = False, gist: bool = False) -> list:
    person = profile["person"]
    by_id = {n["id"]: n for n in profile["notes"]}                                       # newest first
    order = _ranked_note_ids(user_id, question, person["id"], set(by_id)) if ranked else []
    if not ranked:
        order = list(by_id)                                                              # recency, for the wider try
    out, seen = [], set()
    for nid in order:
        note = by_id[nid]
        who = all_links.get(nid, {person["id"]})
        others = [known[i] for i in who if i != person["id"] and i in known]
        lines = [l for l in note_lines(note, person, others, sole=not others, wanted=wanted, gist=gist) if l.lower() not in seen
                 and (as_written or not outdated(l, note.get("date"), profile["facts"], profile["history"]))]
        if not lines:
            continue
        seen.update(l.lower() for l in lines)
        out.append({"id": nid, "date": note.get("date"), "initiative_id": note.get("initiative_id"), "lines": lines})
        if len(out) >= cap:
            break
    return out


def who_is_where(user_id: str) -> tuple:
    """(everybody by id, who is in which note): what recent_notes needs besides the profile. Apart, so that it can be read at the same time."""
    with access.Pool(max_workers=2) as pool:
        everyone, links = pool.submit(db.get_people, user_id), pool.submit(db.get_note_links, user_id)
    all_links: dict = {}
    for note_id, who in links.result():
        all_links.setdefault(note_id, set()).add(who)
    return {p["id"]: p for p in everyone.result()}, all_links


def recent_notes(user_id: str, profile: dict, cap: int = 3, as_written: bool = False, gist: bool = False, where: Optional[tuple] = None) -> list:
    """The person's newest notes, newest first, as the lines that are about them - what "last conversation" and the
    before-you-meet brief read (people_brief.py). Not ranked by any question: recency is the point. `as_written`: the
    note is being shown, not answered from, so nothing is left out of it. `gist`: its summary, plus
    only those of the person's own sentences that say something more (said_once)."""
    known, all_links = where or who_is_where(user_id)
    return _notes(user_id, "", profile, set(), cap, False, all_links, known, as_written, gist)


# ---------------------------------------------------------------- the pack

def build(user_id: str, question: str, person_id: int, today: Optional[date] = None) -> Optional[dict]:
    """The question-shaped pack for one person, or None when they don't exist."""
    profile = people.profile(user_id, person_id)
    if not profile:
        return None
    today = today or date_utils.users_today()
    iso = today.isoformat()
    topic_set = topics(question)
    past = wants_history(question)
    broad = "broad" in topic_set
    wanted = _words(question) - _words(profile["person"]["name"])
    types = _types_for(topic_set)

    known = {p["id"]: p for p in db.get_people(user_id)}
    all_links: dict = {}
    for note_id, who in db.get_note_links(user_id):
        all_links.setdefault(note_id, set()).add(who)

    todos_all = _todos(profile, iso, 50)
    soon = _due_soon(todos_all, iso, (today + timedelta(days=SOON_DAYS)).isoformat())
    wants_todos = broad or "todos" in topic_set
    wants_dates = broad or "dates" in topic_set

    # a topic that is only about to-dos, dates or the last contact needs no facts
    facts = _facts(profile, types, wanted, FACTS_WHEN_BROAD if broad else FACTS_FOR_A_TOPIC) if (broad or types) else []
    note_cap = NOTES_CAP
    if not broad and facts and not ({"todos", "dates", "contact"} & topic_set):
        note_cap = NOTES_WHEN_FACTS_ANSWER
    if topic_set == {"contact"}:
        note_cap = 1
    # "when did I last speak to her" is the newest note, not the best match; every other question searches
    notes = _notes(user_id, question, profile, wanted, note_cap, topic_set != {"contact"}, all_links, known, past)

    if not broad and not facts and topic_set != {"contact"}:
        # nothing the topic names was saved: a note counts only if one of its lines shares words with the question
        notes = [n for n in notes if any(_overlap(l, wanted) for l in n["lines"])]

    widened = False
    found_something = bool(facts or notes or (wants_todos and todos_all) or (wants_dates and profile["dates"]))
    if not found_something and not broad:
        widened = True
        facts = _facts(profile, None, wanted, FACTS_WHEN_BROAD)
        notes = _notes(user_id, question, profile, wanted, NOTES_CAP, False, all_links, known, past)

    history = []
    if past and not ({"todos", "dates", "contact"} & topic_set):
        history = _facts(profile, types, wanted, FACTS_FOR_A_TOPIC, key="history")
    todos = todos_all[:TODOS_CAP] if (wants_todos or widened) else []
    shown = {t["id"] for t in todos}
    todos += [t for t in soon if t["id"] not in shown]                                   # the safety net
    dates = _dates(profile, iso, None if wants_dates else (today + timedelta(days=DATES_AHEAD_DAYS)).isoformat())

    p = profile["person"]
    return {
        "person": {"id": p["id"], "name": p["name"], "aliases": p.get("aliases") or [], "relation": p.get("relation") or "",
                   "role": p.get("role") or "", "company": p.get("company") or "", "first_met": p.get("first_met_date"),
                   "last_noted": profile["last_noted"]},
        "topics": sorted(topic_set), "widened": widened,
        "facts": facts, "history": history, "dates": dates, "todos": todos, "notes": notes,
        "now": profile["facts"], "replaced": profile["history"],                         # everything, for reading other notes by
        "empty": not (facts or history or dates or todos or notes),
    }


def as_text(pack: dict) -> str:
    """The pack as a short text block for the answer model."""
    p = pack["person"]
    lines = [f"Name: {p['name']}"]
    for label, key in (("Also called", "aliases"), ("Relation", "relation"), ("Role", "role"), ("Company", "company"),
                       ("First met", "first_met"), ("Last noted", "last_noted")):
        value = ", ".join(p[key]) if key == "aliases" else p.get(key)
        if value:
            lines.append(f"{label}: {value}")
    if pack["facts"]:
        lines.append("Known: " + "; ".join(f"{f['text']} (noted {f['noted_on']})" if f.get("noted_on") else f["text"]
                                            for f in pack["facts"]))
    if pack.get("history"):
        lines.append("Earlier, no longer true: " + "; ".join(
            f"{f['text']}" + (f" (until {f['until']})" if f.get("until") else "") for f in pack["history"]))
    if pack["dates"]:
        lines.append("Key dates: " + "; ".join(yearly(d) for d in pack["dates"]))
    if pack["todos"]:
        lines.append("Open to-dos involving them: " + "; ".join(
            t["description"] + (f" (due {t['due']}{', overdue' if t['overdue'] else ''})" if t["due"] else "")
            for t in pack["todos"]))
    for n in pack["notes"]:
        lines.append(f"From a note of {n['date'] or 'an unknown date'} (note:{n['id']}): " + " | ".join(n["lines"]))
    if pack["empty"]:
        lines.append("Nothing more is saved about them yet.")
    return "\n".join(lines)
