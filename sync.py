"""What was done on a phone with no internet, carried out once when it is back (schema.sql section 65).

Every change has an id made on the phone. The id is claimed in `sync_op` BEFORE the change is made, so sending it again (the answer
got lost, the app was closed) finds the claim and does nothing twice. A change also says what the phone saw before it: if somebody
changed that since, on another device, nothing is overwritten and the person chooses."""

import random
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException

import date_utils
import db
from api.routers import notes, tasks
from api.schemas import InteractionUpdate, NoteCreate, TaskCreate, TaskStatusUpdate

# A claim without an answer: for this long the first try may still be running; after it, that try died on the way.
STILL_RUNNING = timedelta(minutes=2)
KEEP = timedelta(days=90)


def claim(user_id: str, op_id: str) -> dict:
    """{"state": "new" | "done" | "busy" | "broken"}; "done" has the `id` of what was made."""
    if random.random() < 0.01:
        db.forget_sync_ops(user_id, (datetime.now(timezone.utc) - KEEP).isoformat())
    if db.claim_sync_op(user_id, op_id):
        return {"state": "new"}
    row = db.get_sync_op(user_id, op_id)
    if not row:
        return {"state": "busy"}                                       # let go of a moment ago: the phone asks again
    if row["done"]:
        return {"state": "done", "id": row["result_id"]}
    since = datetime.fromisoformat(str(row["created_at"]).replace("Z", "+00:00"))
    return {"state": "busy" if datetime.now(timezone.utc) - since < STILL_RUNNING else "broken", "since": since}


def written(value) -> date:
    """The day it was written on the phone; today when that makes no sense (a clock that is wrong)."""
    try:
        d = date.fromisoformat(str(value)[:10])
    except ValueError:
        return date.today()
    return d if date.today() - timedelta(days=60) <= d <= date.today() + timedelta(days=1) else date.today()


def add(user_id: str, op_id: str, make, already_there) -> dict:
    """Adds something once. `already_there(since)` looks for it when an earlier try died half-way."""
    claimed = claim(user_id, op_id)
    if claimed["state"] == "done":
        return {"status": "done", "id": claimed["id"]}
    if claimed["state"] == "busy":
        return {"status": "busy"}
    made = already_there(claimed["since"]) if claimed["state"] == "broken" else None
    if made is None:
        try:
            made = make()
        except HTTPException:
            db.release_sync_op(user_id, op_id)                         # refused before anything was saved
            raise
    db.finish_sync_op(user_id, op_id, made)
    return {"status": "done", "id": made}


def _same(field: str, a, b) -> bool:
    if field.endswith("_time") or field in ("due_date", "remind_on"):
        n = 5 if field.endswith("_time") else 10
        return (str(a)[:n] if a else None) == (str(b)[:n] if b else None)
    if field == "link":                    # a phone may say it as an address, the database keeps more about it
        a, b = (x.get("url") if isinstance(x, dict) else x for x in (a, b))
    if field == "priority":
        return (a or "normal") == (b or "normal")
    return (a or None) == (b or None)


def _clash(now: dict, wanted: dict, before: dict):
    """None: go ahead. {}: it is already like that. Otherwise the fields somebody else changed, as they are now."""
    left = {k: v for k, v in wanted.items() if not _same(k, now.get(k), v)}
    if not left:
        return {}
    return {k: now.get(k) for k in left if k in before and not _same(k, now.get(k), before[k])} or None


def add_task(user_id: str, op: dict) -> dict:
    body = TaskCreate(**op["fields"])
    text = tasks._worded(body.description)[0]

    def make():
        with date_utils.written_on(written(op.get("written_on"))):
            return tasks.create_task(body, user_id)["id"]
    return add(user_id, op["id"], make, lambda since: next(
        (t["id"] for t in db.get_all_tasks_with_context(user_id) if t["description"] == text and _after(t, since)), None))


def add_note(user_id: str, op: dict) -> dict:
    body = NoteCreate(**op["fields"])

    def make():
        with date_utils.written_on(written(op.get("written_on"))):
            return notes.create_note(body, user_id)["id"]
    return add(user_id, op["id"], make, lambda since: next(
        (n["id"] for n in db.get_all_interactions_with_context(user_id) if n["raw_text"] == body.raw_text.strip() and _after(n, since)), None))


def _after(row: dict, since) -> bool:
    return datetime.fromisoformat(str(row["created_at"]).replace("Z", "+00:00")) >= since - timedelta(seconds=5)


def _target(user_id: str, op: dict):
    """The id of what is changed: the server's own, or that of something added offline a moment earlier."""
    if op.get("target"):
        return op["target"]
    row = db.get_sync_op(user_id, op.get("target_op") or "")
    return row["result_id"] if row and row["done"] else None


def edit_task(user_id: str, op: dict) -> dict:
    fields, before = dict(op["fields"]), op.get("before") or {}
    now = db.find_task(user_id, _target(user_id, op) or 0)
    if not now:
        return {"status": "gone"}
    if fields.get("status") == "done" and now.get("repeat"):
        # Ticking a repeating to-do moves it to its next date. If it has moved since the phone saw it, that tick has been done.
        if "due_date" in before and not _same("due_date", now.get("due_date"), before["due_date"]):
            return {"status": "done", "id": now["id"]}
    else:
        clash = _clash(now, fields, before)
        if clash == {}:
            return {"status": "done", "id": now["id"]}
        if clash:
            return {"status": "conflict", "id": now["id"], "now": clash}
    tasks.update_task(now["id"], TaskStatusUpdate(**fields), user_id)
    return {"status": "done", "id": now["id"]}


def edit_note(user_id: str, op: dict) -> dict:
    fields = dict(op["fields"])
    target = _target(user_id, op)
    now = next(iter(db.get_interactions_by_ids(user_id, [target])), None) if target else None
    if not now:
        return {"status": "gone"}
    before = dict(op.get("before") or {})
    if now.get("source_id") and not now.get("raw_text"):
        before.pop("raw_text", None)                                   # its words are kept with the first part of the same message
    clash = _clash(now, fields, before)
    if clash == {}:
        return {"status": "done", "id": now["id"]}
    if clash:
        return {"status": "conflict", "id": now["id"], "now": clash}
    notes.update_note(now["id"], InteractionUpdate(**fields), user_id)
    return {"status": "done", "id": now["id"]}


KINDS = {"add_task": add_task, "add_note": add_note, "edit_task": edit_task, "edit_note": edit_note}


def apply(user_id: str, ops: list) -> list:
    """Carries them out in the order they were made. Each gets its own answer; one that fails stops nothing but what needs it."""
    out = []
    for op in ops:
        try:
            done = KINDS[op["kind"]](user_id, op)
        except HTTPException as e:
            done = {"status": "refused", "message": str(e.detail)}
        out.append({"op": op["id"], **done})
        if done["status"] == "busy":
            break                                                      # keep the order: the rest is sent again with this one
    return out
