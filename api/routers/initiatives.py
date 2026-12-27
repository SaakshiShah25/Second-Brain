"""
api/routers/initiatives.py — CRUD for user-managed "initiatives" (life
areas/projects a note gets auto-classified into at capture time, e.g.
Tenaxis AI/Personal/Job/Fitness). Shape mirrors api/routers/tasks.py's
list/create/update/delete pattern; the "create a default set on first
read" behavior lives in db.get_initiatives() (mirrors
db.get_user_preference()'s same create-default-on-first-read shape).
"""

from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import db
import documents
import people
import privacy
import search_index
from api.auth import get_current_user_id
from api.schemas import InitiativeCreate, InitiativeUpdate

router = APIRouter()


@router.get("")
def list_initiatives(user_id: str = Depends(get_current_user_id)):
    return db.get_initiatives(user_id)


@router.post("")
def create_initiative(body: InitiativeCreate, user_id: str = Depends(get_current_user_id)):
    if not body.name.strip():
        raise HTTPException(400, "Name is required.")
    try:
        return db.create_initiative(user_id, name=body.name.strip(), color=body.color)
    except ValueError as e:
        raise HTTPException(409, str(e))


class InitiativeOrder(BaseModel):
    ids: list[int]


@router.put("/order")
def reorder_initiatives(body: InitiativeOrder, user_id: str = Depends(get_current_user_id)):
    """The user's own order for their initiatives, first to last."""
    return {"saved": db.reorder_initiatives(user_id, body.ids)}


@router.patch("/{initiative_id}")
def update_initiative(initiative_id: int, body: InitiativeUpdate, user_id: str = Depends(get_current_user_id)):
    fields = body.model_dump(exclude_unset=True)
    if not fields:
        raise HTTPException(400, "Nothing to update.")
    if "privacy" in fields:
        if not fields["privacy"]:
            raise HTTPException(400, "Choose Smart or Private.")
        if not db.privacy_supported():
            raise HTTPException(503, "Private spaces aren't switched on yet.")
    updated = db.update_initiative(user_id, initiative_id, **fields)
    _reindex_notes_in(user_id, initiative_id)  # the name appears in their index text
    if "privacy" in fields:
        _reindex_everything_in(user_id, initiative_id)
    return updated


@router.delete("/{initiative_id}")
def delete_initiative(initiative_id: int, contents: Optional[Literal["move", "delete"]] = None, user_id: str = Depends(get_current_user_id)):
    """What is in it moves to Others. For a Private space that would open it to the AI, so there the person says which: move, or delete
    everything in it too."""
    if privacy.is_private(user_id, initiative_id) and not contents:
        raise HTTPException(409, "This space is Private. Say what should happen to what is in it: moved to Others, where AI may read it, or deleted.")
    note_ids = _note_ids_in(user_id, initiative_id)
    tasks = [t["id"] for t in db.get_all_tasks_with_context(user_id) if t.get("initiative_id") == initiative_id]
    papers = [d for d in db.get_documents(user_id, everything=True) if d.get("initiative_id") == initiative_id] if db.documents_supported() else []
    if contents == "delete":
        if db.sharing_supported() and any(not m["left_at"] for m in db.get_members(user_id, initiative_id)):
            raise HTTPException(409, "People you shared this space with still use it. Remove them first.")
        people.forget_notes(user_id, note_ids)
        for paper in papers:
            documents.remove(user_id, paper)
        db.delete_everything_in(user_id, initiative_id)
    db.delete_initiative(user_id, initiative_id)
    if contents == "delete":
        search_index.enqueue(user_id, "note", [], prune_after=True)
    else:
        search_index.enqueue(user_id, "note", note_ids)
        search_index.enqueue(user_id, "task", tasks)
        search_index.enqueue(user_id, "document", [d["id"] for d in papers if not d.get("locked")])
    return {"ok": True}


def _reindex_everything_in(user_id: str, initiative_id: int) -> None:
    """Made private: what an AI worked out for the search (its vectors) goes, and people are indexed without what these notes say.
    Made smart again: the other way round. The vectors go at once; the rest follows in the background."""
    if initiative_id in db.get_private_spaces(user_id):
        db.forget_vectors(user_id, initiative_id)
    search_index.enqueue(user_id, "task", [t["id"] for t in db.get_all_tasks_with_context(user_id) if t.get("initiative_id") == initiative_id])
    if db.documents_supported():
        search_index.enqueue(user_id, "document", [d["id"] for d in db.get_documents(user_id) if d.get("initiative_id") == initiative_id and not d.get("locked")])
    if db.people_supported():
        notes = set(_note_ids_in(user_id, initiative_id))
        search_index.enqueue(user_id, "person", sorted({p for n, p in db.get_note_links(user_id) if n in notes}))


def _note_ids_in(user_id: str, initiative_id: int) -> list:
    return [n["id"] for n in db.get_all_interactions(user_id) if n.get("initiative_id") == initiative_id]


def _reindex_notes_in(user_id: str, initiative_id: int) -> None:
    search_index.enqueue(user_id, "note", _note_ids_in(user_id, initiative_id))
