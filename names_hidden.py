"""
names_hidden.py - what an AI reads instead of names, phone numbers and email addresses.

Every function that talks to an AI passes its text through here on the way out, and the answer on the way back:
    "Ask Priya Nair to call 98200 12345"  ->  "Ask Person3 Surname4 to call Phone1"  ->  and back again in the answer.

Names: every word of the people the person has saved, and any word they add themself (Settings > Names hidden from AI). Each has one stand-in,
kept encrypted in `name_alias`, so "Person3" means the same in every message and in the search index. Phone numbers and email addresses get
theirs for one call only and are not stored.

What this can't do, and the privacy text says so: a name nobody has saved yet goes out as written, and voice and pictures are sent as they are.
"""

import re
import threading
import time
from types import SimpleNamespace
from typing import Optional

import access
import db
import observability

CACHE_SECONDS = 60
# How people are called without being named, titles, and small words inside names: nothing to hide in them.
_NOT_NAMES = set("""mom mum mummy mother dad daddy papa father maa ma baba bhai didi bhaiya brother sister sis bro son daughter wife husband uncle aunt aunty auntie
grandma grandpa granny nana nani dada dadi cousin friend boss manager doctor dr mr mrs ms miss sir madam prof teacher landlord driver maid cook plumber
electrician tailor the and of de da van von la le el bin al my our team office family baby kid kids me self""".split())
# Names that are ordinary words too: hidden only when written with a capital.
_ALSO_WORDS = set("""will may mark rose grace hope joy faith art bill bob chase dawn drew frank grant guy jack jean june april august summer autumn lily daisy iris pat
penny rich rob sandy sky sunny star victor wade ward young king prince page price rice stone wood brown green white black gray grey long short small baker cook
hunter fisher bishop miles max ray dean don gene gold hill lake field bush love nick pearl ruby amber jade olive ivy hazel violet angel christian""".split())
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_NUMBER = re.compile(r"(?<![\w.,/:-])\+?\(?\d(?:[ ()-]{0,2}\d){9,14}(?![\w/:]|[.,-]\d)")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_BACK = re.compile(r"\b(Person|Surname|Name|Phone|Email)\s?(\d+)(?!\d)", re.I)

_lists: dict = {}                       # user -> (when, {word in lower case: (alias, as written)})
_lock = threading.Lock()


def words_of(people: list) -> dict:
    """{word in lower case: (first word of a name?, as written)} for everybody saved."""
    out: dict = {}
    for p in people:
        for name in [p.get("name"), *(p.get("aliases") or [])]:
            first = True
            for w in re.findall(r"[^\W\d_]+(?:['’][^\W\d_]+)*", str(name or "")):
                if len(w) < 2 or w.lower() in _NOT_NAMES:
                    continue
                out.setdefault(w.lower(), (first, w))
                first = False
    return out


def _load(user_id: str) -> dict:
    """The stand-ins of this person's names, new ones added, those of deleted people forgotten."""
    wanted = words_of(db.get_people(user_id)) if db.people_supported() else {}
    for _ in range(4):              # two servers may hand out the same number: the first one keeps it, the other tries the next
        rows = db.get_name_aliases(user_id)
        have = {r["value"].lower(): r for r in rows}
        missing = [w for w in wanted if w not in have]
        if not missing:
            break
        db.add_name_aliases(user_id, [{"alias": f"{'Person' if wanted[w][0] else 'Surname'}{n}", "kind": "person", "value": wanted[w][1]} for n, w in enumerate(missing, _next(rows))])
    gone = [r["alias"] for w, r in have.items() if r["kind"] == "person" and w not in wanted]
    if gone:
        db.delete_name_aliases(user_id, gone)
    return {w: (r["alias"], r["value"]) for w, r in have.items() if r["alias"] not in gone}


def _next(rows: list) -> int:
    return max((int(re.sub(r"\D", "", r["alias"]) or 0) for r in rows), default=0) + 1


def add(user_id: str, value: str) -> None:
    """A name or word of the person's own choosing. Raises ValueError with what is wrong with it."""
    value = " ".join(value.split())
    if len(value) < 2 or not re.search(r"[^\W\d_]", value):
        raise ValueError("Write a name or word of at least two letters.")
    if re.search(r"[\"\\\\<>{}\[\]]", value) or value.lower() in _NOT_NAMES:
        raise ValueError("That can't be hidden: use a name or a plain word.")
    rows = db.get_name_aliases(user_id)
    if len(rows) > 2000:
        raise ValueError("The list is full. Remove something first.")
    if value.lower() not in {r["value"].lower() for r in rows}:
        db.add_name_aliases(user_id, [{"alias": f"Name{_next(rows)}", "kind": "own", "value": value}])
    forget(user_id)


def names(user_id: str) -> dict:
    hit = _lists.get(user_id)
    if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
        return hit[1]
    with access.everything():              # what one connection may see doesn't change what is hidden
        found = _load(user_id) if db.hides_names(user_id) else {}
    with _lock:
        if len(_lists) > 2000:
            _lists.clear()
        _lists[user_id] = (time.monotonic(), found)
    return found


def forget(user_id: str) -> None:
    """The list changed: it is read again before the next message."""
    _lists.pop(user_id, None)


class Hidden:
    """One call to an AI: hide() on the way out, show() on the way back."""

    def __init__(self, user_id: Optional[str] = None, plain: bool = False):
        self.on = db.next_version_supported()
        user_id = user_id or observability.current_user()
        if self.on and not user_id:         # the landing page's demo, or a job that forgot to say whose it is
            print("[warn] names_hidden: an AI call without a user, so no name could be hidden")
        self.names = names(user_id) if self.on and user_id else {}
        self.plain = plain                # for the search index: every phone number is the same "a phone number", now and later
        self.back = {alias.lower(): said for alias, said in self.names.values()}
        self.seen: dict = {}
        self.pattern = re.compile(r"(?<![\w])(" + "|".join(sorted((re.escape(w) for w in self.names), key=len, reverse=True)) + r")(?![^\W\d_])", re.I) if self.names else None

    def _stand_in(self, kind: str, said: str) -> str:
        if self.plain:
            return "a phone number" if kind == "Phone" else "an email address"
        if said not in self.seen:
            self.seen[said] = f"{kind}{sum(1 for a in self.seen.values() if a.startswith(kind)) + 1}"
            self.back[self.seen[said].lower()] = said
        return self.seen[said]

    def _name(self, m) -> str:
        word = m.group(1)
        if word.islower() and word.lower() in _ALSO_WORDS:
            return word
        return self.names[word.lower()][0]

    def hide(self, value):
        """Text, or lists and dicts of it (their keys stay)."""
        if not self.on:
            return value
        if isinstance(value, str):
            text = _EMAIL.sub(lambda m: self._stand_in("Email", m.group(0)), value)
            text = _NUMBER.sub(lambda m: m.group(0) if _DATE.search(m.group(0)) else self._stand_in("Phone", m.group(0)), text)
            return self.pattern.sub(self._name, text) if self.pattern else text
        if isinstance(value, dict):
            return {k: self.hide(v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [self.hide(v) for v in value]
        return value

    def messages(self, messages: list) -> list:
        """A conversation for a model. Only what is said is changed, not roles, ids or the names of tools."""
        if not self.on:
            return messages
        out = []
        for m in messages:
            m = dict(m) if isinstance(m, dict) else m.model_dump(exclude_none=True)
            if m.get("content"):
                m["content"] = self.hide(m["content"]) if isinstance(m["content"], str) else [
                    {**part, "text": self.hide(part["text"])} if isinstance(part, dict) and isinstance(part.get("text"), str) else part for part in m["content"]]
            if m.get("tool_calls"):
                m["tool_calls"] = [{**c, "function": {**c["function"], "arguments": self.hide(c["function"].get("arguments") or "")}}
                                   for c in (c if isinstance(c, dict) else c.model_dump(exclude_none=True) for c in m["tool_calls"])]
            out.append(m)
        return out

    def show(self, text):
        if not self.on or not isinstance(text, str) or not self.back:
            return text
        return _BACK.sub(lambda m: self.back.get(f"{m.group(1)}{m.group(2)}".lower(), m.group(0)), text)

    def answer(self, resp):
        """A model's reply, with the real words back in it."""
        if not self.on or not self.back:
            return resp
        for choice in resp.choices:
            message = choice.message
            if getattr(message, "content", None):
                message.content = self.show(message.content)
            for call in getattr(message, "tool_calls", None) or []:
                if isinstance(call, SimpleNamespace) or hasattr(call, "function"):
                    call.function.arguments = self.show(call.function.arguments)
        return resp
