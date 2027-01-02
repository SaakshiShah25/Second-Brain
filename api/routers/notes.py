"""
api/routers/notes.py — The Notes page: every note (joined with its
category), and editing / deleting one. Editing re-embeds the text so the
note keeps matching what it now says, and re-queues it (and its tasks) for
the search index.
"""

from fastapi import APIRouter, Depends, HTTPException

import date_utils
import db
import people
import search_index
import text_utils
from api.auth import get_current_user_id
from api.schemas import InteractionUpdate, NoteCreate

router = APIRouter()


def with_sources(rows: list) -> list:
    """Adds what the Notes page needs to treat the notes of one message as one: a note that points at the original
    (source_id) shows the original's text, and every note lists the OTHER initiatives its message also touched
    (`also_in`; `shared_original` is true when deleting this note also deletes the others). A message's notes are grouped by their shared source, or by a batch id on older/unlinked ones."""
    by_id = {r["id"]: r for r in rows}

    def key(r):
        return r.get("source_id") or (r.get("extracted_facts") or {}).get("batch") or r["id"]

    def label(r):
        return (r.get("initiative") or {}).get("name") or "Others"

    groups: dict = {}
    for r in rows:
        groups.setdefault(key(r), []).append(r)
    sources = {r["source_id"] for r in rows if r.get("source_id")}
    for r in rows:
        source = by_id.get(r.get("source_id"))
        if source is not None and not r.get("raw_text"):
            r["raw_text"] = source.get("raw_text") or ""
        mine = label(r)
        # deleting the original removes the notes that point at it, so the page warns before it does
        r["shared_original"] = bool(r.get("source_id")) or r["id"] in sources
        r["also_in"] = sorted({label(o) for o in groups[key(r)] if o["id"] != r["id"]} - {mine})
    return rows


@router.get("")
def list_notes(user_id: str = Depends(get_current_user_id)):
    return with_sources(db.get_all_interactions_with_context(user_id))


@router.post("")
def create_note(body: NoteCreate, user_id: str = Depends(get_current_user_id)):
    """A note written by hand in a space (no chat, no AI extraction): saved as typed, searchable like any other."""
    text = body.raw_text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Write something first.")
    if body.initiative_id is not None and not db.get_initiative(user_id, body.initiative_id):
        raise HTTPException(status_code=404, detail="That space no longer exists.")
    note_id = db.create_interaction(
        user_id, raw_text=text, date=date_utils.day_written().isoformat(), summary=text_utils.plain_markdown(text)[:120],
        initiative_id=body.initiative_id,
    )
    search_index.enqueue(user_id, "note", [note_id])
    people.link_known(user_id, text, note_ids=[note_id])
    return {"id": note_id}


@router.patch("/{interaction_id}")
def update_note(interaction_id: int, body: InteractionUpdate, user_id: str = Depends(get_current_user_id)):
    # exclude_unset (not "is not None") so a field explicitly sent as null
    # - like initiative_id, to uncategorize a note back to "Uncategorized"
    # - is distinguishable from a field the client simply didn't include.
    fields = body.model_dump(exclude_unset=True, exclude={"draft", "was"})
    if fields.get("initiative_id") is not None and not db.get_initiative(user_id, fields["initiative_id"]):
        raise HTTPException(status_code=404, detail="That space no longer exists.")
    if fields.get("raw_text"):
        fields["embedding"] = None   # a vector of the OLD text (notes saved before the search index was the only one)
    if body.draft:
        # The editor saves every few seconds while someone writes. It is read (search, people) once, when they stop.
        if fields:
            db.update_interaction(user_id, interaction_id, **fields)
        return {"ok": True}
    if fields:
        wording = {"raw_text", "summary", "decisions", "concerns"} & fields.keys()
        before = people.note_wording(user_id, interaction_id, said=body.was) if wording else None
        db.update_interaction(user_id, interaction_id, **fields)
        if "initiative_id" in fields:
            db.set_tasks_initiative(user_id, interaction_id, fields["initiative_id"])  # its tasks move with it
        search_index.enqueue(user_id, "note", [interaction_id])
        search_index.enqueue(user_id, "task", [t["id"] for t in db.get_tasks_for_interactions(user_id, [interaction_id])])
        if fields.get("raw_text"):
            people.link_known(user_id, fields["raw_text"], note_ids=[interaction_id])
        if before:
            people.reread(user_id, interaction_id, before)  # what is remembered about people follows the edit
    return {"ok": True}


@router.delete("/{interaction_id}")
def delete_note(interaction_id: int, user_id: str = Depends(get_current_user_id)):
    people.forget_notes(user_id, [interaction_id])
    db.delete_interaction(user_id, interaction_id)
    search_index.enqueue(user_id, "note", [], prune_after=True)
    return {"ok": True}
