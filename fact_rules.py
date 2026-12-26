"""
fact_rules.py - how each kind of fact about a person behaves when a new value arrives.

Facts about a person are not all alike, and one rule for all of them gives wrong answers (two employers, two birthdays, "has
two children" next to "has three children"). Every attribute belongs to exactly one of four kinds:

  FIXED      set once, changes only by correction: birthday, anniversary, where they are from.
             A different value later is NOT written over the old one; the user is asked ("update the birthday?").
  CURRENT    one true value at a time that changes with time: job, company, city, number of children, marital status, diet.
             A new value closes the old one (kept as history) and becomes the current one.
  SET        a growing list where many are true together: likes, hobbies, family members, education, anything else.
             A new item is added. An item is closed only when the note says so ("no longer plays golf") or states the
             opposite ("doesn't like tea" closes "likes tea").
  TEMPORARY  true for a while and then not: "on vacation till 4 January". Stored with its end date; after that day it
             is simply no longer current, and nothing has to run to expire it.

All four live in ONE table (person_fact): the kind only decides what happens when a row is written. Each row keeps when it
became true (valid_from), when it stopped (valid_to), the note it came from, and the note's date.
"""

import re
from datetime import date
from typing import Optional

FIXED, CURRENT, SET, TEMPORARY = "fixed", "current", "set", "temporary"

KINDS = {
    "birthday": FIXED, "anniversary": FIXED, "hometown": FIXED,
    "role": CURRENT, "company": CURRENT, "lives_in": CURRENT, "diet": CURRENT, "children": CURRENT, "marital": CURRENT,
    "likes": SET, "dislikes": SET, "hobby": SET, "education": SET, "family": SET, "other": SET,
    "away": TEMPORARY,
}

# Types the reading model may produce (birthday and anniversary have their own fields in what it returns).
MODEL_TYPES = ("role", "company", "likes", "dislikes", "hobby", "diet", "lives_in", "hometown", "family", "education",
               "children", "marital", "away", "other")
DATE_TYPES = ("birthday", "anniversary")
OPPOSITE = {"likes": "dislikes", "dislikes": "likes"}

MONTHS = ("january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november",
          "december")


def kind_of(attribute: str) -> str:
    return KINDS.get(attribute, SET)


# ---------------------------------------------------------------- day and month ("12 March")

def day_month_text(day: int, month: int) -> str:
    return f"{day} {MONTHS[month - 1].title()}"


def parse_day_month(text: str) -> Optional[tuple]:
    """(day, month) from "12 March", "March 12", "12 Mar 1990", "12/03" (day first) - or None."""
    t = (text or "").lower().replace(",", " ")
    for i, name in enumerate(MONTHS, 1):
        m = re.search(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?(?:{name}|{name[:3]})\b", t) or \
            re.search(rf"\b(?:{name}|{name[:3]})\s+(\d{{1,2}})(?:st|nd|rd|th)?\b", t)
        if m:
            return _valid(int(m.group(1)), i)
    m = re.search(r"\b(\d{1,2})[/.-](\d{1,2})\b", t)
    return _valid(int(m.group(1)), int(m.group(2))) if m else None


def _valid(day: int, month: int) -> Optional[tuple]:
    try:
        date(2028, month, day)   # 2028: a leap year, so 29 February passes
    except ValueError:
        return None
    return day, month


def next_occurrence(value: str, today: Optional[date] = None) -> Optional[str]:
    """The next time a yearly date ("12 March") comes round, as an ISO date; today counts."""
    parsed = parse_day_month(value)
    if not parsed:
        return None
    today = today or date.today()
    day, month = parsed
    for year in (today.year, today.year + 1):
        try:
            when = date(year, month, day)
        except ValueError:
            when = date(year, 2, 28)   # 29 February in an ordinary year
        if when >= today:
            return when.isoformat()
    return None


# ---------------------------------------------------------------- is it the same item?

_FILLER = set("a an the of in at to and or for with on her his their she he they has have had is are was likes like loves love "
              "enjoys enjoy prefers prefer plays play playing doing does do dislikes dislike hates hate into as from not no "
              "longer anymore more very really".split())


def _words(text: str) -> set:
    return {w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if w not in _FILLER}


def same_item(a: str, b: str) -> bool:
    """Two short phrases about the same thing: "drinking tea" and "tea"; "playing golf" and "golf"."""
    wa, wb = _words(a), _words(b)
    if not wa or not wb:
        return (a or "").strip().lower() == (b or "").strip().lower()
    return wa <= wb or wb <= wa
