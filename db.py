"""
db.py — Supabase (Postgres + pgvector) storage layer for the "MyConfía" prototype.

Replaces the earlier local-SQLite version. Structured data (Interaction,
Task) lives in Postgres tables; embeddings live in a real pgvector `vector`
column with a cosine-similarity ANN index - not a JSON list stuffed into a
text column. Supabase's free tier includes Postgres + pgvector, so this is
one database doing both the structured-data job and the vector-DB job,
rather than needing a second hosted vector service.

Setup:
    1. Create a free project at https://supabase.com
    2. In the SQL Editor, run schema.sql (creates tables, the pgvector
       extension, the similarity-search function, and the ANN index)
    3. Set environment variables:
        export SUPABASE_URL="https://xxxx.supabase.co"
        export SUPABASE_KEY="your_service_role_key"      # see README for why service_role

Note: jsonb columns (sentiment, topics, extracted_facts) are
sent/received as native Python lists/dicts here - the supabase-py client
handles JSON (de)serialization automatically, so there's no more manual
json.dumps/json.loads anywhere in this file (unlike the old SQLite version).

Multi-user note: every function below that touches interaction/task
takes an explicit `user_id` and either filters by it
(reads/updates/deletes - this is the ownership check: a mismatched id
simply matches 0 rows) or sets it (creates). db.py always uses the
service_role key (see _db()), which bypasses Postgres RLS entirely -
so this filtering is what actually keeps one user's data from leaking into
another's, not the RLS policies in schema.sql (those are defense-in-depth
for a different access path, e.g. the anon key). Callers (api/routers/*.py)
get `user_id` from api/auth.py's get_current_user_id() dependency, which
verifies it against Supabase Auth - it is never client-supplied.
"""

import os
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from postgrest.exceptions import APIError
from supabase import create_client, Client

import access
import crypto_utils

# One Supabase client PER THREAD, not one for the whole process. The client
# keeps a single HTTP/2 connection open, and that connection is not safe to
# share between threads. This app is heavily threaded (the request thread-pool,
# the search-index worker, the agent's parallel tools), and a
# measured 8-thread read test through one shared client failed ~11% of calls
# with "ReadError: Resource temporarily unavailable" - the cause of notes whose
# details were only partly saved. Each thread making its own client removes the
# sharing, and the failures with it.
_local = threading.local()


def reset_client() -> None:
    """Forgets this thread's Supabase client so the next _db() opens a fresh connection - for
    when the old one went stale (an idle connection dropped while the free server slept)."""
    _local.client = None


def _db() -> Client:
    """The database, limited to what the present request may see (access.py). What every function here uses."""
    return access.guard(get_client())


def get_client() -> Client:
    """The database without that limit. Here it is only for asking whether a column exists, for connections themselves, and for the
    functions that work out what may be shown; tests/test_access.py keeps the list."""
    client = getattr(_local, "client", None)
    if client is None:
        url = os.environ.get("SUPABASE_URL")
        key = os.environ.get("SUPABASE_KEY")
        if not url or not key:
            raise RuntimeError(
                "SUPABASE_URL / SUPABASE_KEY environment variables not set. "
                "Create a free project at https://supabase.com, run schema.sql "
                "in the SQL editor, then set these env vars. See README.md."
            )
        client = _local.client = create_client(url, key)
    return client


# ---------- Encrypt-at-rest (see crypto_utils.py + schema.sql section 22) ----------
#
# Content fields get encrypted before every insert/update and decrypted
# after every select, centralized here at the row boundary rather than at
# each of the individual call sites below - so every caller above
# db.py (retrieval.py, extraction.py, every
# api/routers/*.py) keeps seeing plain Python strings, unchanged.
#
# Deliberately NOT encrypted: initiative.name - it is used for real
# server-side matching; encrypting it would break that matching, and it
# is materially less sensitive than the actual note content.

_ENCRYPTED_TEXT_FIELDS = {
    "interaction": ["raw_text", "summary", "location", "appearance", "geo_address"],
    "task": ["description", "detail"],
    "search_chunk": ["title", "text"],
    "person_fact": ["value", "subject_name"],
    "person_pending": ["name", "payload"],
    "widget": ["title"],
    "document": ["title", "description", "owner", "file_name", "extracted_text", "doc_type"],
    "bundle": ["title"],
    "meeting": ["title", "place"],
    "meeting_piece": ["text"],
    "connection_log": ["said"],
    "google_grant": ["access_token", "refresh_token", "email"],
    "space_member": ["name", "email"],
    "conversation": ["title"],
    "name_alias": ["value"],
    "my_context": ["about"],
    "slack_grant": ["access_token", "team"],
}
_ENCRYPTED_JSON_FIELDS = {
    "interaction": ["sentiment", "topics", "extracted_facts", "decisions", "concerns"],
    "widget": ["settings"],
    "item_log": ["value"],
    "document": ["tags"],
    "bundle": ["items"],
    "task": ["link"],
    "meeting": ["who", "card"],
    "conversation": ["messages"],
}


# One key per person (crypto_utils.py; schema.sql section 64). Opened keys are remembered by this process, never written anywhere.
_keys_seen = {"ok": False, "asked": 0.0}
_keys_by_id: dict = {}
_keys_by_user: dict = {}


def person_keys_on() -> bool:
    """Reading such values always works. Writing them waits for PERSON_KEYS=1, because an older version of the app that uses the same
    database would show them as scrambled text."""
    return os.environ.get("PERSON_KEYS") == "1" and _supported(_keys_seen, "user_key", "key_id")


def _keep_key(row: dict) -> crypto_utils.Key:
    if len(_keys_by_id) > 5000:
        _keys_by_id.clear()
        _keys_by_user.clear()
    key = crypto_utils.open_key(row["key_id"], row["locked_key"])
    _keys_by_id[key.id] = _keys_by_user[row["user_id"]] = key
    return key


def key_for(user_id: str) -> Optional[crypto_utils.Key]:
    """The key to lock this person's text with, made the first time. None: ENCRYPTION_KEY, as before."""
    if not person_keys_on():
        return None
    if user_id in _keys_by_user:
        return _keys_by_user[user_id]
    table = get_client().table("user_key")
    rows = table.select("*").eq("user_id", user_id).execute().data
    if not rows:
        key_id, locked = crypto_utils.new_key()
        # Two requests at once: the first one's key stays, and both read it back. Nothing is locked with a key that isn't stored.
        get_client().table("user_key").upsert({"user_id": user_id, "key_id": key_id, "locked_key": locked}, on_conflict="user_id", ignore_duplicates=True).execute()
        rows = get_client().table("user_key").select("*").eq("user_id", user_id).execute().data
    return _keep_key(rows[0])


def find_key(key_id: str) -> Optional[crypto_utils.Key]:
    if key_id not in _keys_by_id:
        for row in get_client().table("user_key").select("*").eq("key_id", key_id).execute().data:
            _keep_key(row)
    return _keys_by_id.get(key_id)


def _encrypt_fields(table: str, fields: dict, user_id: str = None) -> dict:
    """Returns a copy of `fields` with any flagged keys ENCRYPTED IN PLACE
    OF their plaintext value. Only touches keys actually present, so this
    is safe to call on a partial update() dict as well as a full insert
    dict. Locked with the key of the row's owner: `user_id`, or the one in the row."""
    out = dict(fields)
    text = [k for k in _ENCRYPTED_TEXT_FIELDS.get(table, []) if out.get(k)]
    blobs = [k for k in _ENCRYPTED_JSON_FIELDS.get(table, []) if out.get(k) is not None]
    if text or blobs:
        key = key_for(user_id or fields["user_id"])
        for k in text:
            out[k] = crypto_utils.encrypt(out[k], key)
        for k in blobs:
            out[k] = crypto_utils.encrypt_json(out[k], key)
    return out


def _decrypt_row(table: str, row: Optional[dict]) -> Optional[dict]:
    """Decrypts a row IN PLACE and returns it. Also walks one level into
    the embedded interaction of a task (get_all_tasks_with_context) since
    PostgREST inlines joins as nested dicts on the same row."""
    if row is None:
        return row
    _own_joins(row)
    for key in _ENCRYPTED_TEXT_FIELDS.get(table, []):
        if row.get(key) is not None:
            row[key] = crypto_utils.decrypt(row[key], find_key)
    for key in _ENCRYPTED_JSON_FIELDS.get(table, []):
        if row.get(key) is not None:
            row[key] = crypto_utils.decrypt_json(row[key], find_key)
    if isinstance(row.get("interaction"), dict):
        _decrypt_row("interaction", row["interaction"])
    return row


def _own_joins(row: dict) -> dict:
    """A row comes with its note, space and list (PostgREST follows the number in the row). Whose those are was checked when the number was
    saved; it is checked here again, because this is where another person's words would come out."""
    def own(part: dict) -> None:
        for name in ("interaction", "initiative", "item_list"):
            if isinstance(other := part.get(name), dict):
                if other.pop("user_id", row["user_id"]) != row["user_id"]:
                    part[name] = None
                else:
                    own(other)
    if row.get("user_id"):
        own(row)
    return row


def _decrypt_rows(table: str, rows: list) -> list:
    return [_decrypt_row(table, r) for r in rows]


# ---------- Interaction helpers ----------

def create_interaction(user_id: str, raw_text="", date=None, location=None, appearance="",
                        summary="", sentiment=None, topics=None, extracted_facts=None,
                        embedding=None, geo_lat=None, geo_lng=None, geo_address=None, maps_url=None,
                        decisions=None, concerns=None, initiative_id=None, source_id=None, added_by=None):
    row = {
        "user_id": user_id,
        "raw_text": raw_text,
        "date": date,
        "location": location,
        "appearance": appearance,
        "summary": summary,
        "sentiment": sentiment or [],           # list of {topic, sentiment} objects (encrypted JSON text)
        "topics": topics or [],
        "extracted_facts": extracted_facts or {},
        "embedding": embedding,                 # python list[float] or None -> pgvector `vector` column.
                                                 # Computed from PLAINTEXT raw_text by the caller before this
                                                 # insert (see api/routers/capture.py) - never encrypted itself.
        "geo_lat": geo_lat,                     # opt-in device location (see google_maps.py) - None unless the
        "geo_lng": geo_lng,                     # user tapped "Add my location" on this specific note
        "geo_address": geo_address,
        "maps_url": maps_url,
        "decisions": decisions or [],           # settled outcomes, distinct from follow-up tasks
        "concerns": concerns or [],             # specific objections/hesitations raised
        "initiative_id": initiative_id,         # which user-managed initiative this note belongs to, if any
    }
    if source_id is not None:
        # One message that touched several initiatives is saved as one note per initiative; the first holds the
        # original text and the others point at it (and are deleted with it) instead of repeating it.
        row["source_id"] = source_id
    if added_by:
        row["added_by"] = added_by              # someone the space is shared with (sharing.py); nobody written = its owner
    resp = _db().table("interaction").insert(_encrypt_fields("interaction", row)).execute()
    return resp.data[0]["id"]


_source_links_ok = False


def source_links_supported() -> bool:
    """True once the `interaction.source_id` column exists (scripts/migration_37_source_note.sql). Until the SQL has
    been run, a message about several initiatives keeps the original text on every note, as before. Only a yes is
    remembered, so running the SQL takes effect without a restart."""
    global _source_links_ok
    if _source_links_ok:
        return True
    try:
        get_client().table("interaction").select("source_id").limit(1).execute()
    except Exception:
        return False
    _source_links_ok = True
    return True


PAGE = 1000   # the most rows Supabase returns for one request, however many match


def _every(query, order=("id",)) -> list:
    """All rows of a query, page by page: a plain select stops at 1,000 rows without saying so. `query()` builds it
    afresh for each page; `order` ends the sorting with something unique, so no row is skipped or repeated between pages."""
    out: list = []
    while True:
        q = query()
        for column in order:
            q = q.order(column)
        rows = q.range(len(out), len(out) + PAGE - 1).execute().data
        out += rows
        if len(rows) < PAGE:
            return out


def _by_ids(query, ids) -> list:
    """The rows with these ids, a few at a time (the ids travel in the address, which has a length limit)."""
    ids = sorted(set(ids))
    return [r for n in range(0, len(ids), 150) for r in query().in_("id", ids[n:n + 150]).execute().data]


def _part_closed(user_id: str) -> set:
    """In a limited view: the notes whose message was also about a space that may not be seen. One message about two spaces is two
    notes, and the first keeps every word of it (api/routers/capture.py), so of these only their own summary may be shown."""
    p = access.current()
    if p.spaces is None:
        return set()
    rows = _decrypt_rows("interaction", _every(
        lambda: get_client().table("interaction").select("id, source_id, initiative_id, extracted_facts").eq("user_id", user_id)))
    message = lambda r: r.get("source_id") or (r.get("extracted_facts") or {}).get("batch") or r["id"]      # noqa: E731
    closed = {message(r) for r in rows if not p.allows(r.get("initiative_id"))}
    return {r["id"] for r in rows if message(r) in closed}


def get_saved_from(user_id: str, note_ids) -> dict:
    """{note id: every line saved from the same message}: the notes that point at it, and the to-dos of all of them. What is in the
    search index only once is worked out from this (search_index.py)."""
    if not note_ids:
        return {}
    said: dict = {i: [] for i in note_ids}
    first = {i: i for i in note_ids}
    if source_links_supported():
        query = lambda: _db().table("interaction").select("id, source_id, summary, decisions, concerns").eq("user_id", user_id)      # noqa: E731
        ids = sorted(said)
        for r in _decrypt_rows("interaction", [r for n in range(0, len(ids), 150) for r in query().in_("source_id", ids[n:n + 150]).execute().data]):
            first[r["id"]] = r["source_id"]
            said[r["source_id"]] += [r.get("summary") or "", *(r.get("decisions") or []), *(r.get("concerns") or [])]
    ids = sorted(first)
    tasks = lambda: _db().table("task").select("id, interaction_id, description, detail").eq("user_id", user_id)      # noqa: E731
    for r in _decrypt_rows("task", [r for n in range(0, len(ids), 150) for r in tasks().in_("interaction_id", ids[n:n + 150]).execute().data]):
        said[first[r["interaction_id"]]] += [r.get("description") or "", r.get("detail") or ""]
    return said


def _own_part(user_id: str, notes: list) -> list:
    closed = _part_closed(user_id) if notes else ()
    for n in notes:
        if n["id"] in closed:
            n["raw_text"] = ""
    return _signed(user_id, notes)


def _signed(user_id: str, rows: list) -> list:
    """In a space shared with others (sharing.py): the names of who added a row and who it was given to. Nothing is read when all of
    it is the owner's own, which is nearly always. A to-do given to someone who is no longer in its space is the owner's again."""
    if not any(r.get("added_by") or r.get("assignee") for r in rows):
        return rows
    members = _decrypt_rows("space_member", get_client().table("space_member").select("initiative_id, user_id, name, left_at").eq("owner_id", user_id).execute().data)
    names = {m["user_id"]: m["name"] for m in members}
    inside = {(m["initiative_id"], m["user_id"]) for m in members if not m["left_at"]}
    for r in rows:
        if r.get("added_by"):
            r["added_by_name"] = names.get(r["added_by"], "Someone who left")
        if r.get("assignee") and (r.get("initiative_id"), r["assignee"]) in inside:
            r["assignee_name"] = names[r["assignee"]]
        else:
            r["assignee"] = None
    return rows


def get_ids(user_id: str, table: str) -> set:
    """Just the ids of someone's notes, tasks or people."""
    return {r["id"] for r in _every(lambda: _db().table(table).select("id").eq("user_id", user_id))}


def get_all_interactions(user_id: str):
    return _own_part(user_id, _decrypt_rows("interaction", _every(
        lambda: _db().table("interaction").select("*").eq("user_id", user_id))))


def get_all_interactions_with_context(user_id: str, ids=None):
    """Every interaction for this user -
    joined with its initiative's id/name/color (null for Uncategorized),
    via a PostgREST embedded select on the existing FK constraint. This is
    the Notes page's data source. Ordered newest-first. With `ids`, only
    those notes, in no particular order."""
    def query():
        return _db().table("interaction").select("*, initiative(id, name, color, user_id)").eq("user_id", user_id)
    rows = _every(lambda: query().order("date", desc=True, nullsfirst=False)) if ids is None else _by_ids(query, ids)
    return _own_part(user_id, _decrypt_rows("interaction", rows))


def get_interactions_by_ids(user_id: str, ids: list):
    """Fetch full interaction rows for a list of ids - used by retrieval.py
    to hydrate the (id-only-ish) results of a vector similarity search back
    into full rows (raw_text, sentiment, topics, etc.) for the LLM to read."""
    if not ids:
        return []
    resp = _db().table("interaction").select("*").in_("id", ids).eq("user_id", user_id).execute()
    return _own_part(user_id, _decrypt_rows("interaction", resp.data))


# ---------- Task helpers ----------

_task_extras_ok = False


def task_extras_supported() -> bool:
    """True once the task options columns exist (scripts/migration_38_task_options.sql): priority, remind_on,
    reminded_on and the task's own initiative_id. Only a yes is remembered, so running the SQL takes effect
    without a restart."""
    global _task_extras_ok
    if _task_extras_ok:
        return True
    try:
        get_client().table("task").select("priority, remind_on, reminded_on, initiative_id").limit(1).execute()
    except Exception:
        return False
    _task_extras_ok = True
    return True


_remind_time_ok = False


def reminder_time_supported() -> bool:
    """True once task.remind_time exists (scripts/migration_41_reminder_time.sql). Only a yes is remembered."""
    global _remind_time_ok
    if _remind_time_ok:
        return True
    try:
        get_client().table("task").select("remind_time").limit(1).execute()
    except Exception:
        return False
    _remind_time_ok = True
    return True


def create_task(user_id: str, interaction_id, description, due_date=None, owner="me", due_time=None, initiative_id=None,
                list_id=None, repeat=None, detail=None, priority=None, remind_before=None, remind_on=None,
                remind_time=None, link=None, added_by=None):
    """One item. `interaction_id` is the note it came from, or None for an item captured on its own
    ("add Dune to my reading list"); `list_id` None means the main Tasks list."""
    row = {
        "user_id": user_id,
        "interaction_id": interaction_id,
        "description": description,
        "due_date": due_date,
        "owner": owner,          # 'me' or 'them' - see extraction.py's follow_ups[].owner
    }
    if due_time:  # only sent when there is one: the column exists once schema.sql section 32 has run
        row["due_time"] = due_time
    if task_extras_supported():
        row["initiative_id"] = initiative_id  # the task's own category: starts as its note's, can be moved later
    # Only sent when set, so a plain to-do still saves on a database without the lists columns (schema.sql section 40).
    for key, value in (("list_id", list_id), ("repeat", repeat), ("detail", detail)):
        if value:
            row[key] = value
    if link and links_supported():
        row["link"] = link
    if added_by:
        row["added_by"] = added_by
    # Priority and reminders need their migrations (38, 41, 45); without them the item still saves, minus these.
    if priority in ("high", "low") and task_extras_supported():
        row["priority"] = priority
    if remind_before and remind_before_supported():
        row["remind_before"] = remind_before
    elif remind_on and task_extras_supported():
        row["remind_on"] = remind_on
        if remind_time and reminder_time_supported():
            row["remind_time"] = remind_time
    try:
        resp = _db().table("task").insert(_encrypt_fields("task", row)).execute()
    except Exception as e:
        if "due_time" not in row or "due_time" not in str(e):
            raise
        print(f"[warn] task.due_time column missing (run schema.sql section 32) - saving the task without its time: {e}")
        row.pop("due_time")
        resp = _db().table("task").insert(_encrypt_fields("task", row)).execute()
    return resp.data[0]["id"]


def get_tasks_for_interactions(user_id: str, interaction_ids: list):
    """Fetch all task rows tied to any of the given interaction ids -
    used by retrieval.py and agent.py to surface tasks alongside the
    notes they came from."""
    if not interaction_ids:
        return []
    resp = _db().table("task").select("*").in_("interaction_id", interaction_ids).eq("user_id", user_id).execute()
    return _signed(user_id, _decrypt_rows("task", resp.data))


def get_all_tasks_with_context(user_id: str, status: str = None, ids=None):
    """
    Fetches every item joined with its note's date/summary/initiative and its
    list - the Today, Lists and Tasks pages all read from this one call.
    Optional `status` filter ('open'/'done'); None returns all statuses.
    Ordered by due_date (nulls last). With `ids`, only those items.
    """
    def query():
        q = (_db().table("task")
             .select("*, interaction(id, date, summary, user_id, initiative(id, name, user_id)), item_list(id, name, emoji, user_id)")
             .eq("user_id", user_id))
        return q.eq("status", status) if status else q
    rows = _every(lambda: query().order("due_date", nullsfirst=False)) if ids is None else _by_ids(query, ids)
    return _signed(user_id, _decrypt_rows("task", rows))


def update_task_status(user_id: str, task_id: int, status: str):
    _db().table("task").update({"status": status}).eq("id", task_id).eq("user_id", user_id).execute()


def update_task_fields(user_id: str, task_id: int, **fields):
    """Edits a task's wording and/or deadline (description, due_date, due_time - a
    null clears one). Only the keys passed are touched."""
    if fields:
        _db().table("task").update(_encrypt_fields("task", fields, user_id)).eq("id", task_id).eq("user_id", user_id).execute()


_order_seen = {"ok": False, "asked": 0.0}


def todo_order_supported() -> bool:
    """scripts/migration_68_todo_order.sql has run."""
    return _supported(_order_seen, "task", "sort_order")


def set_tasks_initiative(user_id: str, interaction_id: int, initiative_id) -> None:
    """A note moved to another category: the tasks it created follow it. No-op until the task options SQL has run."""
    if not task_extras_supported():
        return
    _db().table("task").update({"initiative_id": initiative_id}).eq("interaction_id", interaction_id).eq("user_id", user_id).execute()


def get_tasks_to_remind(user_id: str, today: str, since: str) -> list:
    """Open tasks whose reminder date is `since`..`today` (a short grace period so a missed run still delivers)
    and that haven't been reminded yet."""
    if not task_extras_supported():
        return []
    def asked_of(column):
        return (_db().table("task").select("*").eq(column, user_id).eq("status", "open")
                .gte("remind_on", since).lte("remind_on", today).is_("reminded_on", "null").execute().data)
    rows = asked_of("user_id")
    if sharing_supported():
        have = {r["id"] for r in rows}
        rows += [r for r in asked_of("assignee") if r["id"] not in have]
    return _decrypt_rows("task", rows)


def mark_tasks_reminded(task_ids: list, on_date: str) -> None:
    if task_ids:
        _db().table("task").update({"reminded_on": on_date}).in_("id", task_ids).execute()


def get_users_with_reminders(today: str, since: str) -> set:
    """Users who have at least one open task with a reminder due, their own or given to them (so the scheduler only builds messages
    for them)."""
    if not task_extras_supported():
        return set()
    resp = (
        _db().table("task").select("user_id, assignee" if sharing_supported() else "user_id")
        .eq("status", "open").gte("remind_on", since).lte("remind_on", today).is_("reminded_on", "null")
        .execute()
    )
    return {who for r in resp.data for who in (r["user_id"], r.get("assignee")) if who}


def update_task_owner(user_id: str, task_id: int, owner: str):
    _db().table("task").update({"owner": owner}).eq("id", task_id).eq("user_id", user_id).execute()


def get_task(user_id: str, task_id: int):
    """Single task by id (None-safe via .single() raising if absent)."""
    resp = _db().table("task").select("*").eq("id", task_id).eq("user_id", user_id).single().execute()
    return _decrypt_row("task", resp.data)


def find_task(user_id: str, task_id: int) -> Optional[dict]:
    rows = _db().table("task").select("*").eq("id", task_id).eq("user_id", user_id).execute().data
    return _decrypt_row("task", rows[0]) if rows else None


def delete_task(user_id: str, task_id: int):
    _db().table("task").delete().eq("id", task_id).eq("user_id", user_id).execute()


_remind_before_ok = False


def remind_before_supported() -> bool:
    """True once task.remind_before exists (scripts/migration_45_remind_before.sql). Only a yes is remembered."""
    global _remind_before_ok
    if _remind_before_ok:
        return True
    try:
        get_client().table("task").select("remind_before").limit(1).execute()
    except Exception:
        return False
    _remind_before_ok = True
    return True


def get_reminder_candidates(user_ids: list, until_date: str) -> list:
    """Open items that can raise their own push reminder - ones with a time of day or a repeat -
    due on or before `until_date`, for these users. Read by push_notify.send_due every minute."""
    if not user_ids:
        return []
    # remind_on (the bell) only exists once the task options SQL has run; an item with a bell set is reminded by that.
    columns = "id, user_id, description, due_date, due_time, repeat, reminded_key, item_list(name, emoji)"
    if task_extras_supported():
        columns += ", remind_on"
    early = remind_before_supported()
    if early:
        columns += ", remind_before"
    shared = sharing_supported()
    if shared:
        columns += ", assignee, initiative_id"

    def asked_of(column):
        return (_db().table("task").select(columns).in_(column, list(user_ids)).eq("status", "open")
                .not_.is_("due_date", "null").lte("due_date", until_date)
                .or_("due_time.not.is.null,repeat.not.is.null" + (",remind_before.not.is.null" if early else "")).execute().data)
    rows = asked_of("user_id")
    if shared:
        have = {r["id"] for r in rows}
        rows += [r for r in asked_of("assignee") if r["id"] not in have]
    return _decrypt_rows("task", rows)


def mark_task_reminded(task_id: int, key: str):
    _db().table("task").update({"reminded_key": key}).eq("id", task_id).execute()


# ---------- Lists (schema.sql section 40) ----------

_UNIQUE_VIOLATION = "23505"


def get_lists(user_id: str) -> list:
    return (_db().table("item_list").select("*").eq("user_id", user_id)
            .order("position", nullsfirst=False).order("created_at").execute().data)


def get_list(user_id: str, list_id: int):
    rows = _db().table("item_list").select("*").eq("id", list_id).eq("user_id", user_id).execute().data
    return rows[0] if rows else None


def get_list_by_name(user_id: str, name: str, initiative_id=None, any_space: bool = True):
    """Case-insensitive exact match (ilike with no wildcards), like get_initiative_by_name. A list belongs to one
    space, so with `any_space=False` only the list in `initiative_id` (None = the ones with no space) counts."""
    escaped = name.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = _db().table("item_list").select("*").eq("user_id", user_id).ilike("name", escaped).execute().data
    if not any_space and list_space_supported():
        rows = [r for r in rows if (r.get("initiative_id") or None) == (initiative_id or None)]
    return rows[0] if rows else None


def find_list(user_id: str, name: str, initiative_id=None, lists=None):
    """The user's list that means the same as `name` ("Films" finds "Movies") in this space (None = no space).
    Before migration 43 lists have no space, so the name alone decides."""
    import text_utils
    key = text_utils.list_key(name)
    supported = list_space_supported()
    for l in (get_lists(user_id) if lists is None else lists):
        if text_utils.list_key(l["name"]) == key and (not supported or (l.get("initiative_id") or None) == (initiative_id or None)):
            return l
    return None


def set_list_tasks_space(user_id: str, list_id: int, initiative_id) -> None:
    """Every entry of a list takes the list's space (an entry lives where its list lives)."""
    if task_extras_supported():
        _db().table("task").update({"initiative_id": initiative_id}).eq("list_id", list_id).eq("user_id", user_id).execute()


_list_space_ok = False


def list_space_supported() -> bool:
    """True once item_list.initiative_id exists (scripts/migration_43_list_space.sql). Only a yes is remembered."""
    global _list_space_ok
    if _list_space_ok:
        return True
    try:
        get_client().table("item_list").select("initiative_id").limit(1).execute()
    except Exception:
        return False
    _list_space_ok = True
    return True


def create_list(user_id: str, name: str, emoji: str = None, initiative_id: int = None) -> dict:
    """Returns the existing list instead when one with this name is already there - two captures
    a moment apart can both decide a "Movies" list is needed. `initiative_id` is the space it lives in
    (kept only once migration 43 has run)."""
    row = {"user_id": user_id, "name": name, "emoji": emoji}
    if initiative_id is not None and list_space_supported():
        row["initiative_id"] = initiative_id
    try:
        resp = _db().table("item_list").insert(row).execute()
        return resp.data[0]
    except APIError as e:
        if e.code != _UNIQUE_VIOLATION:
            raise
        # The same name in the same space; before migration 44 the name alone is unique, so fall back to that.
        return get_list_by_name(user_id, name, initiative_id, any_space=False) or get_list_by_name(user_id, name)


def get_list_initiative(user_id: str, list_id: int):
    """The space a list lives in: the one it was given ("create a reading list in Personal"), else the space most
    of its items are in (None when neither), so a new entry added without saying where it belongs
    ("add Sapiens to my reading list") goes next to the others."""
    home = (get_list(user_id, list_id) or {}).get("initiative_id")
    if home:
        return home
    try:
        rows = (_db().table("task").select("initiative_id").eq("user_id", user_id).eq("list_id", list_id)
                .not_.is_("initiative_id", "null").limit(50).execute().data)
    except Exception:
        return None
    counts: dict = {}
    for r in rows:
        counts[r["initiative_id"]] = counts.get(r["initiative_id"], 0) + 1
    return max(counts, key=counts.get) if counts else None


def update_list(user_id: str, list_id: int, **fields):
    if fields:
        _db().table("item_list").update(fields).eq("id", list_id).eq("user_id", user_id).execute()
    return get_list(user_id, list_id)


def delete_list(user_id: str, list_id: int):
    """Its items go with it (task.list_id is ON DELETE CASCADE)."""
    _db().table("item_list").delete().eq("id", list_id).eq("user_id", user_id).execute()


# ---------- Interaction management (editing) ----------

def update_interaction(user_id: str, interaction_id: int, **fields):
    """Explicit overwrite of the given interaction fields - used by the
    Notes page's edit form to correct a mistake."""
    if fields:
        _db().table("interaction").update(_encrypt_fields("interaction", fields, user_id)).eq("id", interaction_id).eq("user_id", user_id).execute()


def delete_interaction(user_id: str, interaction_id: int):
    """Deletes an Interaction row. Its task rows cascade-delete per the
    ON DELETE CASCADE constraint in schema.sql."""
    _db().table("interaction").delete().eq("id", interaction_id).eq("user_id", user_id).execute()


# ---------- User preferences (theme, font size, Terms acceptance) ----------

def get_user_preference(user_id: str) -> dict:
    """Fetches the user's settings row, creating a default one on first
    read - simpler than a signup-time hook, and every existing account
    (which predates this table) needs to transparently get one too."""
    resp = _db().table("user_preference").select("*").eq("user_id", user_id).execute()
    if resp.data:
        return resp.data[0]
    resp = _db().table("user_preference").insert({"user_id": user_id}).execute()
    _announce_signup(user_id)
    return resp.data[0]


def _announce_signup(user_id: str) -> None:
    """A settings row is created exactly once per account, the first time the app loads for it - so this is the
    moment of a new signup. Emails ALERT_EMAIL ("[MyConfía] New signup: ..."), in the background, never failing
    the request. Does nothing when ALERT_EMAIL isn't set."""
    def run():
        try:
            import observability

            if not observability.alert_email():
                return
            email = get_user_email(user_id) or "(no email on the account)"
            when = datetime.now(timezone.utc).strftime("%d %b %Y, %H:%M UTC")
            observability.alert(
                f"signup:{user_id}",
                f"New signup: {email}",
                f"{email} just signed up and opened MyConfía.\n\nWhen: {when}\nUser id: {user_id}\n\n"
                "If they should not have access, remove them from ALLOWED_EMAILS on Render.",
            )
        except Exception as e:  # noqa: BLE001 - an announcement must never break a sign-in
            print(f"[warn] signup alert failed: {e}")

    threading.Thread(target=run, daemon=True, name="signup-alert").start()


def update_user_preference(user_id: str, **fields) -> dict:
    """Upserts so this works whether or not get_user_preference() has
    already created the row for this user."""
    row = {"user_id": user_id, "updated_at": datetime.now(timezone.utc).isoformat(), **fields}
    resp = _db().table("user_preference").upsert(row).execute()
    return resp.data[0]


def get_mcp_revoked_at(user_id: str) -> int:
    """Unix time of the person's last "Disconnect Claude" (0 = never, or before migration 48 has run)."""
    try:
        rows = _db().table("user_preference").select("mcp_revoked_at").eq("user_id", user_id).execute().data
    except Exception:  # noqa: BLE001 - the column isn't there yet
        return 0
    value = rows[0].get("mcp_revoked_at") if rows else None
    if not value:
        return 0
    return int(datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp())


def revoke_mcp(user_id: str) -> None:
    """Cuts every Claude connection of this person off, now. Raises if migration 48 hasn't run."""
    get_user_preference(user_id)  # make sure the row exists
    _db().table("user_preference").update({"mcp_revoked_at": datetime.now(timezone.utc).isoformat()}).eq("user_id", user_id).execute()


def get_user_email(user_id: str) -> str:
    """Looks up the account's login email via the Auth admin API (not
    stored redundantly in `user_preference`) - used by
    the admin alerts and the daily report to know where to send them."""
    user = _db().auth.admin.get_user_by_id(user_id)
    return user.user.email


def get_first_name(user_id: str) -> str:
    """The first word of the name the person gave ("What should we call you?"), kept in the account's own metadata, or ''.
    Only used to make a notification personal; any failure just means no name."""
    try:
        meta = _db().auth.admin.get_user_by_id(user_id).user.user_metadata or {}
        return (str(meta.get("full_name") or meta.get("name") or "").split() or [""])[0]
    except Exception:  # noqa: BLE001
        return ""


def delete_account(user_id: str) -> None:
    """Permanently deletes the account and every row of their data - the
    Play Store's required "delete my account and data" action (see
    api/routers/settings.py's DELETE /account). Only needs to delete the
    auth.users row itself: every app table (interaction, task,
    user_preference, initiative, ...) declares its user_id column `references auth.users(id)
    on delete cascade` in schema.sql, so Postgres cascades the rest for
    free - no per-table cleanup to keep in sync here as new tables are
    added. Uses the Auth admin API (same service-role client as
    get_user_email above), since deleting another auth user is an
    admin-only operation - a user can never do this to anyone but
    themselves, enforced by api/auth.py resolving `user_id` from their
    own verified session token, never a client-supplied value."""
    _db().auth.admin.delete_user(user_id)


# ---------- Initiatives (user-managed note categories - schema.sql section 20) ----------

DEFAULT_INITIATIVES = ["Personal", "Work"]


def get_initiatives(user_id: str) -> list:
    """Every initiative for this user, seeding the 2 starter initiatives
    on first read if none exist yet - same create-default-on-first-read
    shape as get_user_preference(), so this works for the existing
    account and any future signup with no separate seed step needed."""
    query = lambda: _db().table("initiative").select("*").eq("user_id", user_id)
    try:
        resp = query().order("position", nullsfirst=False).order("created_at").execute()
    except Exception:
        resp = query().order("created_at").execute()  # no `position` column until schema.sql section 34
    if resp.data or access.limited():
        return resp.data
    rows = [{"user_id": user_id, "name": name} for name in DEFAULT_INITIATIVES]
    resp = _db().table("initiative").insert(rows).execute()
    return resp.data


def get_private_spaces(user_id: str) -> frozenset:
    """The ids of the spaces no AI may read (privacy.py). None before migration 63; any other trouble is raised, because "I couldn't
    ask" must never be taken for "none are private"."""
    if not _private_seen["ok"] and time.time() - _private_seen["asked"] < 600:
        return frozenset()
    try:
        rows = get_client().table("initiative").select("id").eq("user_id", user_id).eq("privacy", "private").execute().data
    except Exception as e:
        if getattr(e, "code", None) != "42703":        # "no such column"
            raise
        _private_seen["asked"] = time.time()
        return frozenset()
    _private_seen["ok"] = True
    return frozenset(r["id"] for r in rows)


def forget_vectors(user_id: str, initiative_id: int) -> None:
    _db().table("search_chunk").update({"embedding": None}).eq("user_id", user_id).eq("initiative_id", initiative_id).execute()


def delete_everything_in(user_id: str, initiative_id: int) -> None:
    """The notes, to-dos, lists, cards and meetings of one space, for good. (Documents have files too: documents.remove.)"""
    for table in ("task", "interaction", "item_list", *(["widget"] if boards_supported() else []), *(["meeting"] if meetings_supported() else [])):
        _db().table(table).delete().eq("user_id", user_id).eq("initiative_id", initiative_id).execute()


def privacy_supported() -> bool:
    return _supported(_private_seen, "initiative", "privacy")


def reorder_initiatives(user_id: str, ids: list) -> bool:
    """Saves the user's order (ids first to last). False when the
    `position` column isn't there yet (schema.sql section 34)."""
    try:
        for position, initiative_id in enumerate(ids):
            (_db().table("initiative").update({"position": position})
             .eq("id", initiative_id).eq("user_id", user_id).execute())
    except Exception as e:
        print(f"[warn] couldn't save initiative order (run schema.sql section 34?): {e}")
        return False
    return True


def get_initiative(user_id: str, initiative_id: int):
    """Single-initiative lookup by id - used by capture.py's
    _finish_capture_storage() to report which initiative a note actually
    landed in (name, not just the id) back to the chat UI. Returns None
    if it doesn't exist (deleted between resolving initiative_id and this
    lookup, or a bad id) rather than raising - this isn't a hard
    dependency of the capture flow, just extra display info, so a miss
    here shouldn't fail the whole request the way it would for a
    task lookup. `.single()` raises on zero rows (same convention
    as get_task elsewhere in this file), so that's caught here
    specifically instead of switching query styles just for this one
    optional lookup."""
    try:
        resp = (
            _db().table("initiative").select("*")
            .eq("id", initiative_id).eq("user_id", user_id).single().execute()
        )
        return resp.data
    except Exception:
        return None


def create_initiative(user_id: str, name: str, color: str = None) -> dict:
    """Raises ValueError if an initiative with this name already exists
    for this user (case-insensitive) - checked here in Python rather than
    catching a Postgres unique-violation, matching this file's existing
    straight-line style."""
    existing = get_initiatives(user_id)
    if any(i["name"].strip().lower() == name.strip().lower() for i in existing):
        raise ValueError(f"An initiative named '{name}' already exists.")
    resp = _db().table("initiative").insert({"user_id": user_id, "name": name, "color": color}).execute()
    return resp.data[0]


def update_initiative(user_id: str, initiative_id: int, **fields) -> dict:
    if fields:
        _db().table("initiative").update(fields).eq("id", initiative_id).eq("user_id", user_id).execute()
    resp = _db().table("initiative").select("*").eq("id", initiative_id).eq("user_id", user_id).single().execute()
    return resp.data


def delete_initiative(user_id: str, initiative_id: int) -> None:
    """interaction.initiative_id is ON DELETE SET NULL, so every note
    tagged with this initiative falls back to Uncategorized rather than
    being deleted or left dangling."""
    _db().table("initiative").delete().eq("id", initiative_id).eq("user_id", user_id).execute()


def get_initiative_by_name(user_id: str, name: str):
    """Case-insensitive exact-name lookup (ilike with no wildcards
    behaves as case-insensitive equality) - used by capture.py to resolve
    extraction.py's classified initiative name back to an id. Returns
    None if there's no match."""
    resp = _db().table("initiative").select("*").eq("user_id", user_id).ilike("name", name).execute()
    return resp.data[0] if resp.data else None


# ---------- Subscriptions & usage metering (schema.sql section 24, see entitlements.py) ----------

def get_subscription(user_id: str) -> dict:
    """Fetches the account's subscription row, creating a default 'free'
    one on first read - same create-on-first-read pattern as
    get_user_preference() above, so every existing account (which
    predates this table) transparently gets one without a migration
    backfill script."""
    resp = _db().table("subscription").select("*").eq("user_id", user_id).execute()
    if resp.data:
        return resp.data[0]
    resp = _db().table("subscription").insert({"user_id": user_id}).execute()
    return resp.data[0]


def upsert_subscription(user_id: str, **fields) -> dict:
    """Used by the billing webhook handler to write the whole
    provider-reported state at once (tier/status/provider ids/period
    end) - a webhook always knows the full current state, not a partial
    patch, so this mirrors that rather than offering field-by-field
    updaters."""
    row = {"user_id": user_id, "updated_at": datetime.now(timezone.utc).isoformat(), **fields}
    resp = _db().table("subscription").upsert(row).execute()
    return resp.data[0]


def get_usage_count(user_id: str, resource: str, period: str) -> int:
    """`period` is the first day of a calendar month (YYYY-MM-01) - see
    entitlements.py's _current_period(). Returns 0 for a month with no
    rows yet rather than creating one, since a pure read shouldn't have a
    write side effect."""
    resp = (
        _db().table("usage_counter").select("count")
        .eq("user_id", user_id).eq("resource", resource).eq("period", period)
        .execute()
    )
    return resp.data[0]["count"] if resp.data else 0


def increment_usage(user_id: str, resource: str, period: str) -> int:
    """Atomically bumps this month's counter for (user, resource) by one,
    creating the row if this is the first use this month. Uses Postgres's
    own upsert-with-increment (via the increment_usage_counter() SQL
    function, schema.sql section 24) rather than a read-then-write from
    Python, which would race under concurrent requests (e.g. two rapid
    captures) and could under-count. Returns the count AFTER
    incrementing."""
    resp = _db().rpc(
        "increment_usage_counter", {"p_user_id": user_id, "p_resource": resource, "p_period": period}
    ).execute()
    return resp.data


# ---------- Plans and payments (schema.sql section 58, billing.py, entitlements.py) ----------

_billing_seen = {"ok": False, "asked": 0.0}


def billing_supported() -> bool:
    return _supported(_billing_seen, "billing_subscription", "paid_until")


def add_usage(user_id: str, resource: str, period: str, amount: int) -> int:
    return _db().rpc("add_usage", {"p_user_id": user_id, "p_resource": resource, "p_period": period, "p_amount": amount}).execute().data


def get_billing_subscriptions(user_id: str) -> list:
    return _db().table("billing_subscription").select("*").eq("user_id", user_id).execute().data


def get_billing_subscription(subscription_id: str) -> Optional[dict]:
    rows = _db().table("billing_subscription").select("*").eq("id", subscription_id).execute().data
    return rows[0] if rows else None


def get_open_billing_subscriptions() -> list:
    """Every subscription that could still collect money. Someone who only opened the payment sheet is left out after two days."""
    recent = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    rows = _every(lambda: _db().table("billing_subscription").select("*").in_("status", ["created", "authenticated", "active", "pending", "halted", "paused"]))
    return [r for r in rows if r["status"] != "created" or r["created_at"] >= recent]


def add_billing_subscription(**fields) -> None:
    _db().table("billing_subscription").insert({"last_event_at": 0, "paid_until": None, "created_at": datetime.now(timezone.utc).isoformat(), **fields}).execute()


def update_billing_subscription(subscription_id: str, **fields) -> None:
    _db().table("billing_subscription").update(fields).eq("id", subscription_id).execute()


def payment_event_done(event_id: str) -> bool:
    rows = _db().table("payment_event").select("done").eq("id", event_id).execute().data
    return bool(rows and rows[0]["done"])


def add_payment_event(event_id: str, **fields) -> None:
    if not _db().table("payment_event").select("id").eq("id", event_id).execute().data:
        _db().table("payment_event").upsert({"id": event_id, "done": False, **fields}, on_conflict="id").execute()


def finish_payment_event(event_id: str) -> None:
    _db().table("payment_event").update({"done": True}).eq("id", event_id).execute()


def get_plan_grants() -> list:
    return _db().table("plan_grant").select("*").order("id", desc=True).execute().data


def get_plan_grant(email: str) -> Optional[dict]:
    rows = _db().table("plan_grant").select("*").eq("email", email.lower()).execute().data
    return rows[0] if rows else None


def set_plan_grant(email: str, until: Optional[str], note: str, granted_by: str, plan: str = "tester") -> None:
    which = {"plan": plan} if next_version_supported() else {}
    _db().table("plan_grant").upsert({"email": email.lower(), "until": until, "note": note, "granted_by": granted_by, **which}, on_conflict="email").execute()


def delete_plan_grant(grant_id: int) -> None:
    _db().table("plan_grant").delete().eq("id", grant_id).execute()


# ---------- Meetings (schema.sql section 59, meetings.py) ----------

_meetings_seen = {"ok": False, "asked": 0.0}


def meetings_supported() -> bool:
    return billing_supported() and _supported(_meetings_seen, "meeting", "card")


def create_meeting(user_id: str, **fields) -> dict:
    row = _encrypt_fields("meeting", {"user_id": user_id, "status": "recording", "seconds": 0, "checked": False, **fields})
    try:
        return _decrypt_row("meeting", _db().table("meeting").insert(row).execute().data[0])
    except Exception:  # noqa: BLE001 - two pieces at once: the other one made it
        if have := get_meeting_by_client(user_id, fields["client_id"]):
            return have
        raise


def _meetings(user_id: str, **match) -> list:
    query = _db().table("meeting").select("*").eq("user_id", user_id)
    for key, value in match.items():
        query = query.eq(key, value)
    return _decrypt_rows("meeting", query.order("started_at", desc=True).limit(500).execute().data)


def get_meetings(user_id: str) -> list:
    """Newest first."""
    return _meetings(user_id)


def get_meeting(user_id: str, meeting_id: int) -> Optional[dict]:
    return next(iter(_meetings(user_id, id=meeting_id)), None)


def get_meeting_by_client(user_id: str, client_id: str) -> Optional[dict]:
    return next(iter(_meetings(user_id, client_id=client_id)), None)


def get_meetings_being_written() -> list:
    return _db().table("meeting").select("id, user_id").eq("status", "working").execute().data


def update_meeting(user_id: str, meeting_id: int, **fields) -> None:
    _db().table("meeting").update(_encrypt_fields("meeting", fields, user_id)).eq("user_id", user_id).eq("id", meeting_id).execute()


def delete_meeting(user_id: str, meeting_id: int) -> None:
    _db().table("meeting").delete().eq("user_id", user_id).eq("id", meeting_id).execute()


def get_piece_numbers(user_id: str, meeting_id: int) -> dict:
    """{number: seconds} of the pieces that are written down."""
    rows = _db().table("meeting_piece").select("seq, seconds").eq("user_id", user_id).eq("meeting_id", meeting_id).execute().data
    return {r["seq"]: r["seconds"] for r in rows}


def get_meeting_pieces(user_id: str, meeting_id: int) -> list:
    if access.limited() and not get_meeting(user_id, meeting_id):
        return []
    rows = get_client().table("meeting_piece").select("*").eq("user_id", user_id).eq("meeting_id", meeting_id).order("seq").execute().data
    return _decrypt_rows("meeting_piece", rows)


def add_meeting_piece(user_id: str, meeting_id: int, seq: int, seconds: int, text: str) -> bool:
    """False when it was there already (sent twice)."""
    if seq in get_piece_numbers(user_id, meeting_id):
        return False
    row = _encrypt_fields("meeting_piece", {"user_id": user_id, "meeting_id": meeting_id, "seq": seq, "seconds": seconds, "text": text})
    try:
        _db().table("meeting_piece").insert(row).execute()
        return True
    except Exception:  # noqa: BLE001 - the other copy won
        if seq in get_piece_numbers(user_id, meeting_id):
            return False
        raise


def delete_meeting_pieces(user_id: str, meeting_id: int) -> None:
    _db().table("meeting_piece").delete().eq("user_id", user_id).eq("meeting_id", meeting_id).execute()


# ---------- Connected apps (schema.sql section 60, connections.py) ----------

class NotSetUp(Exception):
    """The tables of a migration aren't there (as opposed to: the database couldn't be reached)."""


_connections_seen = {"ok": False, "asked": 0.0}


def connections_supported() -> bool:
    return _supported(_connections_seen, "connection_log", "said")


def get_connection(user_id: str, connection_id: str) -> Optional[dict]:
    """None when there is none. NotSetUp only when the database itself says the table doesn't exist: any other trouble is raised, so
    that a hiccup is never mistaken for "no limits here"."""
    try:
        rows = get_client().table("connection").select("*").eq("user_id", user_id).eq("id", connection_id).execute().data
    except APIError as e:
        if e.code in ("PGRST205", "42P01"):
            raise NotSetUp from e
        raise
    return rows[0] if rows else None


def get_connections(user_id: str) -> list:
    rows = get_client().table("connection").select("*").eq("user_id", user_id).order("created_at").execute().data
    return [r for r in rows if not r.get("revoked_at") or (r.get("created_at") or "") > r["revoked_at"]]


def save_connection(user_id: str, connection_id: str, **fields) -> dict:
    """Makes it, or (connecting again) starts it over with what was chosen now. Sign-ins from before a disconnect stay dead."""
    row = {"id": connection_id, "user_id": user_id, "created_at": datetime.now(timezone.utc).isoformat(), **fields}
    return get_client().table("connection").upsert(row, on_conflict="id").execute().data[0]


def update_connection(user_id: str, connection_id: str, **fields) -> bool:
    return bool(get_client().table("connection").update(fields).eq("user_id", user_id).eq("id", connection_id).execute().data)


def add_connection_log(user_id: str, connection_id: str, tool: str, said: str, refused: bool) -> None:
    get_client().table("connection_log").insert(_encrypt_fields("connection_log", {
        "user_id": user_id, "connection_id": connection_id, "tool": tool, "said": said, "refused": refused})).execute()
    get_client().table("connection").update({"used_at": datetime.now(timezone.utc).isoformat()}).eq("user_id", user_id).eq("id", connection_id).execute()


def get_connection_log(user_id: str, connection_id: str = None, before: int = None, limit: int = 50) -> list:
    """Newest first; `before` an id for the next page."""
    q = get_client().table("connection_log").select("*").eq("user_id", user_id)
    if connection_id:
        q = q.eq("connection_id", connection_id)
    if before:
        q = q.lt("id", before)
    return _decrypt_rows("connection_log", q.order("id", desc=True).limit(limit).execute().data)


def prune_connection_log(user_id: str, before: str) -> None:
    get_client().table("connection_log").delete().eq("user_id", user_id).lt("created_at", before).execute()


# ---------- Shared spaces (schema.sql section 62; sharing.py decides who may do what) ----------

_sharing_seen = {"ok": False, "asked": 0.0}


def sharing_supported() -> bool:
    return _supported(_sharing_seen, "task", "assignee")


def get_membership(space_id: int, user_id: str) -> Optional[dict]:
    rows = _db().table("space_member").select("*").eq("initiative_id", space_id).eq("user_id", user_id).execute().data
    return _decrypt_row("space_member", rows[0]) if rows else None


def get_memberships(user_id: str) -> list:
    """The spaces of other people this person is in now."""
    return _db().table("space_member").select("initiative_id, owner_id, role").eq("user_id", user_id).is_("left_at", "null").execute().data


def get_members(owner_id: str, space_id: int = None) -> list:
    """Everyone who is or was in the owner's spaces, or in one of them."""
    if not sharing_supported():
        return []
    q = _db().table("space_member").select("*").eq("owner_id", owner_id)
    if space_id is not None:
        q = q.eq("initiative_id", space_id)
    return _decrypt_rows("space_member", q.order("joined_at").execute().data)


def get_active_members() -> set:
    """{(space id, user id)} of everyone in anybody's space now: for the reminders."""
    if not sharing_supported():
        return set()
    return {(r["initiative_id"], r["user_id"]) for r in _every(
        lambda: _db().table("space_member").select("initiative_id, user_id").is_("left_at", "null"), order=("initiative_id", "user_id"))}


def save_membership(space_id: int, user_id: str, owner_id: str, role: str, name: str, email: str) -> None:
    _db().table("space_member").upsert(_encrypt_fields("space_member", {
        "initiative_id": space_id, "user_id": user_id, "owner_id": owner_id, "role": role, "name": name, "email": email, "left_at": None,
        "joined_at": datetime.now(timezone.utc).isoformat()}, owner_id), on_conflict="initiative_id,user_id").execute()


def update_membership(owner_id: str, space_id: int, user_id: str, **fields) -> bool:
    """False when that person isn't in the space."""
    return bool(_db().table("space_member").update(fields).eq("owner_id", owner_id).eq("initiative_id", space_id).eq("user_id", user_id)
                .is_("left_at", "null").execute().data)


def unassign(owner_id: str, space_id: int, user_id: str) -> None:
    _db().table("task").update({"assignee": None}).eq("user_id", owner_id).eq("initiative_id", space_id).eq("assignee", user_id).execute()


def add_invite(owner_id: str, space_id: int, role: str, token_hash: str, expires_at: str) -> None:
    _db().table("space_invite").insert({"initiative_id": space_id, "owner_id": owner_id, "role": role, "token_hash": token_hash, "expires_at": expires_at}).execute()


def get_invites(owner_id: str, space_id: int) -> list:
    return _db().table("space_invite").select("id, role, expires_at, used_at").eq("owner_id", owner_id).eq("initiative_id", space_id).order("id").execute().data


def get_invite(token_hash: str) -> Optional[dict]:
    rows = _db().table("space_invite").select("*").eq("token_hash", token_hash).execute().data
    return rows[0] if rows else None


def use_invite(token_hash: str, user_id: str, now: str) -> bool:
    """Takes the link, once: of two people at the same moment only one gets a row back."""
    return bool(_db().table("space_invite").update({"used_by": user_id, "used_at": now}).eq("token_hash", token_hash).is_("used_at", "null")
                .gt("expires_at", now).execute().data)


def delete_invite(owner_id: str, space_id: int, invite_id: int) -> None:
    _db().table("space_invite").delete().eq("owner_id", owner_id).eq("initiative_id", space_id).eq("id", invite_id).execute()


# ---------- Google, and mail sent to be filed (schema.sql section 61, google_link.py, inbound_email.py) ----------

_google_seen = {"ok": False, "asked": 0.0}


def google_supported() -> bool:
    return _supported(_google_seen, "inbound_mail", "id")


def get_google_grants(user_id: str) -> list:
    return _decrypt_rows("google_grant", _db().table("google_grant").select("*").eq("user_id", user_id).execute().data)


def get_google_grant(user_id: str, feature: str) -> Optional[dict]:
    return next((g for g in get_google_grants(user_id) if g["feature"] == feature), None)


def save_google_grant(user_id: str, feature: str, **fields) -> None:
    _db().table("google_grant").upsert(_encrypt_fields("google_grant", {"user_id": user_id, "feature": feature, **fields}), on_conflict="user_id,feature").execute()


def delete_google_grant(user_id: str, feature: str) -> None:
    _db().table("google_grant").delete().eq("user_id", user_id).eq("feature", feature).execute()


def get_inbound_address(user_id: str) -> Optional[str]:
    rows = _db().table("inbound_address").select("address").eq("user_id", user_id).execute().data
    return rows[0]["address"] if rows else None


def set_inbound_address(user_id: str, address: str) -> None:
    _db().table("inbound_address").upsert({"user_id": user_id, "address": address}, on_conflict="user_id").execute()


def delete_inbound_address(user_id: str) -> None:
    _db().table("inbound_address").delete().eq("user_id", user_id).execute()


def get_inbound_user(address: str) -> Optional[str]:
    rows = _db().table("inbound_address").select("user_id").eq("address", address).execute().data
    return rows[0]["user_id"] if rows else None


def claim_inbound_mail(user_id: str, email_id: str) -> bool:
    """False when this email was filed already."""
    try:
        _db().table("inbound_mail").insert({"id": email_id, "user_id": user_id}).execute()
        return True
    except APIError as e:
        if e.code == _UNIQUE_VIOLATION:
            return False
        raise


def release_inbound_mail(user_id: str, email_id: str) -> None:
    _db().table("inbound_mail").delete().eq("user_id", user_id).eq("id", email_id).execute()


# ---------- Unified search index (schema.sql section 28, search_index.py) ----------

def upsert_search_chunks(user_id: str, rows: list) -> None:
    if not rows:
        return
    payload = [_encrypt_fields("search_chunk", {"user_id": user_id, **r}) for r in rows]
    for start in range(0, len(payload), 200):
        _db().table("search_chunk").upsert(
            payload[start:start + 200], on_conflict="user_id,kind,entity_id").execute()


def delete_search_chunks(user_id: str, kind: str, entity_ids: list) -> None:
    if entity_ids:
        _db().table("search_chunk").delete().eq("user_id", user_id).eq("kind", kind) \
            .in_("entity_id", list(entity_ids)).execute()


def has_search_chunks(user_id: str) -> bool:
    """Whether anything is saved that a question could be answered from."""
    return bool(_db().table("search_chunk").select("id").eq("user_id", user_id).limit(1).execute().data)


def get_search_chunk_keys(user_id: str) -> list:
    return _every(lambda: _db().table("search_chunk").select("kind, entity_id").eq("user_id", user_id))


def get_search_chunks(user_id: str, kinds=None, initiative_id=None,
                      date_from=None, date_to=None, person_id=None) -> list:
    """All chunks matching the filters, decrypted, WITHOUT embeddings -
    the keyword (BM25) side of hybrid search scores these in Python."""
    def query():
        q = (_db().table("search_chunk")
             .select("id, kind, entity_id, title, text, item_date, person_ids, initiative_id, meta")
             .eq("user_id", user_id))
        if kinds:
            q = q.in_("kind", list(kinds))
        if initiative_id is not None:
            q = q.eq("initiative_id", initiative_id)
        if date_from:
            q = q.gte("item_date", date_from)
        if date_to:
            q = q.lte("item_date", date_to)
        if person_id is not None:
            q = q.contains("person_ids", [str(person_id)])       # the client joins these as text: a number fails
        return q
    rows = _decrypt_rows("search_chunk", _every(query))
    for r in rows:
        if r.pop("note_hidden", False):          # the note may be in a space that may not be seen
            r["text"] = (r.get("text") or "").split("\nFrom a note on ")[0]
    if access.current().spaces is not None and any(r["kind"] == "note" for r in rows):
        closed = _part_closed(user_id)
        for r in rows:
            if r["kind"] == "note" and r["entity_id"] in closed:
                r["text"] = "\n".join(x for x in re.split(r"\n(?:What was said|Also said): ", r.get("text") or "")[0].split("\n") if not x.startswith("People: "))
                r["person_ids"] = []
    return rows


def match_search_chunks(user_id: str, query_embedding, k: int = 40, kinds=None,
                        initiative_id=None, date_from=None, date_to=None, person_id=None) -> list:
    """The ids of the closest chunks, nothing of what they say. In a limited view some of them may not be seen (search_index.search
    keeps only those get_search_chunks gave), so more are asked for."""
    k = k if access.current().spaces is None else max(k, 400)
    return _db().rpc("match_search_chunks", {
        "query_embedding": query_embedding, "filter_user_id": user_id, "match_count": k,
        "filter_kinds": list(kinds) if kinds else None, "filter_person_id": person_id,
        "filter_initiative_id": initiative_id, "date_from": date_from, "date_to": date_to,
    }).execute().data


# ---------- Background work that survives a restart (schema.sql section 55) ----------

_jobs_seen = {"ok": False, "asked": 0.0}


def jobs_supported() -> bool:
    """True once scripts/migration_55_jobs.sql has run. A yes is remembered; a no is asked again after ten minutes."""
    if _jobs_seen["ok"] or time.time() - _jobs_seen["asked"] < 600:
        return _jobs_seen["ok"]
    try:
        get_client().table("job").select("id").limit(1).execute()
        _jobs_seen["ok"] = True
    except Exception:
        _jobs_seen["asked"] = time.time()
    return _jobs_seen["ok"]


def add_job(user_id: str, kind: str, payload: dict) -> Optional[int]:
    """Notes down work to do later. `payload` is readable in the database: ids only, never someone's words."""
    if not jobs_supported():
        return None
    return _db().table("job").insert({"user_id": user_id, "kind": kind, "payload": payload}).execute().data[0]["id"]


def get_jobs(kind: str) -> list:
    if not jobs_supported():
        return []
    return _every(lambda: _db().table("job").select("id, user_id, payload").eq("kind", kind))


def delete_jobs(user_id: str, job_ids: list) -> None:
    for n in range(0, len(job_ids), 150):
        _db().table("job").delete().eq("user_id", user_id).in_("id", job_ids[n:n + 150]).execute()


# ---------- Boards: cards, what was logged on them, and what was put away on Home (schema.sql section 56) ----------

_boards_seen = {"ok": False, "asked": 0.0}


def boards_supported() -> bool:
    """True once scripts/migration_56_boards.sql has run (asked like jobs_supported)."""
    if _boards_seen["ok"] or time.time() - _boards_seen["asked"] < 600:
        return _boards_seen["ok"]
    try:
        get_client().table("surfaced").select("id").limit(1).execute()
        _boards_seen["ok"] = True
    except Exception:
        _boards_seen["asked"] = time.time()
    return _boards_seen["ok"]


def get_widgets(user_id: str, initiative_id: int = None, everywhere: bool = False) -> list:
    def query():
        q = _db().table("widget").select("*").eq("user_id", user_id)
        return q if everywhere else q.is_("initiative_id", "null") if initiative_id is None else q.eq("initiative_id", initiative_id)
    return _decrypt_rows("widget", _every(query, order=("position", "id")))


def get_widget(user_id: str, widget_id: int) -> Optional[dict]:
    rows = _db().table("widget").select("*").eq("user_id", user_id).eq("id", widget_id).execute().data
    return _decrypt_row("widget", rows[0]) if rows else None


def add_widgets(user_id: str, initiative_id: Optional[int], cards: list) -> list:
    rows = [_encrypt_fields("widget", {**c, "user_id": user_id, "initiative_id": initiative_id}) for c in cards]
    return _decrypt_rows("widget", _db().table("widget").insert(rows).execute().data) if rows else []


def update_widget(user_id: str, widget_id: int, **fields) -> None:
    _db().table("widget").update(_encrypt_fields("widget", fields, user_id)).eq("user_id", user_id).eq("id", widget_id).execute()


def delete_widget(user_id: str, widget_id: int) -> None:
    _db().table("widget").delete().eq("user_id", user_id).eq("id", widget_id).execute()


def get_item_logs(user_id: str, widget_ids: list, since: str) -> list:
    if access.limited():
        widget_ids = sorted(set(widget_ids) & {w["id"] for w in get_widgets(user_id, everywhere=True)})
    return _decrypt_rows("item_log", _every(lambda: get_client().table("item_log").select("id, widget_id, value, logged_on, created_at")
                                            .eq("user_id", user_id).in_("widget_id", widget_ids).gte("logged_on", since)))


def add_item_log(user_id: str, widget_id: int, value: list, logged_on: str) -> dict:
    row = _encrypt_fields("item_log", {"user_id": user_id, "widget_id": widget_id, "value": value, "logged_on": logged_on})
    return _decrypt_row("item_log", _db().table("item_log").insert(row).execute().data[0])


def delete_item_log(user_id: str, log_id: int) -> None:
    _db().table("item_log").delete().eq("user_id", user_id).eq("id", log_id).execute()


def get_surfaced(user_id: str) -> list:
    return _every(lambda: _db().table("surfaced").select("kind, entity_id, hidden_until").eq("user_id", user_id))


def set_surfaced(user_id: str, kind: str, entity_id: int, hidden_until: Optional[str]) -> None:
    _db().table("surfaced").upsert({"user_id": user_id, "kind": kind, "entity_id": entity_id, "hidden_until": hidden_until},
                                          on_conflict="user_id,kind,entity_id").execute()


# ---------- Documents, checklists of them, and links on items (schema.sql section 57, documents.py, links.py) ----------

_documents_seen = {"ok": False, "asked": 0.0}
_links_seen = {"ok": False, "asked": 0.0}
_private_seen = {"ok": False, "asked": 0.0}


def _supported(seen: dict, table: str, column: str) -> bool:
    """Is that column there? A yes is remembered; a no is asked again after ten minutes."""
    if seen["ok"] or time.time() - seen["asked"] < 600:
        return seen["ok"]
    try:
        get_client().table(table).select(column).limit(1).execute()
        seen["ok"] = True
    except Exception:
        seen["asked"] = time.time()
    return seen["ok"]


def documents_supported() -> bool:
    return _supported(_documents_seen, "document", "renew_task_id") and _supported(_links_seen, "task", "link")


def links_supported() -> bool:
    return _supported(_links_seen, "task", "link")


def get_documents(user_id: str, everything: bool = False) -> list:
    """Newest first. Files that live somewhere else (an old Drive import) are left out unless `everything`."""
    rows = _decrypt_rows("document", _every(lambda: _db().table("document").select("*").eq("user_id", user_id)))
    return sorted((d for d in rows if everything or (d.get("storage_path") and not d.get("hidden"))), key=lambda d: -d["id"])


def get_document(user_id: str, document_id: int) -> Optional[dict]:
    rows = _db().table("document").select("*").eq("user_id", user_id).eq("id", document_id).execute().data
    return _decrypt_row("document", rows[0]) if rows and rows[0].get("storage_path") and not rows[0].get("hidden") else None


def create_document(user_id: str, **fields) -> dict:
    row = _encrypt_fields("document", {"user_id": user_id, **fields})
    return _decrypt_row("document", _db().table("document").insert(row).execute().data[0])


def update_document(user_id: str, document_id: int, **fields) -> Optional[dict]:
    rows = _db().table("document").update(_encrypt_fields("document", fields, user_id)).eq("user_id", user_id).eq("id", document_id).execute().data
    return _decrypt_row("document", rows[0]) if rows else None


def delete_document(user_id: str, document_id: int) -> None:
    _db().table("document").delete().eq("user_id", user_id).eq("id", document_id).execute()


def get_bundles(user_id: str) -> list:
    if access.limited():
        return []        # a checklist names documents of every space
    return _decrypt_rows("bundle", _every(lambda: _db().table("bundle").select("*").eq("user_id", user_id)))


def add_bundle(user_id: str, title: str, items: list) -> dict:
    row = _encrypt_fields("bundle", {"user_id": user_id, "title": title, "items": items})
    return _decrypt_row("bundle", _db().table("bundle").insert(row).execute().data[0])


def update_bundle(user_id: str, bundle_id: int, title: str, items: list) -> None:
    _db().table("bundle").update(_encrypt_fields("bundle", {"title": title, "items": items}, user_id)).eq("user_id", user_id).eq("id", bundle_id).execute()


def delete_bundle(user_id: str, bundle_id: int) -> None:
    _db().table("bundle").delete().eq("user_id", user_id).eq("id", bundle_id).execute()


# ---------- Web Push subscriptions (schema.sql section 36, push_notify.py) ----------

MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10


def upsert_push_subscription(user_id: str, endpoint: str, p256dh: str, auth: str, timezone_name: str) -> None:
    """One row per device endpoint. Re-subscribing from the same device updates its keys and
    time zone (and re-assigns it if the browser is now signed in as someone else)."""
    now = datetime.now(timezone.utc).isoformat()
    _db().table("push_subscription").upsert(
        {"user_id": user_id, "endpoint": endpoint, "p256dh": p256dh, "auth": auth,
         "timezone": timezone_name, "updated_at": now},
        on_conflict="endpoint",
    ).execute()
    # Keep the newest few devices per user - an old phone that was replaced shouldn't pile up.
    rows = (_db().table("push_subscription").select("id")
            .eq("user_id", user_id).order("updated_at", desc=True).execute().data)
    stale = [r["id"] for r in rows[MAX_PUSH_SUBSCRIPTIONS_PER_USER:]]
    if stale:
        _db().table("push_subscription").delete().in_("id", stale).execute()


def delete_push_subscription(endpoint: str, user_id: Optional[str] = None) -> None:
    q = _db().table("push_subscription").delete().eq("endpoint", endpoint)
    if user_id:
        q = q.eq("user_id", user_id)
    q.execute()


def get_push_subscriptions(user_id: Optional[str] = None) -> list:
    q = _db().table("push_subscription").select("*")
    if user_id:
        q = q.eq("user_id", user_id)
    return q.execute().data


PUSH_PREF_COLUMNS = ("morning_on", "morning_time", "evening_on", "evening_time", "alarm_style")


def push_prefs_supported() -> bool:
    """True once push_subscription has the preference columns (scripts/migration_46_reminder_prefs.sql)."""
    try:
        get_client().table("push_subscription").select(",".join(PUSH_PREF_COLUMNS)).limit(1).execute()
    except Exception:
        return False
    return True


def get_push_prefs(user_id: str, endpoint: str) -> Optional[dict]:
    """This device's summary times and alarm choice (the defaults when the migration hasn't run), or None when the
    device isn't subscribed."""
    rows = (_db().table("push_subscription").select("*")
            .eq("user_id", user_id).eq("endpoint", endpoint).execute().data)
    if not rows:
        return None
    row = rows[0]
    defaults = {"morning_on": True, "morning_time": "09:00", "evening_on": True, "evening_time": "17:00", "alarm_style": False}
    return {k: row.get(k, defaults[k]) for k in PUSH_PREF_COLUMNS}


def set_push_prefs(user_id: str, endpoint: str, fields: dict) -> None:
    (_db().table("push_subscription").update(
        {**fields, "updated_at": datetime.now(timezone.utc).isoformat()})
     .eq("user_id", user_id).eq("endpoint", endpoint).execute())


def mark_push_sent(subscription_id: int, slot: str, local_date: str) -> None:
    """slot is '9am' or '5pm'."""
    _db().table("push_subscription").update({f"last_{slot}": local_date}).eq("id", subscription_id).execute()


def get_last_activity_day(user_id: str) -> Optional[str]:
    """The most recent day (YYYY-MM-DD, UTC) this person used the app, or None when none is recorded (schema.sql
    section 49). Used to see who has gone quiet (push_notify.send_inactivity_nudges)."""
    rows = (_db().table("user_activity_day").select("day").eq("user_id", user_id)
            .order("day", desc=True).limit(1).execute().data)
    return rows[0]["day"] if rows else None


def mark_nudged(user_id: str, local_date: str) -> None:
    """Remembers, on every device of this person, the day the come-back nudge was sent (schema.sql section 51)."""
    _db().table("push_subscription").update({"nudged_on": local_date}).eq("user_id", user_id).execute()


# ---------- Observability events (schema.sql section 35, observability.py) ----------

def insert_app_events(rows: list) -> None:
    for start in range(0, len(rows), 500):
        _db().table("app_event").insert(rows[start:start + 500]).execute()


def get_app_events(since_iso: str) -> list:
    """Every event since `since_iso`, oldest first, paged past PostgREST's
    1,000-row default cap."""
    out, start = [], 0
    while True:
        page = (
            _db().table("app_event").select("*")
            .gte("created_at", since_iso).order("created_at").range(start, start + 999).execute().data
        )
        out += page
        if len(page) < 1000:
            return out
        start += 1000


def delete_app_events_before(before_iso: str) -> None:
    _db().table("app_event").delete().lt("created_at", before_iso).execute()


def get_all_user_emails() -> dict:
    """{user_id: email} for every account - the admin page labels usage with it."""
    users, page = {}, 1
    while True:
        batch = _db().auth.admin.list_users(page=page, per_page=1000)
        for u in batch:
            users[u.id] = u.email
        if len(batch) < 1000:
            return users
        page += 1


def get_all_users() -> dict:
    """{user_id: {"email", "created_at", "last_sign_in_at"}} for every account - the admin page's
    "who isn't using it" list."""
    users, page = {}, 1
    while True:
        batch = _db().auth.admin.list_users(page=page, per_page=1000)
        for u in batch:
            users[u.id] = {"email": u.email, "created_at": str(u.created_at or ""),
                           "last_sign_in_at": str(u.last_sign_in_at or "") or None}
        if len(batch) < 1000:
            return users
        page += 1


def upsert_activity_days(rows: list) -> None:
    """[{user_id, day}] - a person used the app on that day (schema.sql section 49)."""
    for start in range(0, len(rows), 500):
        _db().table("user_activity_day").upsert(rows[start:start + 500], on_conflict="user_id,day").execute()


def get_activity_days() -> list:
    out, start = [], 0
    while True:
        page = _db().table("user_activity_day").select("user_id, day").range(start, start + 999).execute().data
        out += page
        if len(page) < 1000:
            return out
        start += 1000


def get_note_dates() -> list:
    """[{user_id, created_at}] for every saved note - dates only, never content - for the admin's Excel export
    (how many days each person has actually used the app)."""
    out, start = [], 0
    while True:
        page = (_db().table("interaction").select("user_id, created_at")
                .order("created_at").range(start, start + 999).execute().data)
        out += page
        if len(page) < 1000:
            return out
        start += 1000


def _paged(table: str, columns: str, *, since_iso=None, eq=None, order="created_at") -> list:
    out, start = [], 0
    while True:
        q = _db().table(table).select(columns)
        if since_iso:
            q = q.gte("created_at", since_iso)
        for k, v in (eq or {}).items():
            q = q.eq(k, v)
        page = q.order(order).range(start, start + 999).execute().data
        out += page
        if len(page) < 1000:
            return out
        start += 1000


def get_notes_since(since_iso: str) -> list:
    """[{user_id, created_at}] for notes saved since then - dates only, never content (the admin page's counts)."""
    return _paged("interaction", "user_id, created_at", since_iso=since_iso)


def get_tasks_since(since_iso: str) -> list:
    """[{user_id, created_at, list_id}] for to-dos (list_id null) and list items saved since then."""
    return _paged("task", "user_id, created_at, list_id", since_iso=since_iso)


def get_monthly_usage(resource: str) -> list:
    """[{user_id, period, count}]: how many times each person used `resource` in each calendar month (kept for good)."""
    return _paged("usage_counter", "user_id, period, count", eq={"resource": resource}, order="period")


def get_storage_by_user() -> list:
    """Per-user row counts and byte sizes (migration 43). Counts/sizes only, never content."""
    return _db().rpc("admin_storage_by_user").execute().data or []


if __name__ == "__main__":
    # Quick connectivity check: confirms env vars are set and the tables
    # from schema.sql exist.
    client = _db()
    resp = client.table("interaction").select("id").limit(1).execute()
    print("Connected to Supabase successfully. `interaction` table is reachable.")


# ---------- Feedback (schema.sql section 47) ----------

def insert_feedback(row: dict) -> dict:
    return _db().table("feedback").insert(row).execute().data[0]


def count_feedback_since(user_id: str, since_iso: str, kinds: list) -> int:
    resp = (_db().table("feedback").select("id", count="exact").eq("user_id", user_id)
            .in_("kind", kinds).gte("created_at", since_iso).limit(1).execute())
    return resp.count or 0


def get_last_feedback(user_id: str, kinds: list):
    """The newest feedback row of these kinds for this person, or None."""
    rows = (_db().table("feedback").select("kind, created_at, context").eq("user_id", user_id)
            .in_("kind", kinds).order("created_at", desc=True).limit(1).execute().data)
    return rows[0] if rows else None


def count_interactions(user_id: str) -> int:
    resp = _db().table("interaction").select("id", count="exact").eq("user_id", user_id).limit(1).execute()
    return resp.count or 0


def count_done_tasks(user_id: str) -> int:
    resp = _db().table("task").select("id", count="exact").eq("user_id", user_id).eq("status", "done").limit(1).execute()
    return resp.count or 0


def get_first_note_time(user_id: str) -> Optional[str]:
    rows = _db().table("interaction").select("created_at").eq("user_id", user_id).order("created_at").limit(1).execute().data
    return rows[0]["created_at"] if rows else None


def get_feedback(since_iso: str, include_snoozes: bool = False) -> list:
    """Every rating and reported problem since `since_iso`, newest first (snoozes - "Not now" taps - are bookkeeping, not
    feedback, unless `include_snoozes`: the admin page counts them)."""
    query = _db().table("feedback").select("*")
    if not include_snoozes:
        query = query.neq("kind", "snooze")
    return query.gte("created_at", since_iso).order("created_at", desc=True).limit(1000).execute().data


def update_feedback_status(feedback_id: int, status: str) -> None:
    _db().table("feedback").update({"status": status}).eq("id", feedback_id).execute()


# ---------- People (schema.sql section 52, people.py) ----------
# person.name / aliases / role / company / relation are plain text (matching needs them, like initiative.name);
# facts and the pending questions are encrypted.

_people_ok = False


def people_supported() -> bool:
    """True once the People tables exist (scripts/migration_52_people.sql). Until then the app behaves exactly as
    before: nothing is linked and the People screen says what to run. Only a yes is remembered."""
    global _people_ok
    if _people_ok:
        return True
    try:
        get_client().table("task_person").select("task_id").limit(1).execute()
        get_client().table("person_pending").select("id").limit(1).execute()
        get_client().table("person").select("relation").limit(1).execute()
    except Exception:
        return False
    _people_ok = True
    return True


_PERSON_COLUMNS = "id, name, aliases, relation, role, company, first_met_date, created_at"


def get_people(user_id: str) -> list:
    rows = get_client().table("person").select(_PERSON_COLUMNS).eq("user_id", user_id).order("name").execute().data
    everyone = [{**r, "aliases": r.get("aliases") if isinstance(r.get("aliases"), list) else [],
                 "relation": r.get("relation") or "", "role": r.get("role") or "", "company": r.get("company") or ""}
                for r in rows]
    return everyone if access.current().spaces is None else _people_in_view(user_id, everyone)


def _people_in_view(user_id: str, everyone: list) -> list:
    """The people who are mentioned in a space that may be seen (or in nothing at all, when things without a space may be). What is
    kept on the person themselves ("Sister", other names) has no source, so it is shown only when every mention of them may be seen."""
    everywhere: dict = {}
    for source, table, key in (("interaction", "interaction_person", "interaction_id"), ("task", "task_person", "task_id")):
        for item, person in _all_links(user_id, table, source, key, None):
            everywhere.setdefault(person, set()).add((source, item))
    seen = {(t, i) for t in ("interaction", "task") for i in get_ids(user_id, t)} - {("interaction", i) for i in _part_closed(user_id)}
    loose = access.current().allows(None)
    out = []
    for p in everyone:
        where = everywhere.get(p["id"], set())
        if where <= seen and (where or loose):
            out.append(p if loose else {**p, "aliases": [], "relation": "", "role": "", "company": "", "first_met_date": None})
        elif where & seen:
            out.append({**p, "aliases": [], "relation": "", "role": "", "company": "", "first_met_date": None})
    return out


def get_person(user_id: str, person_id: int) -> Optional[dict]:
    return next((p for p in get_people(user_id) if p["id"] == person_id), None)


def create_person(user_id: str, name: str, relation: str = "", first_met_date: str = None) -> dict:
    row = {"user_id": user_id, "name": name, "relation": relation or ""}
    if first_met_date:
        row["first_met_date"] = first_met_date
    made = _db().table("person").insert(row).execute().data[0]
    return {**made, "aliases": made.get("aliases") or [], "relation": made.get("relation") or "",
            "role": made.get("role") or "", "company": made.get("company") or ""}


def update_person(user_id: str, person_id: int, **fields) -> None:
    if fields:
        _db().table("person").update(fields).eq("id", person_id).eq("user_id", user_id).execute()


def delete_person(user_id: str, person_id: int) -> None:
    """Removes the person, their facts and their links. Notes and to-dos stay. The two old direct columns are
    cleared first, so this is safe even on a database whose old "on delete cascade" link wasn't changed."""
    for table in ("interaction", "task"):
        _db().table(table).update({"person_id": None}).eq("person_id", person_id).eq("user_id", user_id).execute()
    for table in ("interaction_person", "task_person", "person_fact"):
        _db().table(table).delete().eq("person_id", person_id).eq("user_id", user_id).execute()
    _db().table("person").delete().eq("id", person_id).eq("user_id", user_id).execute()


def _links(user_id: str, table: str, source: str, source_key: str, person_id: Optional[int], item_ids=None) -> list:
    pairs = _all_links(user_id, table, source, source_key, person_id, item_ids)
    if access.current().spaces is None:
        return pairs
    seen = get_ids(user_id, source) - (_part_closed(user_id) if source == "interaction" else set())
    return [x for x in pairs if x[0] in seen]


def _all_links(user_id: str, table: str, source: str, source_key: str, person_id: Optional[int], item_ids=None) -> list:
    """[(item_id, person_id)] from the link table plus the old direct person_id column: one person's, some items', or all."""
    def rows(name, key):
        def query(part=None):
            q = get_client().table(name).select(f"{key}, person_id").eq("user_id", user_id)
            if person_id is not None:
                q = q.eq("person_id", person_id)
            return q if part is None else q.in_(key, part)
        if item_ids is None:
            return _every(query, order=("person_id", key))
        ids = sorted(set(item_ids))
        return [r for n in range(0, len(ids), 150)
                for r in _every(lambda: query(ids[n:n + 150]), order=("person_id", key))]

    pairs = {(r[source_key], r["person_id"]) for r in rows(table, source_key)}
    pairs |= {(r["id"], r["person_id"]) for r in rows(source, "id") if r.get("person_id") is not None}
    return sorted(pairs)


def get_note_links(user_id: str, person_id: int = None, item_ids=None) -> list:
    return _links(user_id, "interaction_person", "interaction", "interaction_id", person_id, item_ids)


def get_task_links(user_id: str, person_id: int = None, item_ids=None) -> list:
    return _links(user_id, "task_person", "task", "task_id", person_id, item_ids)


def link_notes(user_id: str, person_id: int, note_ids: list) -> None:
    have = {i for i, _ in get_note_links(user_id, person_id)}
    rows = [{"user_id": user_id, "interaction_id": i, "person_id": person_id} for i in sorted(set(note_ids) - have)]
    if rows:
        _db().table("interaction_person").insert(rows).execute()


def link_tasks(user_id: str, person_id: int, task_ids: list) -> None:
    have = {i for i, _ in get_task_links(user_id, person_id)}
    rows = [{"user_id": user_id, "task_id": i, "person_id": person_id} for i in sorted(set(task_ids) - have)]
    if rows:
        _db().table("task_person").insert(rows).execute()


def unlink_person(user_id: str, person_id: int, note_ids: list = None, task_ids: list = None) -> None:
    for ids, table, source, key in ((note_ids, "interaction_person", "interaction", "interaction_id"),
                                    (task_ids, "task_person", "task", "task_id")):
        if ids:
            _db().table(table).delete().eq("user_id", user_id).eq("person_id", person_id).in_(key, list(ids)).execute()
            _db().table(source).update({"person_id": None}).eq("user_id", user_id).eq("person_id", person_id) \
                .in_("id", list(ids)).execute()


def existing_ids(user_id: str, table: str, ids: list) -> list:
    """Which of `ids` are this user's own rows - links are only ever made to those."""
    if not ids:
        return []
    rows = _db().table(table).select("id").eq("user_id", user_id).in_("id", list(ids)).execute().data
    return [r["id"] for r in rows]


_facts_v2_ok = False


def facts_v2_supported() -> bool:
    """True once scripts/migration_54_person_facts.sql has run (the kind, "since when" and reminder link on facts, and the
    third kind of question). Until then facts are stored as before. Only a yes is remembered."""
    global _facts_v2_ok
    if _facts_v2_ok:
        return True
    try:
        get_client().table("person_fact").select("kind, valid_from, task_id").limit(1).execute()
    except Exception:
        return False
    _facts_v2_ok = True
    return True


def get_facts(user_id: str, person_id: int = None, history: bool = False) -> list:
    """The facts that are true today, oldest first - or, with `history`, the ones that have stopped being true (a job
    that was replaced, an item that ended). A fact is current when it has no end date, or its end date is still ahead
    (a temporary fact: "on vacation till 4 January")."""
    columns = "id, person_id, attribute, subject, subject_name, value, source_type, source_id, observed_on, valid_to"
    if facts_v2_supported():
        columns += ", kind, valid_from, task_id"
    def query():
        q = get_client().table("person_fact").select(columns).eq("user_id", user_id)
        return q if person_id is None else q.eq("person_id", person_id)
    today = date.today().isoformat()
    rows = _decrypt_rows("person_fact", _every(query))
    if access.current().spaces is not None:      # a fact is as open as the note it came from; typed in by hand, it has no space
        seen, loose = get_ids(user_id, "interaction") - _part_closed(user_id), access.current().allows(None)
        rows = [r for r in rows if (r.get("source_id") in seen if r.get("source_type") == "interaction" else loose)]
    if history:
        return [r for r in rows if r.get("valid_to") and str(r["valid_to"])[:10] <= today]
    return [r for r in rows if not r.get("valid_to") or str(r["valid_to"])[:10] > today]


def add_fact(user_id: str, person_id: int, attribute: str, value: str, subject: str = "self", subject_name: str = None,
             source_type: str = "manual", source_id: int = None, observed_on: str = None, kind: str = None,
             valid_from: str = None, valid_to: str = None, task_id: int = None) -> int:
    row = {"user_id": user_id, "person_id": person_id, "attribute": attribute, "subject": subject,
           "subject_name": subject_name, "value": value, "source_type": source_type, "source_id": source_id,
           "observed_on": observed_on}
    if valid_to:
        row["valid_to"] = valid_to
    if facts_v2_supported():
        row.update({"kind": kind, "valid_from": valid_from or observed_on, "task_id": task_id})
    return _db().table("person_fact").insert(_encrypt_fields("person_fact", row)).execute().data[0]["id"]


def update_fact_value(user_id: str, fact_id: int, value: str) -> None:
    _db().table("person_fact").update(_encrypt_fields("person_fact", {"value": value}, user_id)) \
        .eq("id", fact_id).eq("user_id", user_id).execute()


def update_fact(user_id: str, fact_id: int, **fields) -> None:
    """Plain (unencrypted) columns only: valid_to, task_id..."""
    if fields:
        _db().table("person_fact").update(fields).eq("id", fact_id).eq("user_id", user_id).execute()


def supersede_fact(user_id: str, fact_id: int, by_id: Optional[int], on_date: str) -> None:
    """Closes a fact as of `on_date`; `by_id` is the fact that replaced it (None when it simply ended)."""
    _db().table("person_fact").update({"valid_to": on_date, "superseded_by": by_id}) \
        .eq("id", fact_id).eq("user_id", user_id).execute()


def delete_facts(user_id: str, fact_ids: list) -> None:
    """Deletes facts; anything one of them had replaced becomes current again."""
    if not fact_ids:
        return
    _db().table("person_fact").update({"valid_to": None, "superseded_by": None}) \
        .eq("user_id", user_id).in_("superseded_by", list(fact_ids)).execute()
    _db().table("person_fact").delete().eq("user_id", user_id).in_("id", list(fact_ids)).execute()


def get_fact_ids_from_notes(user_id: str, note_ids: list) -> list:
    if not note_ids:
        return []
    rows = _db().table("person_fact").select("id").eq("user_id", user_id).eq("source_type", "interaction") \
        .in_("source_id", list(note_ids)).execute().data
    return [r["id"] for r in rows]


def move_facts(user_id: str, from_person: int, to_person: int) -> None:
    _db().table("person_fact").update({"person_id": to_person}).eq("user_id", user_id) \
        .eq("person_id", from_person).execute()


def add_pending(user_id: str, kind: str, name: str, payload: str) -> int:
    row = {"user_id": user_id, "kind": kind, "name": name, "payload": payload}
    return _db().table("person_pending").insert(_encrypt_fields("person_pending", row)).execute().data[0]["id"]


def get_pending(user_id: str) -> list:
    if access.limited():
        return []
    rows = _db().table("person_pending").select("id, kind, name, payload, created_at").eq("user_id", user_id) \
        .order("id").execute().data
    return _decrypt_rows("person_pending", rows)


def update_pending(user_id: str, pending_id: int, payload: str) -> None:
    _db().table("person_pending").update(_encrypt_fields("person_pending", {"payload": payload}, user_id)) \
        .eq("id", pending_id).eq("user_id", user_id).execute()


def delete_pending(user_id: str, pending_id: int) -> None:
    _db().table("person_pending").delete().eq("id", pending_id).eq("user_id", user_id).execute()


def get_follower_note_ids(user_id: str, note_ids: list) -> list:
    """The notes that point at these ones (one message, several spaces) - deleted along with them."""
    if not note_ids or not source_links_supported():
        return []
    rows = _db().table("interaction").select("id").eq("user_id", user_id).in_("source_id", list(note_ids)).execute().data
    return [r["id"] for r in rows]


def get_note_date_map(user_id: str) -> dict:
    rows = _every(lambda: _db().table("interaction").select("id, date").eq("user_id", user_id))
    return {r["id"]: r.get("date") for r in rows}


def get_open_task_ids(user_id: str) -> set:
    rows = _every(lambda: _db().table("task").select("*").eq("user_id", user_id).eq("status", "open"))
    return {r["id"] for r in rows if r.get("repeat") != "yearly"}   # birthdays are dates, not things to do


# ---------- Free seats and the waitlist (schema.sql section 53) ----------

def get_seat_claims() -> list:
    """[{user_id, email, kind, claimed_at}] - every account and how it got in (existing / invited / test / new)."""
    return _paged("seat_claim", "user_id, email, kind, claimed_at", order="claimed_at")


def get_seat_claim(user_id: str):
    rows = _db().table("seat_claim").select("kind").eq("user_id", user_id).limit(1).execute().data
    return rows[0]["kind"] if rows else None


def count_new_seats() -> int:
    resp = _db().table("seat_claim").select("user_id", count="exact").eq("kind", "new").limit(1).execute()
    return resp.count or 0


def claim_seat(user_id: str, email: str, kind: str, cap: int) -> dict:
    """Takes a seat (or finds the one the person already has), under a lock. {"ok", "kind", "used", "new"}."""
    return _db().rpc("claim_seat", {"p_user": user_id, "p_email": email or "", "p_kind": kind, "p_cap": cap}).execute().data


def add_waitlist(email: str, source: str) -> bool:
    """Adds an email to the waitlist. False if it was already there (one row per address, ignoring case)."""
    email = (email or "").strip().lower()
    existing = _db().table("waitlist").select("id").ilike("email", email).limit(1).execute().data
    if existing:
        return False
    try:
        _db().table("waitlist").insert({"email": email, "source": source}).execute()
    except Exception as e:  # noqa: BLE001 - two requests at once: the unique index says it is already there
        if "duplicate" in str(e).lower() or "23505" in str(e):
            return False
        raise
    return True


def get_waitlist() -> list:
    return _paged("waitlist", "email, source, created_at, admitted_at", order="created_at")


def set_waitlist_admitted(email: str, admitted: bool) -> bool:
    """Marks an address as let in (or takes it back). False if it is not on the waitlist."""
    email = (email or "").strip().lower()
    rows = _db().table("waitlist").select("id").ilike("email", email).limit(1).execute().data
    if not rows:
        return False
    stamp = datetime.now(timezone.utc).isoformat() if admitted else None
    _db().table("waitlist").update({"admitted_at": stamp}).eq("id", rows[0]["id"]).execute()
    return True


def is_waitlist_admitted(email: str) -> bool:
    email = (email or "").strip().lower()
    rows = _db().table("waitlist").select("admitted_at").ilike("email", email).limit(1).execute().data
    return bool(rows and rows[0].get("admitted_at"))


# ---------- Changes made offline (schema.sql section 65; sync.py) ----------

_offline_seen = {"ok": False, "asked": 0.0}


def offline_supported() -> bool:
    return _supported(_offline_seen, "sync_op", "op_id")


def claim_sync_op(user_id: str, op_id: str) -> bool:
    """True for the first one to ask, and for nobody after that."""
    return bool(_db().table("sync_op").upsert({"user_id": user_id, "op_id": op_id}, on_conflict="user_id,op_id", ignore_duplicates=True).execute().data)


def get_sync_op(user_id: str, op_id: str) -> Optional[dict]:
    rows = _db().table("sync_op").select("*").eq("user_id", user_id).eq("op_id", op_id).execute().data
    return rows[0] if rows else None


def finish_sync_op(user_id: str, op_id: str, result_id: Optional[int]) -> None:
    _db().table("sync_op").update({"done": True, "result_id": result_id}).eq("user_id", user_id).eq("op_id", op_id).execute()


def release_sync_op(user_id: str, op_id: str) -> None:
    _db().table("sync_op").delete().eq("user_id", user_id).eq("op_id", op_id).execute()


def forget_sync_ops(user_id: str, before: str) -> None:
    _db().table("sync_op").delete().eq("user_id", user_id).lt("created_at", before).execute()


# ---------- Reminders by email (email_reminders.py, schema.sql section 66) ----------

_email_seen = {"ok": False, "asked": 0.0}


def email_reminders_supported() -> bool:
    return _supported(_email_seen, "email_pref", "user_id")


def get_tasks_to_email() -> list:
    """Everybody's open to-dos whose reminder also goes out by email. Read by the reminder job every minute."""
    return _decrypt_rows("task", _every(lambda: _db().table("task").select("*, item_list(name, emoji, user_id)").eq("remind_email", True).eq("status", "open")))


def _swap(query, column: str, was):
    """Only if it is still what was read: of two jobs running at once, one gets it."""
    return bool((query.is_(column, "null") if was is None else query.eq(column, was)).execute().data)


def claim_email(task_id: int, was: Optional[str], key: str) -> bool:
    return _swap(_db().table("task").update({"emailed_key": key}).eq("id", task_id), "emailed_key", was)


def release_email(task_id: int, key: str, was: Optional[str]) -> None:
    _swap(_db().table("task").update({"emailed_key": was}).eq("id", task_id), "emailed_key", key)


def get_email_prefs(morning: bool = False) -> list:
    def rows():
        q = _db().table("email_pref").select("*")
        return q.eq("morning_on", True) if morning else q
    return _every(rows, ("user_id",))


def get_email_pref(user_id: str) -> Optional[dict]:
    rows = _db().table("email_pref").select("*").eq("user_id", user_id).execute().data
    return rows[0] if rows else None


def set_email_pref(user_id: str, **fields) -> None:
    """Made when it isn't there yet."""
    _db().table("email_pref").upsert({"user_id": user_id, "updated_at": datetime.now(timezone.utc).isoformat(), **fields}, on_conflict="user_id").execute()


def count_email(user_id: str, day: str, count: int) -> None:
    _db().table("email_pref").update({"count_day": day, "count_sent": count}).eq("user_id", user_id).execute()


def claim_morning(user_id: str, was, day: str) -> bool:
    return _swap(_db().table("email_pref").update({"morning_sent": day}).eq("user_id", user_id), "morning_sent", was)


def release_morning(user_id: str, was) -> None:
    _db().table("email_pref").update({"morning_sent": was}).eq("user_id", user_id).execute()


def get_confirmed_email(user_id: str) -> str:
    """The account's address, or '' when nobody has shown it is theirs."""
    user = _db().auth.admin.get_user_by_id(user_id).user
    return (user.email or "") if getattr(user, "email_confirmed_at", None) else ""


# ---------- Saved chats (schema.sql section 67, api/routers/conversations.py) ----------

_next_seen = {"ok": False, "asked": 0.0}


def next_version_supported() -> bool:
    """scripts/migration_67_next_version.sql has run: saved chats, stand-in names, my own context, plan interest, Slack."""
    return _supported(_next_seen, "slack_grant", "user_id")


def get_conversations(user_id: str) -> list:
    """Every chat without its messages, newest first."""
    rows = _db().table("conversation").select("id, title, message_count, space_id, version, updated_at").eq("user_id", user_id).order("updated_at", desc=True).limit(500).execute().data
    return _decrypt_rows("conversation", rows)


def get_conversation(user_id: str, conversation_id: str) -> Optional[dict]:
    rows = _db().table("conversation").select("*").eq("user_id", user_id).eq("id", conversation_id).execute().data
    return _decrypt_row("conversation", rows[0]) if rows else None


def add_conversation(user_id: str, conversation_id: str, **fields) -> bool:
    """False when that id is taken already."""
    row = _encrypt_fields("conversation", {"id": conversation_id, "user_id": user_id, "version": 1, "updated_at": datetime.now(timezone.utc).isoformat(), **fields})
    return bool(_db().table("conversation").upsert(row, on_conflict="id", ignore_duplicates=True).execute().data)


def save_conversation(user_id: str, conversation_id: str, version: int, **fields) -> bool:
    """Only if it is still the version that was read."""
    row = _encrypt_fields("conversation", {"version": version + 1, "updated_at": datetime.now(timezone.utc).isoformat(), **fields}, user_id)
    return bool(_db().table("conversation").update(row).eq("user_id", user_id).eq("id", conversation_id).eq("version", version).execute().data)


def delete_conversation(user_id: str, conversation_id: str) -> None:
    _db().table("conversation").delete().eq("user_id", user_id).eq("id", conversation_id).execute()


# ---------- Stand-ins for names (names_hidden.py, schema.sql section 67) ----------

def hides_names(user_id: str) -> bool:
    rows = _db().table("user_preference").select("*").eq("user_id", user_id).execute().data
    return not rows or rows[0].get("hide_names") is not False


def get_name_aliases(user_id: str) -> list:
    return _decrypt_rows("name_alias", _db().table("name_alias").select("alias, kind, value").eq("user_id", user_id).execute().data)


def add_name_aliases(user_id: str, rows: list) -> None:
    """A stand-in that is taken already stays as it is."""
    _db().table("name_alias").upsert([_encrypt_fields("name_alias", {**r, "user_id": user_id}) for r in rows], on_conflict="user_id,alias", ignore_duplicates=True).execute()


def delete_name_aliases(user_id: str, aliases: list) -> None:
    _db().table("name_alias").delete().eq("user_id", user_id).in_("alias", aliases).execute()


# ---------- My context, plan requests and Slack (schema.sql section 67) ----------

def get_my_context(user_id: str) -> dict:
    rows = _db().table("my_context").select("about, parts").eq("user_id", user_id).execute().data
    return _decrypt_rows("my_context", rows)[0] if rows else {}


def save_my_context(user_id: str, **fields) -> None:
    fields["updated_at"] = datetime.now(timezone.utc).isoformat()
    _db().table("my_context").upsert(_encrypt_fields("my_context", {"user_id": user_id, **fields}), on_conflict="user_id").execute()


def get_plan_interest(user_id: str) -> Optional[str]:
    rows = _db().table("plan_interest").select("plan").eq("user_id", user_id).execute().data
    return rows[0]["plan"] if rows else None


def get_all_plan_interest() -> list:
    return _db().table("plan_interest").select("email, plan, created_at").order("created_at", desc=True).execute().data


def save_plan_interest(user_id: str, email: str, plan: str) -> None:
    _db().table("plan_interest").upsert({"user_id": user_id, "email": email, "plan": plan}, on_conflict="user_id").execute()


def get_slack_grant(user_id: str) -> Optional[dict]:
    rows = _db().table("slack_grant").select("*").eq("user_id", user_id).execute().data
    return _decrypt_rows("slack_grant", rows)[0] if rows else None


def save_slack_grant(user_id: str, **fields) -> None:
    _db().table("slack_grant").upsert(_encrypt_fields("slack_grant", {"user_id": user_id, **fields}), on_conflict="user_id").execute()


def delete_slack_grant(user_id: str) -> None:
    _db().table("slack_grant").delete().eq("user_id", user_id).execute()
