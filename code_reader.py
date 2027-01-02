"""
code_reader.py - Saves a simple small note with no model reading it.

The decider (gate.py) has already said what each sentence is; here code fills in the matching form: the day, the time, the repeat, a
person's lasting fact. It changes as little as it can, and it never guesses. Whenever something is left it can't place - a time word still
in the text, "she" with two people named, news mixed with a to-do - read() returns None and the note is read by a model instead
(note_reader.py). It gives exactly what extraction.extract_info gives, so what is saved, and the search chunk made from it, is the same
whoever did the reading.
"""

import re
from datetime import date
from typing import Optional

import date_utils
import people
import privacy

SURE = 0.6

_LEAD = re.compile(r"(?i)^(?:please\s+)?(?:i (?:need|have) to|need to|have to|i must|must|remind me to|remember to|don['’]?t forget to|to-?do\s*[:\-])\s+")
_DOING = (r"(?:send|call|pay|book|buy|get|ask|check|follow up|reply|finish|submit|renew|review|pick up|drop|print|transfer|update|inform|tell|email|order|schedule|"
          r"cancel|fix|clean|prepare|share|sign|file|bring|charge|take|complete|collect|return|message|meet|remind)")
_DAY_END = re.compile(r"(?i)\s*\b(?:by\s+)?(?:eod|cob|end of (?:the )?day|tonight|this evening)\b")
_PART_OF_DAY = re.compile(r"(?i)\s*\b(?:in the\s+)?(?:morning|afternoon|evening|night)\b")
# "The playlist for Tuesday morning spin": the day says which spin, not by when.
_DAY_OF_A_THING = re.compile(r"(?i)\bfor\s+(?:the\s+|next\s+|this\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day(?:['’]s)?(?:\s+(?:morning|afternoon|evening|night))?\s+(?!by|at|and)\w")
_URGENT = re.compile(r"(?i)[,.]?\s*\b(?:it['’]?s\s+)?(?:urgent(?:ly)?|asap|important)\b")
# Still there once the day and time were taken out: something about WHEN was not understood.
_WHEN_LEFT = re.compile(
    r"(?i)\b(?:weekend|month[- ]?end|(?:next|this|last) (?:month|year)|year|later|soon|while|when|once|if|unless|until|till|expires?|every|each|week|weeks|days?|months?|"
    r"(?:mon|tues|wednes|thurs|fri|satur|sun)days?|tomorrow|today|yesterday|tonight|noon|midnight|lunch ?time|january|february|march|april|june|july|august|september|"
    r"october|november|december)\b|\d\s*(?:am|pm)\b|\b\d{1,2}(?:st|nd|rd|th)\b|\b0\d{3}\b|\bend of\b|\s(?:the|a|an|of|by|at|in|for|to)$")
_FOR_A_MODEL = re.compile(
    r"(?i)^(?:buy|watch|read|try)\b"                                                     # may belong on a list (Groceries, Movies, Books)
    r"|\bremind(?:er)?\b(?! me to\b).*\b(?:before|at|on)\b|\b(?:before|earlier)\s*$|\b(?:minutes?|hours?) (?:before|earlier)\b"      # a reminder at another time
    r"|\b(?:no rush|low priority|high priority|top priority|birthday|anniversary|recommended|suggested)\b"
    r"|https?://|[\u0900-\u097F]|\b(?:hai|hain|kal|aaj|karna|karni|lana|lani|lena|leni|dena|deni|ko|aur|nahi|kya|mujhe|subah|shaam)\b")
# News about a person that may be a lasting fact as well.
_CHANGE = re.compile(r"(?i)\b(?:moving|moved|joined|joining|started|starts|new job|married|engaged|pregnant|quit|left|promoted|prefers?|likes?|loves?|hates?|allergic|"
                     r"birthday|lives|works|husband|wife|son|daughter)\b")
_NOT_ONLY_NEWS = re.compile(r"(?i)\b(?:need|needs|should|must|have to|will|remind|recommended|suggested|actually|tomorrow|next|instead)\b")
_THEY = re.compile(r"(?i)^(?:she|he)\b")
_NAME = r"(?P<name>[A-Z][a-z]+(?: [A-Z][a-z]+)?)"
_FACTS = [(kind, re.compile(pattern)) for kind, pattern in (
    ("lives_in", rf"^{_NAME} (?:lives|stays) in (?P<value>[A-Z][\w ]+)$"),
    ("company", rf"^{_NAME} works (?:at|for) (?P<value>[A-Z][\w& ]+?)(?: now)?$"),
    ("likes", rf"^{_NAME} (?:also )?(?:likes|loves)(?: to)? (?P<value>[\w' -]+)$"),
    ("diet", rf"^{_NAME} is (?P<value>allergic to [\w ]+|vegetarian|vegan)$"),
    ("relation", rf"^{_NAME} is (?P<value>my [\w ]+)$"))]


def _todos(sentence: str, day: date) -> Optional[list]:
    out = []
    if _DAY_OF_A_THING.search(sentence):
        return None
    for part in re.split(rf"(?i)\s+and\s+(?={_DOING}\b)", _LEAD.sub("", sentence)):
        urgent = bool(_URGENT.search(part))
        part = re.sub(r"(?i)\bby (?:the )?(end of (?:the )?(?:week|month))\b", r"\1", _URGENT.sub("", part))
        today = bool(_DAY_END.search(part))
        got = privacy.todo("I need to " + (_DAY_END.sub("", part) if today else part).strip(" .,"), day)
        if not got:
            return None
        words = re.sub(r"(?i)^i need to ", "", got["description"])
        if got["due_date"] or today:
            words = _PART_OF_DAY.sub("", words)
        words = re.sub(r"(?i)\s+(?:for|on|by|at|in|before|to|from)$", "", words.strip(" .,-")).strip(" .,-")
        if len(words) < 4 or _WHEN_LEFT.search(words) or date_utils.CALENDAR_DATE.search(words):
            return None
        out.append({"description": words[:1].upper() + words[1:], "due_date": got["due_date"] or (day.isoformat() if today else None), "due_time": got["due_time"],
                    "repeat": got["repeat"], "owner": "me", "priority": "high" if urgent else None, "list": None, "detail": None})
    return out


def _fact(sentence: str) -> Optional[tuple]:
    """(name, kind, value) of the few shapes a lasting fact is plainly said in."""
    for kind, shape in _FACTS:
        m = shape.match(sentence)
        if m and not _WHEN_LEFT.search(m["value"]) and not re.search(r"(?i)\b(?:and|but|because|since|so)\b", m["value"]):
            return m["name"], kind, re.sub(r"(?i)^my ", "", m["value"]).strip()
    return None


def read(text: str, look, day: date, known: list) -> Optional[tuple]:
    """(what extraction.extract_info gives, the people as a model would list them), or None: let a model read it."""
    stranger = look.names_someone and (not people.known_in_text(text, known) or people.names_left(text, known))
    if not look.sentences or stranger or _FOR_A_MODEL.search(text):
        return None
    picks = [p for _, p in look.sentences]
    if any(p.confidence < SURE or p.choice in ("waiting", "item") for p in picks):
        return None
    only_facts = all(p.choice == "person_fact" for p in picks)
    if look.mixed and not only_facts:
        return None
    named = people.known_in_text(text, known)
    todos, points, who = [], [], {}
    for i, (sentence, pick) in enumerate(look.sentences):
        if pick.choice == "todo":
            if (got := _todos(sentence, day)) is None:
                return None
            todos += got
            continue
        if _THEY.match(sentence) and (i or only_facts):
            names = named or list(who)
            if len(names) != 1:
                return None                 # "she", with nobody or two people it could be
            sentence = _THEY.sub(names[0], sentence, count=1)
        if pick.choice == "person_fact":
            if not (fact := _fact(sentence)):
                return None
            name, kind, value = fact
            person = who.setdefault(name, {"name": name, "involvement": "about", "relation": None, "facts": []})
            if kind == "relation":
                person["relation"] = value
            else:
                person["facts"].append({"type": kind, "about": "self", "value": value})
        elif _NOT_ONLY_NEWS.search(sentence) or _CHANGE.search(sentence) and (named or look.names_someone):
            return None
        points.append(sentence)
    found = list(who.values())
    if found:
        kept = {p["name"]: p for p in people.clean(found, text, known)}
        if any(len((kept.get(p["name"]) or {"facts": []})["facts"]) != len(p["facts"]) or p["relation"] and not (kept.get(p["name"]) or {}).get("relation") for p in found):
            return None                     # the checks on facts dropped one: not as plain as it looked
    group = {"initiative": look.space, "suggested_initiative": None if look.space else look.new_space, "section": None, "topics": [], "decisions": [], "concerns": [],
             "summary": "\n".join(f"- {_capital(p)}" for p in points), "follow_ups": todos}
    return {"keep_note": bool(points), "date_mentioned": None, "location": None, "groups": [group]}, found


def _capital(sentence: str) -> str:
    return sentence[:1].upper() + sentence[1:]
