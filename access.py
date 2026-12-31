"""
access.py - the one check for "may this be seen?".

Normally a request sees everything its user owns. A narrower view is a Pass: which spaces, whether documents, whether anything may
be changed. While a Pass is in force (`with access.using(p):`), every query db.py makes goes through `guard()` below, which adds
"only in these spaces" to the query itself. So an answer, a search, a list and a tool are all limited in the same place, and new
code is limited without knowing about it.

It refuses when in doubt:
  * a table nobody has thought about here can't be read at all while a Pass is in force;
  * people, facts and what hangs off them have no space of their own, so they can only be read by the few functions in db.py that work
    out from the notes and to-dos behind them what may be shown (those use db.get_client()).

A Pass travels with the request (a ContextVar). Work given to other threads must use Pool below, or it would run without the Pass.
Background work started on purpose for the whole account (search index, reminders) has none.
"""

import contextvars
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Iterable, Optional

NO_SPACE = 0       # in Pass.spaces: things that are in no space ("Others")

# Rows with a space of their own (initiative_id).
SPACED = {"interaction", "task", "item_list", "search_chunk", "widget", "document", "meeting"}
# Content without one: only through db.py's own functions, which look at where it came from.
DERIVED = {"person", "person_fact", "person_pending", "interaction_person", "task_person", "item_log", "meeting_piece", "bundle", "surfaced",
           "google_grant", "inbound_address", "inbound_mail", "space_member", "space_invite",
           "conversation", "name_alias", "my_context", "slack_grant"}
# Not content: counting, plans, settings, devices.
PLAIN = {"usage_counter", "subscription", "billing_subscription", "payment_event", "plan_grant", "user_preference", "app_event",
         "user_activity_day", "push_subscription", "seat_claim", "waitlist", "job", "schema_migration", "connection", "connection_log",
         "sync_op", "email_pref", "plan_interest"}
RPCS = {"add_usage", "increment_usage_counter", "claim_seat", "match_search_chunks"}   # the last gives ids only (db.match_search_chunks)


class Refused(Exception):
    """Something outside the Pass was asked for."""


@dataclass(frozen=True)
class Pass:
    spaces: Optional[frozenset] = None    # ids, NO_SPACE for things in none; None = every space
    write: bool = True
    documents: bool = True

    @property
    def limited(self) -> bool:
        """Is anything hidden?"""
        return self.spaces is not None or not self.documents

    def allows(self, space_id) -> bool:
        return self.spaces is None or (space_id or NO_SPACE) in self.spaces


EVERYTHING = Pass()
_now: contextvars.ContextVar = contextvars.ContextVar("access_pass", default=EVERYTHING)


def current() -> Pass:
    return _now.get()


def limited() -> bool:
    return _now.get().limited


@contextmanager
def using(p: Pass):
    token = _now.set(p)
    try:
        yield p
    finally:
        _now.reset(token)


def everything():
    """For work that has been checked already and must see the whole account to be done right (saving a note links its people)."""
    return using(EVERYTHING)


# ---------------------------------------------------------------- text no AI may be sent

_closed_to_ai: contextvars.ContextVar = contextvars.ContextVar("closed_to_ai", default=False)


@contextmanager
def no_ai():
    """While something private is being handled (privacy.py): whatever would send text to an AI refuses."""
    token = _closed_to_ai.set(True)
    try:
        yield
    finally:
        _closed_to_ai.reset(token)


def ai_closed() -> bool:
    return _closed_to_ai.get()


def sending_to_ai() -> None:
    """The first line of every function that talks to an AI (tests/test_privacy.py checks that each one has it)."""
    if _closed_to_ai.get():
        raise Refused("Private text is never sent to an AI.")


class Pool(ThreadPoolExecutor):
    """A thread pool whose work keeps the Pass (and the request) it was handed out under. Use this, never ThreadPoolExecutor."""

    def submit(self, fn, *args, **kwargs):
        return super().submit(contextvars.copy_context().run, fn, *args, **kwargs)


# ---------------------------------------------------------------- the guard around the database client

class _Rows:
    """A query with the limits already on it. Everything else is passed on; the answer is tidied of what came along from elsewhere."""

    def __init__(self, query, table: str, p: Pass):
        self._query, self._table, self._pass = query, table, p

    def __getattr__(self, name):
        found = getattr(self._query, name)
        if callable(found) and not hasattr(found, "execute"):
            return lambda *a, **k: _Rows(found(*a, **k), self._table, self._pass)
        return _Rows(found, self._table, self._pass)        # `.not_` is a query, not a method

    def execute(self):
        answer = self._query.execute()
        rows = answer.data if isinstance(answer.data, list) else [answer.data] if isinstance(answer.data, dict) else []
        for row in rows:
            note = row.get("interaction")
            # A to-do moved to a space that may be seen, made from a note in one that may not.
            if isinstance(note, dict) and ("initiative" not in note or not self._pass.allows((note.get("initiative") or {}).get("id"))):
                row["interaction"] = None
            if self._table == "search_chunk" and row.get("kind") == "task" and "text" in row:
                row["note_hidden"] = True        # db.py leaves out the line about the note it came from (the text is encrypted here)
        return answer


class _Table:
    def __init__(self, real, name: str, p: Pass):
        self._real, self._name, self._pass = real, name, p

    def _only(self, query):
        """The query, for rows inside the Pass."""
        p = self._pass
        if self._name == "document" and not p.documents:
            return query.in_("id", [-1])
        if self._name == "search_chunk":
            kinds = ["note", "task"] + (["document"] if p.documents else [])       # a person's chunk mixes facts of every space
            query = query.in_("kind", kinds if p.spaces is not None else kinds + ["person"])
        if p.spaces is None:
            return query
        ids = sorted(s for s in p.spaces if s != NO_SPACE)
        column = "id" if self._name == "initiative" else "initiative_id"
        if self._name == "initiative" or NO_SPACE not in p.spaces:
            return query.in_(column, ids or [-1])
        return query.or_(f"{column}.is.null,{column}.in.({','.join(map(str, ids))})") if ids else query.is_(column, "null")

    def _may_write(self, rows=()):
        if not self._pass.write:
            raise Refused("This connection can only read.")
        for row in rows if isinstance(rows, list) else [rows]:
            if self._name == "initiative" or not self._pass.allows(row.get("initiative_id")):
                raise Refused("That space is not open to this connection.")

    def select(self, *columns, **options):
        return _Rows(self._only(self._real.select(*columns, **options)), self._name, self._pass)

    def insert(self, rows, **options):
        self._may_write(rows)
        return self._real.insert(rows, **options)

    def upsert(self, rows, **options):
        raise Refused("Not from a limited view.")

    def update(self, fields, **options):
        self._may_write([fields] if "initiative_id" in fields or self._name == "initiative" else [])
        return _Rows(self._only(self._real.update(fields, **options)), self._name, self._pass)

    def delete(self, **options):
        self._may_write([{}] if self._name == "initiative" else [])
        return _Rows(self._only(self._real.delete(**options)), self._name, self._pass)


class _Client:
    def __init__(self, real, p: Pass):
        self._real, self._pass = real, p

    def table(self, name: str):
        if name in PLAIN:
            return self._real.table(name)
        if name in SPACED or name == "initiative":
            return _Table(self._real.table(name), name, self._pass)
        raise Refused(f"{name} can't be read from a limited view.")

    def rpc(self, name: str, params: dict):
        if name not in RPCS:
            raise Refused(f"{name} can't be used from a limited view.")
        return self._real.rpc(name, params)

    @property
    def auth(self):
        return self._real.auth

    @property
    def storage(self):
        if not self._pass.documents:
            raise Refused("Documents are not open to this connection.")
        return self._real.storage


def guard(real):
    p = _now.get()
    return real if p == EVERYTHING else _Client(real, p)


def spaces_of(ids: Iterable, others: bool) -> frozenset:
    return frozenset([*(int(i) for i in ids), *([NO_SPACE] if others else [])])
