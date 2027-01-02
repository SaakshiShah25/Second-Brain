"""
search_index.py — The unified retrieval index: one searchable layer over
the user's notes, follow-ups and people.

Write side ("indexer")
    Every source row becomes a short, self-contained chunk of text plus
    filterable metadata (date, initiative, people involved), embedded with Cohere and stored
    in `search_chunk` (schema.sql section 28). Chunks are DERIVED data: the
    source tables stay the truth, chunks are rebuilt from them on every
    write (enqueue(), from a background worker) and wholesale by
    reindex_user(). Each piece of work is also written to the `job` table
    (section 55), so a restart loses nothing: resume() picks it up.

Read side ("search")
    Hybrid retrieval, then rerank:
      1. vector similarity in SQL (match_search_chunks) - finds meaning
         ("worried about cost" ~ "pricing concerns");
      2. BM25 keyword scoring in Python over the decrypted chunk text -
         finds exact things embeddings blur (names, "INV-031", amounts);
         in Python because chunk text is encrypted at rest;
      3. reciprocal-rank fusion of the two lists, then Cohere's reranker
         orders the top candidates by how well they actually answer.
    Filters (kinds, initiative, person, date range) apply to both sides.
"""


import math
import os
import queue
import re
import threading
from collections import Counter
from datetime import datetime, timezone
from typing import Optional

import db
import embeddings
import observability
import text_utils
import wording

KINDS = ("note", "task", "person", "document")


# ---------------------------------------------------------------- chunk text

def _join(label: str, items) -> str:
    items = [str(i) for i in (items or []) if i]
    return f"{label}: " + "; ".join(items) if items else ""


def _who(involved: list) -> str:
    """"People: Priya, Rohan" - so a search for a name finds a note that only says "she"."""
    return _join("People", [p["name"] for p in involved or []])


def _clean() -> bool:
    return os.environ.get("CLEAN_CHUNKS", "on").strip().lower() != "off"


def _also_said(raw_text: str, lines: list) -> str:
    """The sentences of a message that nothing saved from it already says. A chunk then holds each thing once and its own subject only,
    and still nothing the person wrote is out of reach."""
    said = "\n".join(str(x) for x in lines if x)
    have, plain = text_utils.content_stems(said), said.replace(",", "")
    left = []
    for sentence in re.split(r"(?<=[.!?])\s+|\n+", raw_text or ""):
        words = text_utils.content_stems(sentence)
        numbers = re.findall(r"\d+", sentence.replace(",", ""))
        if (words or numbers) and (len(words & have) < 0.8 * len(words) or any(x not in plain for x in numbers)):
            left.append(sentence.strip())
    return " ".join(left)[:2500]


def _note_chunk(n: dict, involved: list = None, saved_from: list = None) -> dict:
    """`saved_from`: what else was saved from the same message (db.get_saved_from)."""
    initiative = (n.get("initiative") or {}).get("name")
    title = f"Note · {n.get('date') or 'undated'}" + (f" · {initiative}" if initiative else "")
    if _clean():
        also = _also_said(n.get("raw_text"), [n.get("summary"), *(n.get("decisions") or []), *(n.get("concerns") or []), *(saved_from or [])])
        words = f"Also said: {also}" if also else ""
    else:
        words = f"What was said: {(n.get('raw_text') or '')[:2500]}"
    text = "\n".join(p for p in [
        title,
        f"Written by {n['added_by_name']}, not by you" if n.get("added_by_name") else "",
        _who(involved),
        f"Location: {n['location']}" if n.get("location") else "",
        f"Summary: {n.get('summary') or ''}",
        _join("Decisions", n.get("decisions")),
        _join("Concerns", n.get("concerns")),
        _join("Topics", n.get("topics")),
        words,
    ] if p)
    return {"kind": "note", "entity_id": n["id"], "title": title, "text": text, "item_date": n.get("date"),
            "person_ids": [p["id"] for p in involved or []], "initiative_id": n.get("initiative_id"), "meta": {}}


def _task_chunk(t: dict, involved: list = None) -> dict:
    inter = t.get("interaction") or {}
    lst = t.get("item_list") or {}
    if lst:
        title = f"{lst.get('name')} · {t.get('description', '')[:60]}"
        head = f"Item in the list \"{lst.get('name')}\" ({'done' if t.get('status') == 'done' else 'open'})"
    else:
        owner = f"{t['assignee_name']} is to do this" if t.get("assignee_name") else "I owe this" if t.get("owner") == "me" else "Someone else owes this to me"
        title = f"Task · {t.get('description', '')[:60]}"
        head = f"Task ({t.get('status')}) - {owner}"
    when = (f", due {t['due_date']}" + (f" at {str(t['due_time'])[:5]}" if t.get("due_time") else "")
            if t.get("due_date") else ("" if lst else ", no due date"))
    text = "\n".join(p for p in [
        head + when + (f", repeats {t['repeat']}" if t.get("repeat") else ""),
        t.get("description", ""),
        t.get("detail") or "",
        f"Added by {t['added_by_name']}" if t.get("added_by_name") else "",
        _join("Link", [str(x) for x in ((t.get("link") or {}).get("source"), f"{t['link']['minutes']} minutes" if (t.get("link") or {}).get("minutes") else "",
                                        f"suggested by {t['link']['by']}" if (t.get("link") or {}).get("by") else "") if x]),
        _who(involved),
        f"From a note on {inter.get('date')}: {inter.get('summary') or ''}" if inter else "",
    ] if p)
    return {"kind": "task", "entity_id": t["id"], "title": title, "text": text,
            "item_date": t.get("due_date") or inter.get("date") or (t.get("created_at") or "")[:10] or None,
            "person_ids": [p["id"] for p in involved or []],
            "initiative_id": t.get("initiative_id") or (inter.get("initiative") or {}).get("id"),
            "meta": {"status": t.get("status"), "owner": t.get("owner"), "list": lst.get("name")}}


def _person_chunk(p: dict, facts: list) -> dict:
    import people  # here, not at the top: people.py imports this module

    title = p["name"] + (f" · {p['relation']}" if p.get("relation") else "")
    text = "\n".join(x for x in [
        f"Person: {title}",
        _join("Also called", p.get("aliases")),
        f"Role: {p['role']}" if p.get("role") else "",
        f"Company: {p['company']}" if p.get("company") else "",
        _join("Known", [people.fact_text(f) for f in facts]),
    ] if x)
    return {"kind": "person", "entity_id": p["id"], "title": title, "text": text, "item_date": None,
            "person_ids": [p["id"]], "initiative_id": None, "meta": {}}


def _document_chunk(d: dict) -> dict:
    """Only files the person asked to have read. The text is a short digest with ID numbers already masked (documents.py)."""
    import documents

    title = documents.named(d)
    text = "\n".join(x for x in [
        f"Document: {title}", f"Category: {d['category']}", d.get("description") or "", _join("Tags", d.get("tags")),
        f"Valid until {d['expiry_date']}" if d.get("expiry_date") else "", f"What it says: {d['extracted_text']}" if d.get("extracted_text") else ""] if x)
    return {"kind": "document", "entity_id": d["id"], "title": title, "text": text, "item_date": d.get("issue_date"),
            "person_ids": [d["person_id"]] if d.get("person_id") else [], "initiative_id": d.get("initiative_id"), "meta": {}}


def _people_links(user_id: str, wanted: Optional[dict] = None) -> tuple:
    """(people by id, {note id: [people]}, {task id: [people]}) - all empty until the People tables exist. With
    `wanted`, only the links of those notes and tasks are read."""
    if not db.people_supported():
        return {}, {}, {}
    known = {p["id"]: p for p in db.get_people(user_id)}
    maps = []
    for kind, read in (("note", db.get_note_links), ("task", db.get_task_links)):
        ids = None if wanted is None or wanted.get(kind, ()) is None else wanted.get(kind) or set()
        by_item: dict = {}
        for item_id, person_id in (read(user_id, item_ids=ids) if ids is None or (ids and known) else []):
            if person_id in known:
                by_item.setdefault(item_id, []).append(known[person_id])
        maps.append(by_item)
    return known, maps[0], maps[1]


def _build(user_id: str, wanted: Optional[dict] = None) -> list:
    """The chunks an AI may read (they are embedded), then those of private spaces, marked so they never are (privacy.py). The first
    are built from a view without the private spaces, so a to-do can't bring along the private note it came from."""
    import privacy      # here, not at the top: it imports this module

    with privacy.for_ai(user_id) as seen:
        chunks = _chunks(user_id, wanted)
    if not seen.limited:
        return chunks
    closed = db.get_private_spaces(user_id)
    rest = {k: v for k, v in (wanted or {"note": None, "task": None, "document": None}).items() if k != "person"}
    return chunks + [{**c, "private": True} for c in (_chunks(user_id, rest) if rest else []) if c["initiative_id"] in closed]


def _chunks(user_id: str, wanted: Optional[dict] = None) -> list:
    """Chunks for the given {kind: {ids}} (or everything when None). Only the wanted rows are read: indexing one new
    note must not cost more as the account grows."""
    def ids(kind):
        return None if wanted is None or wanted.get(kind, ()) is None else wanted.get(kind) or set()

    def want(kind):
        return ids(kind) is None or bool(ids(kind))

    chunks = []
    known, note_people, task_people = _people_links(user_id, wanted)
    if want("note"):
        notes = db.get_all_interactions_with_context(user_id, ids=ids("note"))
        saved = db.get_saved_from(user_id, [n["id"] for n in notes if n.get("raw_text")]) if _clean() else {}
        chunks += [_note_chunk(n, note_people.get(n["id"]), saved.get(n["id"])) for n in notes]
    if want("task"):
        chunks += [_task_chunk(t, task_people.get(t["id"]))
                   for t in db.get_all_tasks_with_context(user_id, ids=ids("task"))]
    people_wanted = known if wanted is None else {i: known[i] for i in ids("person") if i in known}
    if people_wanted:
        facts: dict = {}
        one = next(iter(people_wanted)) if len(people_wanted) == 1 else None
        for f in db.get_facts(user_id, one):
            facts.setdefault(f["person_id"], []).append(f)
        chunks += [_person_chunk(p, facts.get(i, [])) for i, p in people_wanted.items()]
    if want("document") and db.documents_supported():
        chunks += [_document_chunk(d) for d in db.get_documents(user_id)
                   if not d.get("locked") and (ids("document") is None or d["id"] in ids("document"))]
    return chunks


def _write(user_id: str, chunks: list) -> bool:
    """Saves the chunks. False when some could not be embedded: those are found by their words, not yet by meaning."""
    if not chunks:
        return True
    private = [bool(c.pop("private", False)) for c in chunks]
    made = iter(embeddings.compute_embeddings([c["text"] for c, p in zip(chunks, private) if not p], user_id=user_id))
    vectors = [None if p else next(made) for p in private]
    now = datetime.now(timezone.utc).isoformat()
    for c, v in zip(chunks, vectors):
        c["embedding"] = v
        c["updated_at"] = now  # the column default only applies on insert, not on upsert-update
    db.upsert_search_chunks(user_id, chunks)
    return all(v is not None or p for v, p in zip(vectors, private)) or not embeddings.configured()


def prune(user_id: str) -> int:
    """Removes chunks whose source row no longer exists (deleted notes and
    their cascaded tasks), plus any chunk of a kind this app no longer
    indexes. Cheap: compares ids, no embeddings."""
    live = {
        "note": db.get_ids(user_id, "interaction"),
        "task": db.get_ids(user_id, "task"),
        "person": db.get_ids(user_id, "person") if db.people_supported() else set(),
        "document": {d["id"] for d in db.get_documents(user_id) if not d.get("locked")} if db.documents_supported() else set(),
    }
    stale: dict = {}
    for row in db.get_search_chunk_keys(user_id):
        if row["entity_id"] not in live.get(row["kind"], set()):
            stale.setdefault(row["kind"], []).append(row["entity_id"])
    for kind, ids in stale.items():
        db.delete_search_chunks(user_id, kind, ids)
    return sum(len(v) for v in stale.values())


def reindex_user(user_id: str) -> int:
    """Rebuilds every chunk for one account (backfill / repair)."""
    chunks = _build(user_id)
    _write(user_id, chunks)
    prune(user_id)
    return len(chunks)


# ---------------------------------------------------------------- background updates

RETRY_AFTER = (30, 120, 600, 3600)   # seconds before trying failed work again; after the last one it waits for a restart

_queue: "queue.Queue[dict]" = queue.Queue()
_worker_started = False
_worker_lock = threading.Lock()


def _start_worker() -> None:
    global _worker_started
    with _worker_lock:
        if not _worker_started:
            threading.Thread(target=_worker, daemon=True).start()
            _worker_started = True


def enqueue(user_id: str, kind: str, entity_ids, prune_after: bool = False) -> None:
    """Schedules (re)indexing after a write; the slow part happens in the background. The work is noted in the `job`
    table first (one quick insert), so it still happens if the server stops before getting to it. Safe to call with
    ids that were just deleted (they're simply skipped, and prune_after cleans up)."""
    ids = [entity_ids] if isinstance(entity_ids, int) else [i for i in (entity_ids or []) if i is not None]
    if not ids and not prune_after:
        return
    work = {"kind": kind, "ids": ids, "prune": prune_after}
    try:
        job_id = db.add_job(user_id, "index", work)
    except Exception as e:  # noqa: BLE001 - the write itself has succeeded; it is indexed from memory instead
        observability.error("search index job (saving)", e, extra={"user": user_id}, alert_admin=False)
        job_id = None
    _queue.put({**work, "user_id": user_id, "job_id": job_id, "attempts": 0})
    _start_worker()


def resume() -> None:
    """Called once when the server starts: work that was still waiting when the last one stopped. Doing a job twice is
    harmless (a chunk is rebuilt from what the row says now), so nothing needs to be claimed."""
    def load():
        try:
            for job in db.get_jobs("index"):
                _queue.put({"kind": None, "ids": [], "prune": False, **(job.get("payload") or {}),
                            "user_id": job["user_id"], "job_id": job["id"], "attempts": 0})
        except Exception as e:  # noqa: BLE001 - never stop the server from starting
            observability.error("search index jobs (resuming)", e)
    _start_worker()
    threading.Thread(target=load, daemon=True).start()


def _run(batch: list) -> None:
    """One round of work: everything waiting for a person is done together."""
    by_user: dict = {}
    for item in batch:
        by_user.setdefault(item["user_id"], []).append(item)
    for user_id, items in by_user.items():
        done = False
        try:
            wanted: dict = {}
            for item in items:
                if item["ids"]:
                    wanted.setdefault(item["kind"], set()).update(item["ids"])
            done = _write(user_id, _build(user_id, wanted)) if wanted else True
            if any(item["prune"] for item in items):
                prune(user_id)
        except Exception as e:  # noqa: BLE001 - never kill the worker
            done = False
            observability.error("search index update (background)", e, extra={"user": user_id})
        try:
            _finish(user_id, items, done)
        except Exception as e:  # noqa: BLE001 - at worst the job is done again after a restart
            observability.error("search index job (finishing)", e, extra={"user": user_id}, alert_admin=False)


def _finish(user_id: str, items: list, done: bool) -> None:
    if not done:
        for item in items:
            if item["attempts"] < len(RETRY_AFTER):
                again = threading.Timer(RETRY_AFTER[item["attempts"]], _queue.put,
                                        [{**item, "attempts": item["attempts"] + 1}])
                again.daemon = True
                again.start()
        return
    db.delete_jobs(user_id, [item["job_id"] for item in items if item["job_id"]])


def _worker() -> None:
    while True:
        batch = [_queue.get()]
        try:
            while True:
                batch.append(_queue.get(timeout=0.5))  # coalesce bursts (a capture touches several rows)
        except queue.Empty:
            pass
        _run(batch)


# ---------------------------------------------------------------- search

def _bm25(query: str, rows: list, k1: float = 1.2, b: float = 0.75) -> dict:
    """Keyword scores. Each word of the question also counts, a little less, as its other words ("paise" for rupees), with another ending ("coming" for come) and - only
    when nobody ever wrote it - as the word it was probably meant to be ("pasword")."""
    asked = list(dict.fromkeys(w for w in wording.words(query) if w not in wording.SMALL)) or wording.words(query)
    if not asked or not rows:
        return {}
    docs = [Counter(wording.words(r["text"])) for r in rows]
    avg = sum(sum(d.values()) for d in docs) / len(docs) or 1
    df = Counter(t for d in docs for t in d)
    meaning: dict = {}
    endings: dict = {}
    for t in df:
        meaning.setdefault(wording.canonical(t), []).append(t)
        endings.setdefault(wording.stem(t), []).append(t)
    n = len(docs)
    concepts = []                       # for each word asked: {word in the notes: how much it counts}
    for w in asked:
        group = wording.canonical(w)
        same = {**{t: 0.7 for t in endings.get(wording.stem(w), [])}, **{t: 0.8 for t in meaning.get(group, [])}}
        if w in df:
            same[w] = 1.0
        if not same:
            same = {t: 0.6 for t in wording.closest(w, df)}
            if not same:                # a slip in a word that has other words: "insurence" -> insurance -> bima
                same = {t: 0.5 for g in wording.closest(w, set(wording.CANONICAL)) for t in meaning.get(wording.canonical(g), [])}
        concepts.append(same)
    scores = {}
    for r, d in zip(rows, docs):
        length = sum(d.values()) or 1
        s = 0.0
        for same in concepts:
            best = 0.0
            for t, weight in same.items():
                if t in d:
                    idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
                    best = max(best, weight * idf * d[t] * (k1 + 1) / (d[t] + k1 * (1 - b + b * length / avg)))
            s += best
        if s > 0:
            scores[r["id"]] = s
    return scores


NEAR = 0.28       # below it even the closest chunk was about something else (measured with Cohere, 2026-12-29; above it, right and wrong overlap)


def search(user_id: str, query: str, kinds=None, initiative_id: Optional[int] = None,
           date_from: Optional[str] = None, date_to: Optional[str] = None, k: int = 8,
           person_id: Optional[int] = None, liked=None, rerank: bool = True) -> list:
    """Best `k` chunks for `query` under the filters, best first:
    [{kind, entity_id, title, text, item_date, meta, score}]. `liked(row)` -> 0, 1, 2: how well a chunk fits what the question says
    besides its words (lookups.liked); it moves a chunk up, as much as being first in one of the two searches. "near" is True on the
    two closest by meaning, unless even those are far off."""
    kinds = [x for x in (kinds or KINDS) if x in KINDS] or list(KINDS)
    filters = dict(kinds=kinds, initiative_id=initiative_id, date_from=date_from, date_to=date_to)
    if person_id is not None:
        filters["person_id"] = person_id
    rows = db.get_search_chunks(user_id, **filters)
    if not rows:
        return []
    by_id = {r["id"]: r for r in rows}

    rank_lists = []
    near: set = set()
    q_vec = embeddings.compute_embedding(query, input_type="search_query")
    if q_vec:
        hits = db.match_search_chunks(user_id, q_vec, k=40, **filters)
        hits = [h for h in hits if h["id"] in by_id]
        rank_lists.append([h["id"] for h in hits])
        near = {h["id"] for h in hits[:2] if (h.get("similarity") or 0) >= NEAR}
    kw = _bm25(query, rows)
    rank_lists.append([i for i, _ in sorted(kw.items(), key=lambda kv: kv[1], reverse=True)[:40]])

    fused: dict = {}
    for ranks in rank_lists:  # reciprocal-rank fusion
        for pos, cid in enumerate(ranks):
            fused[cid] = fused.get(cid, 0.0) + 1.0 / (60 + pos)
    if not fused:
        return []
    if liked:
        for cid in fused:
            fused[cid] += liked(by_id[cid]) / 60
    candidates = [by_id[c] for c, _ in sorted(fused.items(), key=lambda kv: kv[1], reverse=True)[:25]]

    order = embeddings.rerank(query, [c["text"][:1500] for c in candidates], top_n=min(k, len(candidates))) if rerank else None
    if order:
        picked = [(candidates[i], score) for i, score in order]
    else:
        picked = [(c, fused[c["id"]]) for c in candidates[:k]]
    return [{**c, "score": round(score, 3), "near": c["id"] in near} for c, score in picked]
