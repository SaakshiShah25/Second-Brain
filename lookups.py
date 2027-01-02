"""
lookups.py - What to look up for a question, and what the writer is given. Code only, no AI (agent.py does the asking).

  settle    a follow-up made whole: "and when is her birthday?" after a question about Priya is about Priya
  plan      which kind of question it is, and the dates in it
  pack      the chunks for the writer: whole ones, never cut in the middle; what doesn't fit is left out and kept for a second look
  worth     which of the chunks not shown yet are worth one more try, when the first ones did not have the answer

ANSWER_FLOW=off goes back to the older way (agent.py: short pieces of six results, then a planner).
"""

import os
import re
from datetime import date, timedelta
from typing import NamedTuple, Optional

import date_utils
import wording

CHUNKS = 8               # shown at first
LOOKED_AT = 24           # found by the search; the rest wait for a second look
PACK_CHARS = 6000        # about 1,500 tokens. Eight ordinary chunks are a third of that
WIDE_CHARS = 10000       # a period, an overview, a count, a comparison


def enabled() -> bool:
    return os.environ.get("ANSWER_FLOW", "on").strip().lower() != "off"


# ---------------------------------------------------------------- follow-ups

class Asked(NamedTuple):
    text: str               # the question, made whole when that is certain
    query: str              # what is searched for: also the subject of the question before, when this one leans on it
    meant: str = ""         # for the writer: who or what is probably meant, "" when nothing was filled in


_THEIR = r"his|their|uska|uski|uske|unka|unki|unke"
_PERSON_WORD = re.compile(rf"(?i)(?<![\w'’])(?:he|she|him|her|hers|they|them|usko|unko|{_THEIR})(?=['’]s\b|['’]ll\b|['’]d\b|\b)")
_HINDI_OF = {"uska": "ka", "uski": "ki", "uske": "ke", "unka": "ka", "unki": "ki", "unke": "ke", "usko": "ko", "unko": "ko"}
_THING_WORD = re.compile(r"(?i)\b(?:it|its|that|this|those|these|one|ones|there|then|same|else|more|iska|iski|iske|wahan)\b")
_CARRIES_ON = re.compile(r"(?i)^\s*(?:and|also|so|ok(?:ay)?|what about|how about|and what about|aur)\b[\s,]*")
_ONLY_A_NAME = re.compile(r"(?i)^\s*(?:(?:and|also|so|ok(?:ay)?)[\s,]+)?(?:(?:what|how) about|and|aur)\s+(.{2,40}?)\s*(?:ka|ki|ke)?\s*\??\s*$")
# after "her": it belongs to her ("her birthday"), unless one of these follows ("did I meet her in May?")
_NOT_OWNED = re.compile(r"(?i)^\s*(?:$|[?.!,]|(?:in|on|at|to|for|from|with|about|last|again|before|after|yet|ever|and|or|today|yesterday|tomorrow|this|next|when|if|by|a|an|the|now|there|back)\b)")


def content(text: str) -> set:
    """The words that carry the meaning, each as the one word its group shares (repair / theek)."""
    return {wording.stem(wording.canonical(w)) for w in wording.words(text) if w not in wording.SMALL}


def _before(question: str, history) -> list:
    """The messages before this one, the newest exchange first and in it the person's own words first."""
    said = [(str(m.get("role") or ""), str(m.get("content") or "").strip()) for m in (history or [])[-6:] if isinstance(m, dict)]
    if said and said[-1][0] == "user" and said[-1][1] == question.strip():
        said.pop()
    out, answers = [], []
    for role, text in reversed(said):
        if role == "user":
            out += [("user", text), *answers]
            answers = []
        elif text:
            answers.append((role, text))
    return out + answers


def _put_in(question: str, name: str) -> str:
    def swap(m):
        word, rest = m[0].lower(), question[m.end():]
        if word in _HINDI_OF:
            return f"{name} {_HINDI_OF[word]}"
        if re.match(r"['’]", rest):
            return name
        return f"{name}'s" if word in ("his", "their", "hers") or word == "her" and not _NOT_OWNED.match(rest) else name
    return _PERSON_WORD.sub(swap, question)


def settle(question: str, history, who_is_meant) -> Asked:
    """`who_is_meant(text)` -> the names of the saved people a text is about (agent._meant). Only one possible person is filled in;
    when there are two, both only steer the search."""
    question = " ".join((question or "").split())
    before = _before(question, history)
    if not before:
        return Asked(question, question)
    last = next((t for role, t in before if role == "user"), "")
    named = who_is_meant(question)
    person = _PERSON_WORD.search(question)
    if person and not named:
        for _role, text in before:
            names = who_is_meant(text)
            if len(names) == 1 and person[0].lower() not in ("they", "them", "their", "unka", "unki", "unke", "unko"):
                return Asked(_put_in(question, names[0]), _put_in(question, names[0]), f"“{person[0]}” is probably {names[0]}")
            if names:
                return Asked(question, f"{question} {' '.join(names)}", f"“{person[0]}” is one of: {', '.join(names)}")
    only = _ONLY_A_NAME.match(question)
    if only and len(named) == 1 and last:          # "and Rohan?" after "Where does Priya live?": the same question about him
        was = who_is_meant(last)
        if len(was) == 1:
            first = was[0].split()[0]
            again = re.sub(rf"(?i)(?<!\w){re.escape(was[0])}(?!\w)|(?<!\w){re.escape(first)}(?!\w)", named[0], last)
            if again != last:
                return Asked(again, again, f"the question before, now about {named[0]}")
    own = content(_CARRIES_ON.sub("", question))
    leans = _CARRIES_ON.match(question) and len(own) <= 3 or _THING_WORD.search(question) and len(own) <= 2 or person
    if leans and last:
        return Asked(question, f"{question} {last[:200]}", "it carries on from the conversation above")
    return Asked(question, question)


# ---------------------------------------------------------------- the dates in a question

_MONTHS = "january february march april may june july august september october november december".split()
_NUMBER = {"a": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "few": 3, "couple of": 2}
_MONTH = re.compile(r"(?i)\b(?:in|during|since|of|for|last|this)\s+(%s)(?:\s+(20\d\d))?\b" % "|".join(m if m == "may" else rf"{m}|{m[:3]}" for m in _MONTHS))
_PAST_FEW = re.compile(r"(?i)\b(?:last|past|previous)\s+(\d{1,2}|a|one|two|three|four|five|six|few|couple of)\s+(day|week|month)s?\b")


def _month(year: int, month: int) -> tuple:
    return date(year, month, 1), date(year + month // 12, month % 12 + 1, 1) - timedelta(days=1)


def period(question: str, today: date) -> Optional[tuple]:
    """(first day, last day) of the time a question is about, or None. Weeks start on Monday."""
    q, monday = question.lower(), today - timedelta(days=today.weekday())
    if m := _PAST_FEW.search(q):
        n = int(m[1]) if m[1].isdigit() else _NUMBER[m[1]]
        return today - timedelta(days=n * {"day": 1, "week": 7, "month": 30}[m[2]]), today
    for words, span in ((r"yesterday|kal", (today - timedelta(days=1),) * 2), (r"today|aaj", (today, today)),
                        (r"last week|previous week|pichhle hafte|pichle hafte", (monday - timedelta(days=7), monday - timedelta(days=1))),
                        (r"this week|is hafte", (monday, monday + timedelta(days=6))),
                        (r"last month|previous month|pichhle mahine|pichle mahine", _month(today.year - (today.month == 1), (today.month - 2) % 12 + 1)),
                        (r"this month|is mahine", _month(today.year, today.month)),
                        (r"last year", (date(today.year - 1, 1, 1), date(today.year - 1, 12, 31))), (r"this year", (date(today.year, 1, 1), date(today.year, 12, 31)))):
        if re.search(rf"\b(?:{words})\b", q):
            return span
    if m := _MONTH.search(q):
        month = next(i for i, name in enumerate(_MONTHS, 1) if name.startswith(m[1][:3]))
        return _month(int(m[2]) if m[2] else today.year - (month > today.month), month)     # "in December", asked in January: the one that was
    if days := date_utils.calendar_dates(question, today):
        day = date.fromisoformat(days[0])
        if day > today and str(day.year) not in question:       # "what did I do on 12 December", asked in January
            day = day.replace(year=day.year - 1) if (day.month, day.day) != (2, 29) else day
        return day, day
    return None


# ---------------------------------------------------------------- the to-dos of a day

class Due(NamedTuple):
    """The days whose to-dos a question needs. The date decides it, not the wording: "what do I have on Friday?" and "how does Friday look?" both
    need what is due that Friday."""
    first: date
    last: date
    said: str               # "today", "on Friday", as an answer would say it
    words: str              # what stood in the question


_GONE = re.compile(r"(?i)\b(?:did|was|were|happened|went|ago|kiya|kiye|hua|hui|tha|thi|last (?:night|week|month|year))\b")
_STILL_OPEN = re.compile(r"(?i)\b(?:due|supposed|miss(?:ed)?|to[- ]?dos?|tasks?)\b")
_BY = re.compile(r"(?i)\b(?:by|before|until|till)\s+(?:the\s+)?$")
_DAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday"
_NOW = r"what (?:should|do|can|must) i (?:do|start with|work on|focus on|finish)(?: (?:now|next|first|right now))?(?=\s*\??$)|where (?:do|should) i start\b|(?:needs|wants) my attention"


def due(question: str, today: date) -> Optional[Due]:
    """Which days, or None: no day in it, or a question about what already happened. Days are worked out here, never by the model."""
    if _GONE.search(question) and not _STILL_OPEN.search(question):
        return None
    ahead, sunday = (lambda n: today + timedelta(days=n)), today + timedelta(days=6 - today.weekday())
    saturday = today if today.weekday() == 6 else sunday - timedelta(days=1)

    def few(m):
        n = int(m[1]) if m[1].isdigit() else {**_NUMBER, "seven": 7, "ten": 10}[m[1].lower()]
        n *= 7 if m[2].lower() == "week" else 1
        return today, ahead(n), f"in the next {n} days"

    def month(m):
        number = next(i for i, name in enumerate(_MONTHS, 1) if name.startswith(m[1][:3].lower()))
        first, last = _month(int(m[2]) if m[2] else today.year + (number < today.month), number)
        return max(first, today), last, f"in {_MONTHS[number - 1].title()}"

    def weekday(m):
        day = date.fromisoformat(date_utils.resolve_relative_phrase(m[0], today))
        return day, day, f"on {m[2].title()}"

    def written(m):
        day = date_utils.calendar_dates(m[0], today)
        day = date.fromisoformat(day[0]) if day else None
        return (day, day, f"on {day.day} {day.strftime('%B')}") if day and day >= today else None

    for pattern, days in (
            (date_utils.CALENDAR_DATE, written),
            (r"day after tomorrow|parso|परसों", lambda m: (ahead(2), ahead(2), "the day after tomorrow")),
            (r"today|tonight|aaj|आज|this (?:morning|afternoon|evening)|my day|eod", lambda m: (today, today, "today")),
            (r"tomorrow|tmrw|kal|कल", lambda m: (ahead(1), ahead(1), "tomorrow")),
            (r"yesterday", lambda m: (ahead(-1), ahead(-1), "yesterday")),
            (r"(?:next|coming) (\d{1,2}|two|three|four|five|six|seven|ten|few|couple of) (day|week)s?", few),
            (r"next weekend", lambda m: (saturday + timedelta(days=7), sunday + timedelta(days=7), "next weekend")),
            (r"weekend", lambda m: (saturday, sunday, "this weekend")),
            (r"next week|agle hafte|agla hafta", lambda m: (sunday + timedelta(days=1), sunday + timedelta(days=7), "next week")),
            (r"this week|my week|coming week|is hafte|इस हफ्ते", lambda m: (today, ahead(7), "this week")),
            (r"next month|agle mahine", lambda m: (*_month(today.year + today.month // 12, today.month % 12 + 1), "next month")),
            (r"this month|is mahine", lambda m: (today, _month(today.year, today.month)[1], "this month")),
            (rf"(?<!last )(?<!past )(?:(next|this) )?({_DAY})", weekday),
            (_MONTH, month),
            (r"coming up|upcoming|(?:very )?soon", lambda m: (today, ahead(7), "in the next 7 days")),
            (_NOW, lambda m: (today, today, "today"))):
        m = pattern.search(question) if hasattr(pattern, "search") else re.search(rf"(?i)(?<!\w)(?:{pattern})(?!\w)", question)
        if not m or not (found := days(m)):
            continue
        first, last, said = found
        by = _BY.search(question[:m.start()])
        if by and last > today:
            first, said = today, f"by {said[3:] if said.startswith('on ') else said}"
        return Due(first, last, said, question[by.start() if by else m.start():m.end()])
    return None


# ---------------------------------------------------------------- what kind of question it is

class Plan(NamedTuple):
    kind: str = "one_thing"            # one_thing | period | overview | count | compare | last_time
    dates: Optional[tuple] = None      # (first day, last day)
    parts: tuple = ()                  # what is compared


_WHAT_HAPPENED = re.compile(r"(?i)\bwhat (?:all )?(?:did|have|had) (?:i|we)\b(?!.*\b(?:about|regarding)\b)|\bwhat(?:['’]s| has| was)? happen\w*|\bhow (?:was|did) (?:my|the)\b|"
                            r"\b(?:recap|summar\w+|review|highlights?)\b|\bkya kiya\b|\bkya hua\b|\bmy (?:day|week|month|year)\b")
_COUNT = re.compile(r"(?i)\bhow (?:many times|often)\b|\bhow much (?:have|did|do|has|had) (?:i|we)\b.*\b(?:spen[dt]|pa(?:y|id)|cost|give|gave|given|earn\w*)\b|"
                    r"\b(?:total|altogether|in all|sum of|add up)\b|\bkul kitn[ae]\b")
_COMPARE = re.compile(r"(?i)\b(?:compare|comparison|versus|vs\.?|difference between|better than)\b|\b(?:last|past) (?:two|three|four|five|six|[2-9]) (?!day|week|month|year)\w+")
_LAST_TIME = re.compile(r"(?i)\bwhen (?:did|was|have) .*\blast\b|\blast time\b|\bmost recent(?:ly)?\b|\blatest\b|\baakhri baar\b|\bpichhli baar\b")
_OVERVIEW = re.compile(r"(?i)\b(?:catch me up|bring me up to (?:date|speed)|overview|everything (?:about|on|i)|all (?:about|the notes)|summar\w+|status of|where (?:are|do) (?:we|things) (?:stand|with)|"
                       r"what(?:['’]s| is) (?:happening|going on|the latest) (?:with|on)|update (?:me )?on|brief me)\b")


def plan(question: str, today: date) -> Plan:
    dates = period(question, today)
    if _COUNT.search(question):
        return Plan("count", dates)
    if _COMPARE.search(question):
        rest = re.sub(r"(?i)^.*?\b(?:compare|comparison (?:of|between)|difference between)\b", "", question).strip(" ?.")
        parts = [p.strip(" ,?.") for p in re.split(r"(?i)\s+(?:and|vs\.?|versus|or|with|to)\s+", rest)]
        return Plan("compare", dates, tuple(p for p in parts[:4] if content(p)) if len(parts) > 1 else ())
    if dates and dates[0] <= today and _WHAT_HAPPENED.search(question):
        return Plan("period", dates)
    if _LAST_TIME.search(question):
        return Plan("last_time", dates)
    if _OVERVIEW.search(question):
        return Plan("overview", dates)
    return Plan("one_thing", dates)


def liked(people_ids, dates: Optional[tuple]):
    """For the search: how well a chunk fits what the question says besides its words. It moves a chunk up and never shuts one out:
    "launch in February" may stand in a note of December."""
    who, days = set(people_ids or ()), tuple(d.isoformat() for d in dates) if dates else None

    def fits(row: dict) -> int:
        return bool(who & set(row.get("person_ids") or ())) + bool(days and days[0] <= str(row.get("item_date") or "")[:10] <= days[1])
    return fits if who or days else None


# ---------------------------------------------------------------- what the writer is given

def ref(hit: dict) -> str:
    return f"{hit['kind']}:{hit['entity_id']}"


def first_of_each(hits: list) -> list:
    """Each chunk once, where it stood best."""
    seen, out = set(), []
    for h in hits:
        if ref(h) not in seen:
            seen.add(ref(h))
            out.append(h)
    return out


def _plain(text: str) -> str:
    return " ".join(re.sub(r"(?m)^(?:Summary: )?-? *", "", text or "").split())


def _once(hits: list) -> list:
    """[(hit, its text)]. A to-do's chunk repeats the points of the note it came from: left out when that note is here itself."""
    notes = [_plain(h["text"]) for h in hits if h["kind"] == "note"]
    out = []
    for h in hits:
        text = h["text"] or ""
        if h["kind"] == "task" and "\nFrom a note on " in text:
            own, came = text.split("\nFrom a note on ", 1)
            said = _plain(came.partition(": ")[2])
            if not said or any(said in n for n in notes):
                text = own
        out.append((h, text))
    return out


def pack(hits: list, room: int, most: int = CHUNKS, shown=()) -> tuple:
    """(the text for the writer, the hits in it, the hits left out). Every chunk is whole. One that doesn't fit any more is left out
    and a shorter one after it may still go in; the first is always there, however long."""
    text, used, left = [], [], []
    for hit in hits:
        if ref(hit) in shown:                       # the list of to-dos has it already
            continue
        chosen = [*used, hit]
        size = sum(len(t) + 20 for _h, t in _once(chosen))
        if len(used) < most and (not used or size <= room):
            used.append(hit)
        else:
            left.append(hit)
    for hit, words in _once(used):
        text.append(f"[{ref(hit)}] {words}")
    return "\n\n".join(text), used, left


def worth(question: str, missing: str, seen_text: str, hits: list) -> list:
    """The hits that may hold what the first ones did not: with a word that was asked for and wasn't there, with more of the words asked
    for than any single chunk shown, or among the two closest by meaning ("tariff": 7,500 a night). None: it isn't saved, and nobody
    pays for a second try."""
    wanted = content(f"{question} {missing}")
    lacking = wanted - content(seen_text)
    best = max((len(wanted & content(part)) for part in seen_text.split("\n\n")), default=0)
    out = []
    for h in hits:
        has = wanted & content(h["text"])
        if has & lacking or len(has) > max(best, 1) or h.get("near"):
            out.append(h)
    return out


# ---------------------------------------------------------------- adding up

ADD_UP = ('\nThis question asks for a total or a number of times. Do not work it out yourself: put each amount (or 1 for each time) in "add", as plain numbers, one for each separate '
          'thing in the evidence and never the same one twice, and write {total} in the answer where the result belongs. Name what was counted. Add "add": [numbers] to the JSON.')


def added(answer: str, out: dict) -> Optional[str]:
    """The answer with the sum worked out by code. None when a total was promised and there is nothing to add."""
    if "{total}" not in (answer or ""):
        return answer
    try:
        numbers = [float(str(x).replace(",", "")) for x in out.get("add") or []]
    except ValueError:
        return None
    if not numbers:
        return None
    total = round(sum(numbers), 2)
    return answer.replace("{total}", f"{int(total):,}" if total == int(total) else f"{total:,}")
