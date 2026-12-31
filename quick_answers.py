"""
quick_answers.py - questions answered without any AI: "When is maasi's birthday?", "Where does Rohan work?", "What's overdue?",
"What's on my grocery list?". In English, Hinglish or Hindi.

It only speaks when it is sure. The question has to be ONE known shape, about someone (or some list) that is saved, with a
saved answer - and no word may be left over that it did not understand ("When is Mom's birthday PARTY?" is not for here).
Anything else returns None and goes to search and the writer (agent.py). A wrong guess here costs a correct answer, so when
in doubt it stays quiet.
"""

import re
from datetime import date, timedelta
from typing import Optional

import date_utils
import db
import documents
import fact_rules
import kinship
import links
import lookups
import people
import text_utils
import wording

# attribute -> (words that ask for it, fact types, how it is said in English, in Hindi)
_ASKED = {
    "birthday": (r"birthdays?|bday|b'day|born|janamdin|janmdin|जन्मदिन", ("birthday",), "{who}'s birthday is {v}.", "{who} ka birthday {v} ko hai."),
    "anniversary": (r"anniversary|saalgirah|सालगिरह", ("anniversary",), "{who}'s anniversary is {v}.", "{who} ki anniversary {v} ko hai."),
    "lives_in": (r"lives?|living|stays?|based|rehta|rehti|rehte|रहता|रहती|रहते", ("lives_in",), "{who} lives in {v}.", "{who} {v} mein rehte hain."),
    "hometown": (r"hometown|native place", ("hometown",), "{who} is from {v}.", "{who} {v} se hain."),
    "company": (r"works?|working|company|employer|employed", ("company",), "{who} works at {v}.", "{who} {v} mein kaam karte hain."),
    "role": (r"job|role|profession|occupation|designation|living|karta|karti|करता|करती", ("role",), "{who} is a {v}.", "{who} {v} hain."),
}
_HINDI = re.compile(r"[\u0900-\u097F]|\b(?:hai|hain|kab|kahan|kaha|kya|kaun|ka|ki|mera|meri|karta|karti|rehta|rehti|karna)\b", re.I)


def _said(iso: str, today: date) -> str:
    d = date.fromisoformat(str(iso)[:10])
    away = (d - today).days
    near = {0: "today", 1: "tomorrow", -1: "yesterday"}.get(away)
    return near or (d.strftime("%A") + f", {d.day} {d.strftime('%B')}" if 0 < away < 7 else f"{d.day} {d.strftime('%B')}"
                    + (f" {d.year}" if d.year != today.year else ""))


class _Reader:
    """The user's people and facts, read once for a question."""

    def __init__(self, user_id: str, known: Optional[list] = None):
        self.user_id = user_id
        self.known = known if known is not None else (db.get_people(user_id) if db.people_supported() else [])
        self._facts = None
        self._family = None

    @property
    def facts(self) -> list:
        if self._facts is None:
            self._facts = people.one_of_each(db.get_facts(self.user_id))[0] if self.known else []
        return self._facts

    @property
    def family(self) -> kinship.Family:
        if self._family is None:
            self._family = kinship.Family(self.known, self.facts)
        return self._family


def who_is_meant(reader: _Reader, question: str) -> tuple:
    """([{"person", "name", "words", "via", "fact", "guess"}], what is left of the question without them). By name, by family
    word, by what they are to the user ("my manager"), or - only when none of these is there - by a name with a typing slip in it."""
    rest, out = question, []
    family = reader.family.find(question)
    for hit in family:
        out.append({**hit, "guess": False})
        for w in hit["words"].split():
            rest = re.sub(rf"(?<!\w){re.escape(w)}(?:['’]?s)?(?!\w)", " ", rest, flags=re.I)
    named_ids = {h["person"]["id"] for h in out if h["person"]}
    starts = {(h["via"] or {}).get("id") for h in out}
    for person in people.named_in_question(rest, reader.known):
        if person["id"] not in named_ids and person["id"] not in starts:
            out.append({"person": person, "name": person["name"], "words": person["name"], "via": None, "fact": None, "guess": False})
    taken = {(h["person"] or h["via"] or {}).get("id") for h in out}
    for words, person in people.by_relation(rest, reader.known):       # "my manager", "our client"
        if person["id"] not in taken:
            out.append({"person": person, "name": person["name"], "words": words, "via": None, "fact": None, "guess": False})
    for h in out:
        rest = re.sub(rf"(?<!\w){re.escape(h['words'])}(?:['’]?s)?(?!\w)", " ", rest, flags=re.I)
    if out:        # longest first: "Priya Shah" goes before the "Priya" of someone else
        for surface in sorted({x for p in reader.known for x in people._surfaces(p)}, key=len, reverse=True):
            rest = re.sub(rf"(?<!\w){re.escape(surface)}(?:['’]?s)?(?!\w)", " ", rest, flags=re.I)
    if not out:
        for word, person in close_names(rest, reader.known):
            out.append({"person": person, "name": person["name"], "words": word, "via": None, "fact": None, "guess": True})
            rest = re.sub(rf"(?<!\w){re.escape(word)}(?:['’]?s)?(?!\w)", " ", rest, flags=re.I)
    return out, rest


def close_names(text: str, known: list) -> list:
    """[(the word written, the person probably meant)] - "vikrm" for Vikram, "रोहन" for Rohan. Only for QUESTIONS, where a wrong
    guess is seen at once (the answer names the person); saving never guesses."""
    out = []
    firsts = {}
    for p in known:
        for n in [p["name"], *(p.get("aliases") or [])]:
            for part in people.name_key(n).split():
                firsts.setdefault(part, []).append(p)
    for raw in re.findall(r"[A-Za-z]+|[\u0900-\u097F]+", text):
        word = wording.latin(raw) if raw[0] >= "\u0900" else raw.lower()
        if len(word) < 4 or word in wording.SMALL or word in people._COMMON_CAPITALS or word in wording.CANONICAL:
            continue
        near = [word] if word in firsts else wording.closest(word, firsts) or wording.closest(word.rstrip("s"), firsts)
        meant = {p["id"]: p for n in near for p in firsts[n]}
        if len(meant) == 1 and not any(p["id"] in meant for _w, p in out):
            out.append((raw, next(iter(meant.values()))))
    return out


def _left_over(rest: str, *understood: str) -> list:
    for pattern in understood:
        rest = re.sub(rf"(?<!\w)(?:{pattern})(?!\w)", " ", rest, flags=re.I)
    return [w for w in re.findall(r"[a-z']+|[\u0900-\u097F]+|\d+", rest.lower().replace("’", "'")) if w.strip("'") and w.strip("'") not in wording.SMALL
            and w.replace("'s", "") not in wording.SMALL]


def _source(kind: str, row_id: int, title: str, when=None, space_id=None, in_list=False) -> dict:
    return {"ref": f"{kind}:{row_id}", "kind": kind, "id": row_id, "title": title, "date": when, "space_id": space_id, "in_list": in_list}


def _because(hit: dict, fact: Optional[dict]) -> dict:
    """How the answer was reached, for "why do you say that?": maasi -> Meera Desai -> birthday, from your note of 12 Dec."""
    steps = [hit["words"]] if hit["words"].lower() != hit["name"].lower() else []
    if hit["via"]:
        steps.append(hit["via"]["name"])
    steps.append(hit["name"])
    return {"steps": steps, "noted_on": (fact or {}).get("observed_on"),
            "note_id": fact.get("source_id") if fact and fact.get("source_type") == "interaction" else None}


def _about_person(reader: _Reader, question: str) -> Optional[dict]:
    if not reader.known:
        return None
    hits, rest = who_is_meant(reader, question)
    if not hits or len(hits) > 3:
        return None
    hindi = bool(_HINDI.search(question))

    # "Who is my maasi?", "What is my bhabhi's name?"
    if re.search(r"\bwho\b|\bname\b|\bkaun\b|naam|कौन|नाम", question, re.I) and not _left_over(rest, "naam"):
        if any(h["words"].lower() == h["name"].lower() or h["guess"] for h in hits):
            return None            # "Who is Rohan?" deserves more than his name
        parts = [f"**{h['name']}**" for h in hits]
        h = hits[0]
        words = re.sub(r"\s+(?=(?:%s)$)" % "|".join(map(re.escape, h["words"].split()[1:] or ["-"])), "'s ", h["words"])
        answer = f"Your {words}: {', '.join(parts)}." if h["words"].split()[0].lower() in kinship.WORDS else f"{', '.join(parts)}."
        if h["fact"]:
            answer = f"**{h['name']}** ({people.fact_text(h['fact'])}, saved about {h['via']['name']})."
        sources = [_source("person", (h["person"] or h["via"])["id"], (h["person"] or h["via"])["name"]) for h in hits]
        return {"answer": answer, "sources": sources, "why": _because(h, h["fact"])}

    asked = None
    place = re.search(r"\bwhere\b|\b(?:kahan|kaha|kidhar)\b|कहाँ|कहां", question, re.I)
    if place and re.search(r"\bwork|\bkaam\b|काम", question, re.I) and not _left_over(rest, r"works?|working|does|do|kaam|काम|karta|karti|करता|करती"):
        asked = (*_ASKED["company"][1:], "company")          # "kahan kaam karta hai" is where, not what
    for name, (pattern, types, en, hi) in _ASKED.items():
        if not asked and re.search(rf"(?<!\w)(?:{pattern})(?!\w)", question, re.I) and not _left_over(rest, pattern, "does|do|kaam|काम|time"):
            asked = (types, en, hi, name)
            break
    if not asked and re.search(r"\bwhat (?:does|do)\b.*\bdo\s*\??$|kya kar(?:ta|ti|te) hai", question, re.I) and not _left_over(rest):
        asked = (("role",), *_ASKED["role"][2:], "role")
    if not asked or people_history(question):
        return None
    types, en, hi, name = asked
    if name == "lives_in" and re.search(r"\bfor a living\b", question, re.I):
        types, en, hi = ("role",), *_ASKED["role"][2:]
    said, sources, first = [], [], None
    for h in hits:
        if not h["person"]:
            continue
        fact = next((f for f in reversed(reader.facts) if f["person_id"] == h["person"]["id"] and f["attribute"] in types
                     and (f.get("subject") or "self") == "self"), None)
        if not fact:
            continue
        value = re.sub(r"^(?:works at|lives in|from)\s+", "", str(fact["value"]), flags=re.I)
        if types == ("role",) and value[:1].lower() in "aeiou":
            en = en.replace(" is a ", " is an ")
        who = h["name"] if h["guess"] or len(hits) > 1 or h["words"].split()[0].lower() not in kinship.WORDS or h["name"].lower() == h["words"].lower() \
            else f"{h['name']} ({h['words']})"
        line = (hi if hindi else en).format(who=f"**{who}**", v=f"**{value[:1].lower() + value[1:] if types == ('role',) else value}**")
        when = fact_rules.next_occurrence(value, date_utils.users_today()) if types[0] in fact_rules.DATE_TYPES else None
        if when:
            away = (date.fromisoformat(when) - date_utils.users_today()).days
            if away <= 30:
                line += " That's today!" if away == 0 else " That's tomorrow." if away == 1 else f" That's in {away} days."
        said.append(line)
        sources.append(_source("person", h["person"]["id"], h["person"]["name"]))
        if first is None:
            first = _because(h, fact)
            if first["note_id"]:
                sources.append(_source("note", first["note_id"], f"Note · {first['noted_on']}", first["noted_on"]))
    if not said:
        return None                # not a saved fact: a note may still say it
    if len(hits) > len(said) and len(said) == 1:
        others = [h["name"] for h in hits if h["name"] not in {s["title"] for s in sources}]
        if others:
            said.append(f"(For {' and '.join(others)}, that isn't saved.)")
    return {"answer": " ".join(said), "sources": sources, "why": first}


def about_one(user_id: str, person: dict, question: str) -> Optional[dict]:
    """The same for a question asked on one person's page, where "she" and "their" can only mean them. None: ask the model."""
    name = person["name"]
    asked = " ".join((question or "").split())
    if not asked or len(asked) > 160 or re.search(r"\b(?:my|our|i|we)\b", asked, re.I):
        return None
    if not people.named_in_question(asked, [person]):
        asked = re.sub(r"\b(?:his|their)\b|\bher\b(?=\s+\w)", f"{name}'s", asked, flags=re.I)
        asked = re.sub(r"\b(?:she|he|they|him|her|them)\b", name, asked, flags=re.I)
    try:
        return _about_person(_Reader(user_id, [person]), asked)
    except Exception as e:  # noqa: BLE001 - a shortcut
        print(f"[warn] quick answer about a person failed: {type(e).__name__}: {e}")
        return None


def people_history(question: str) -> bool:
    import people_context

    return people_context.wants_history(question)


# ---------------------------------------------------------------- to-dos and lists

_OVERDUE = re.compile(r"\boverdue\b|\bpast due\b|\bwhat (?:did|have) i miss(?:ed)?\b", re.I)
_WANTS_TODOS = re.compile(r"\b(?:what|anything|show|list|which|kya)\b.*\b(?:to[- ]?dos?|tasks?|due|pending|(?:have|need|supposed) to do|karna|left to do|on my plate)\b|"
                          r"^(?:my )?(?:to[- ]?dos?|tasks?)\b|\bbaaki\b|\bbaki\b", re.I)
_TODO_WORDS = (r"to[- ]?dos?|tasks?|due|pending|overdue|past due|do|need|needs|supposed|karna|left|plate|baaki|baki|anything|list|up|coming|open|get|got|done|"
               r"missed|miss|still|things?|everything|something|finish|complete|must|should|priorit(?:y|ies)|important|urgent|focus|attention|take care|wants?|next|first|now|start")
_MINE = re.compile(r"\b(?:i|my|me|mujhe|mera|mere|meri)\b|\b(?:on|up|due|priorit\w+|important|urgent|coming|pending|anything|karna)\b", re.I)
_NOT_WHAT = re.compile(r"^\s*(?:who|whose|whom|where|when|why|how|kaun|kahan|kab)\b", re.I)


def _line(t: dict, today: date) -> str:
    due = f" - {'was due' if t['due_date'] < today.isoformat() else 'due'} {_said(t['due_date'], today)}" if t.get("due_date") else ""
    if due and t.get("due_time"):
        due += f" at {str(t['due_time'])[:5]}"
    return f"- {t['description']}{due}"


def _todos(user_id: str, question: str, space_id: Optional[int] = None) -> Optional[dict]:
    today = date_utils.users_today()
    overdue, due = bool(_OVERDUE.search(question)), lookups.due(question, today)
    plain = overdue or bool(_WANTS_TODOS.search(question))
    if not plain and not (due and _MINE.search(question) and not _NOT_WHAT.search(question)):
        return None
    if _left_over(question.replace(due.words, " ") if due else question, _TODO_WORDS):
        return None                # "for work", "with Priya": narrower than this knows how to be
    rows = [t for t in db.get_all_tasks_with_context(user_id, "open") if not t.get("list_id") and t.get("repeat") != "yearly" and not t.get("assignee")
            and (space_id is None or space_id == t.get("initiative_id"))]
    late = sorted((t for t in rows if t.get("due_date") and t["due_date"] < today.isoformat()), key=lambda t: t["due_date"], reverse=True)    # the newest first
    if overdue:
        parts, none = [("Overdue", late, 12)], "Nothing is overdue."
    elif due:
        first, last = max(due.first, today).isoformat() if due.last >= today else due.first.isoformat(), due.last.isoformat()
        now = [t for t in rows if t.get("due_date") and first <= t["due_date"] <= last]
        parts, none = [(f"To do {due.said}", now, 12)], f"Nothing is due {due.said}."
        if due.first <= today <= due.last:
            parts.append(("Overdue", late, 6))
        if not plain and not now:
            return None            # "what do I have on Friday?": no to-do, but a note may say something
    else:
        parts, none = [("Still to do", rows, 12)], "Nothing left to do."
    out = [] if parts[0][1] or not any(p[1] for p in parts) else [none]      # nothing today, but something is late: both are said
    for title, picked, most in parts:
        if picked:
            lines = [_line(t, today) for t in picked[:most]] + ([f"- and {len(picked) - most} more, on the to-do page"] if len(picked) > most else [])
            out.append(f"**{title}**\n" + "\n".join(lines))
    shown = [t for _title, picked, most in parts for t in picked[:most]]
    return {"answer": "\n\n".join(out) or none, "why": None,
            "sources": [_source("task", t["id"], t["description"][:60], t.get("due_date"), t.get("initiative_id")) for t in shown[:8]]}


_LIST_WORDS = r"list|lists|watch|read|buy|see|get|want|wanted|need|on|items?|things|add|added|which|should"


def _a_list(user_id: str, question: str) -> Optional[dict]:
    if not re.search(r"^\s*(?:what|whats|which|show|open|see|my|list|kya|do i)\b|\blist\b", question.replace("'", "").replace("’", ""), re.I) or len(question) > 90:
        return None
    asked = {wording.canonical(w) for w in wording.words(question)}
    for lst in db.get_lists(user_id):
        name = {wording.canonical(w) for w in wording.words(text_utils.list_key(lst["name"]) or lst["name"])} - {"list"}
        if not name or not name <= asked:
            continue
        rest = " ".join(w for w in wording.words(question) if wording.canonical(w) not in name)
        if _left_over(rest, _LIST_WORDS):
            return None
        rows = [t for t in db.get_all_tasks_with_context(user_id, "open") if t.get("list_id") == lst["id"]]
        if not rows:
            return {"answer": f"Your **{lst['name']}** list is empty.", "sources": [], "why": None}
        lines = [f"- {t['description']}" + (f" ({t['detail']})" if t.get("detail") else "") for t in rows[:20]]
        if len(rows) > 20:
            lines.append(f"- and {len(rows) - 20} more")
        return {"answer": f"**{lst.get('emoji') or ''} {lst['name']}**".replace("** ", "**") + "\n" + "\n".join(lines), "why": None,
                "sources": [_source("task", t["id"], t["description"][:60], None, t.get("initiative_id"), True) for t in rows[:8]]}
    return None


def answer(user_id: str, question: str, known: Optional[list] = None, space_id: Optional[int] = None) -> Optional[dict]:
    """{"answer", "sources", "why"} without any AI, or None. `space_id`: asked inside a space, so "what's overdue?" is about it."""
    question = " ".join((question or "").split())
    if not question or len(question) > 160:
        return None
    for attempt in (lambda: documents.answer_expiry(user_id, question), lambda: links.suggest(user_id, question), lambda: _about_person(_Reader(user_id, known), question), lambda: _todos(user_id, question, space_id),
                    lambda: _a_list(user_id, question)):
        try:
            found = attempt()
        except Exception as e:  # noqa: BLE001 - this is a shortcut: when it trips, the ordinary way answers
            print(f"[warn] quick answer failed: {type(e).__name__}: {e}")
            found = None
        if found:
            return found
    return None
