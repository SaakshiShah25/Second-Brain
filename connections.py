"""
connections.py - the apps a person let into their MyConfía (Claude, ChatGPT), what each may see, and what each has done.

A connection is one registered app for one person. Its limits become an access.Pass that every read goes through; its log is
written before the answer leaves, so nothing goes out that isn't in it. When the database can't say what a connection may see, it
sees nothing.
"""

import hashlib
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

import access
import db
import entitlements
import plans
import privacy

KEEP_SECONDS = 30
LOG_DAYS = 90

# Spaces that are off until the person turns them on.
_SENSITIVE = re.compile(r"\b(?:famil\w*|home|parents?|kids?|child\w*|health|medical|therap\w*|doctor|money|financ\w*|bank\w*|tax\w*|legal|personal|private|secret\w*|"
                        r"relationship\w*|diary|journal)\b", re.I)


class Unavailable(Exception):
    """The database couldn't be asked what this connection may see."""


def id_for(user_id: str, client_id: str) -> str:
    return hashlib.sha256(f"{user_id}\0{client_id}".encode()).hexdigest()[:40]


def sensitive(name: str) -> bool:
    return bool(_SENSITIVE.search(name or ""))


# ---------------------------------------------------------------- which connection is this

_known: dict = {}          # id -> (when, row)
_lock = threading.Lock()


def forget(connection_id: str) -> None:
    _known.pop(connection_id, None)


def _when(value) -> float:
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp() if value else 0.0


def for_token(claims: dict, name: str = "Claude") -> Optional[dict]:
    """The connection a token belongs to; None before migration 60 has run (then everything is as it was). An app connected before
    the choice existed gets a row that says what it already could: everything. The person sees it in Settings and can narrow it."""
    user_id, connection_id = claims["sub"], id_for(claims["sub"], claims.get("client_id") or "")
    hit = _known.get(connection_id)
    if hit and time.time() - hit[0] < KEEP_SECONDS:
        return hit[1]
    try:
        with _lock:
            row = db.get_connection(user_id, connection_id)
            if row is None:
                row = db.save_connection(user_id, connection_id, name=name, host=None, all_spaces=True, spaces=[], others=True, can_write=True, documents=False,
                                         paused=False, revoked_at=None)
    except db.NotSetUp:
        return None
    except Exception as e:  # noqa: BLE001
        raise Unavailable from e
    if len(_known) > 2000:
        _known.clear()
    _known[connection_id] = (time.time(), row)
    return row


def is_revoked(row: Optional[dict], claims: dict) -> bool:
    return bool(row and row.get("revoked_at")) and int(claims.get("iat", 0)) <= _when(row["revoked_at"])


def may_write(user_id: str, row: dict) -> bool:
    return bool(row["can_write"]) and (not plans.on() or entitlements.plan_of(user_id).connection_writes)


def view(user_id: str, row: Optional[dict]) -> access.Pass:
    """What it may see. Private spaces are never in it, whatever was chosen before they were made private."""
    if row is None:
        return privacy.view(user_id, access.EVERYTHING)
    spaces = None if row["all_spaces"] else access.spaces_of(row.get("spaces") or [], row["others"])
    return privacy.view(user_id, access.Pass(spaces=spaces, write=may_write(user_id, row), documents=bool(row["documents"])))


def _open_to_apps(user_id: str) -> list:
    closed = db.get_private_spaces(user_id)
    return [s for s in db.get_initiatives(user_id) if s["id"] not in closed]


# ---------------------------------------------------------------- choosing

def options(user_id: str) -> dict:
    """What the consent page offers, with the careful choice already made."""
    spaces = [{"id": s["id"], "name": s["name"], "color": s.get("color"), "sensitive": sensitive(s["name"])} for s in _open_to_apps(user_id)]
    return {"ready": db.connections_supported(), "spaces": spaces, "can_write": not plans.on() or entitlements.plan_of(user_id).connection_writes}


def _chosen(user_id: str, choice: dict) -> dict:
    own = {s["id"] for s in _open_to_apps(user_id)}
    fields = {k: bool(choice[k]) for k in ("all_spaces", "others", "can_write", "documents", "paused") if choice.get(k) is not None}
    if choice.get("spaces") is not None:
        fields["spaces"] = sorted(own & set(choice["spaces"]))
    return fields


def allow(user_id: str, client_id: str, name: str, host: str, choice: Optional[dict]) -> None:
    """The person said yes on the consent page. No choice given (an old page still open): nothing but what they turn on later."""
    connection_id = id_for(user_id, client_id)
    try:
        db.get_connection(user_id, connection_id)
    except db.NotSetUp:
        return                  # migration 60 hasn't run: as before, everything. Any other trouble is raised, and nobody is let in
    fields = {"all_spaces": False, "spaces": [], "others": False, "can_write": False, "documents": False, **_chosen(user_id, choice or {}), "paused": False}
    db.save_connection(user_id, connection_id, name=name, host=host, **fields)
    forget(connection_id)


def change(user_id: str, connection_id: str, choice: dict) -> bool:
    fields = _chosen(user_id, choice)
    done = bool(fields) and db.update_connection(user_id, connection_id, **fields)
    forget(connection_id)
    return done


def disconnect(user_id: str, connection_id: str) -> bool:
    done = db.update_connection(user_id, connection_id, revoked_at=datetime.now(timezone.utc).isoformat())
    forget(connection_id)
    return done


def public(user_id: str, row: dict) -> dict:
    return {k: row.get(k) for k in ("id", "name", "host", "all_spaces", "others", "documents", "paused", "created_at", "used_at")} | {
        "spaces": row.get("spaces") or [], "can_write": bool(row["can_write"])}


# ---------------------------------------------------------------- what it did

def _count(n: int, one: str, many: str = "") -> str:
    return f"{n} {one if n == 1 else many or one + 's'}"


def _from(names) -> str:
    names = sorted({n for n in names if n})
    return f", from {', '.join(names)}" if names else ""


def describe(tool: str, args: dict, data: Optional[dict]) -> str:
    """What just went out, or was changed, in plain words."""
    d = data or {}
    about = str(args.get("query") or args.get("person") or "").strip()[:60]
    about = f" about “{about}”" if about else ""
    if tool == "show_today":
        rows = [t for k in ("overdue", "today", "important", "upcoming", "later", "anytime") for t in d.get(k) or []]
        return f"Read Today: {_count(len({t['id'] for t in rows}), 'to-do')}{_from(t['space'] for t in rows)}"
    if tool == "list_tasks":
        return f"Read {_count(len(d.get('tasks') or []), 'to-do')}{about}{_from(t['space'] for t in d.get('tasks') or [])}"
    if tool == "list_notes":
        return f"Read {_count(len(d.get('notes') or []), 'note')}{about}{_from(n['space'] for n in d.get('notes') or [])}"
    if tool == "list_spaces":
        return f"Saw the names of {_count(len(d.get('spaces') or []), 'space')}"
    if tool == "open_space":
        s = d.get("selected") or {}
        items = len(s.get("todos") or []) + sum(len(x["items"]) for x in s.get("lists") or [])
        return f"Opened {(s.get('space') or {}).get('name') or 'a space'}: {_count(len(s.get('notes') or []), 'note')}, {_count(items, 'to-do')}"
    if tool == "ask_confia":
        sources = d.get("sources") or []
        notes = sum(1 for x in sources if x.get("kind") == "note")
        used = [_count(notes, "note")] if notes else []
        used += [_count(len(sources) - notes, "other thing")] if len(sources) > notes else []
        return f"Asked “{str(args.get('question') or '')[:120]}”, answered from {' and '.join(used) if used else 'what is saved'}{_from(x.get('space') for x in sources)}"
    if tool == "get_my_context":
        return f"Read your short profile: {_count(len(d.get('people') or []), 'name')}{_from(d.get('space_names') or [])}"
    if tool == "list_people":
        return f"Read the names of {_count(len(d.get('people') or []), 'person', 'people')}"
    if tool == "show_person":
        return f"Read about {d.get('name') or 'someone'}: {_count(len(d.get('facts') or []), 'thing')} remembered, {_count(len(d.get('notes') or []), 'note')}, {_count(len(d.get('todos') or []), 'to-do')}"
    if tool == "list_documents":
        return f"Read the names and dates of {_count(len(d.get('documents') or []), 'document')}{about}"
    if tool == "list_meetings":
        return f"Read the titles of {_count(len(d.get('meetings') or []), 'meeting')}"
    if tool == "show_meeting":
        return f"Read the page of the meeting “{d.get('title') or ''}”"
    if tool == "show_task":
        return f"Read the to-do “{(d.get('task') or {}).get('description', '')[:80]}”"
    if tool == "what_to_watch":
        return "Read saved links"
    # changes
    name = (d.get("task") or {}).get("description") or d.get("name") or args.get("name") or args.get("list") or str(d.get("text") or args.get("text") or "")[:80]
    verb = {"add_task": "Added the to-do", "update_task": "Changed the to-do", "complete_task": "Ticked", "delete_task": "Deleted the to-do", "create_space": "Made the space",
            "rename_space": "Changed the space", "delete_space": "Deleted the space", "create_list": "Made the list", "add_list_item": "Added to the list", "delete_list": "Deleted the list",
            "add_note": "Saved a note", "update_note": "Changed a note", "delete_note": "Deleted a note", "capture": "Saved", "save_link": "Saved a link"}.get(tool, tool.replace("_", " ").capitalize())
    return f"{verb} “{str(name)[:80]}”" if name else verb


def log(user_id: str, row: Optional[dict], tool: str, said: str, refused: bool = False) -> None:
    """Raises when it can't be written: then nothing is handed over either."""
    if row is None:
        return
    db.add_connection_log(user_id, row["id"], tool, said[:400], refused)


def history(user_id: str, connection_id: Optional[str] = None, before: Optional[int] = None) -> list:
    db.prune_connection_log(user_id, (datetime.now(timezone.utc) - timedelta(days=LOG_DAYS)).isoformat())
    return db.get_connection_log(user_id, connection_id, before)
