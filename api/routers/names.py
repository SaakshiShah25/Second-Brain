"""api/routers/names.py - Settings > Names hidden from AI: on or off, the list, and words of the person's own (names_hidden.py)."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import db
import names_hidden
from api.auth import get_current_user_id

router = APIRouter()


class Switch(BaseModel):
    on: bool


class Word(BaseModel):
    value: str = Field(..., max_length=60)


def _ready() -> None:
    if not db.next_version_supported():
        raise HTTPException(503, "Hiding names isn't switched on for this server yet.")


@router.get("")
def show(user_id: str = Depends(get_current_user_id)):
    if not db.next_version_supported():
        return {"ready": False, "on": False, "names": []}
    names_hidden.forget(user_id)
    hidden = names_hidden.names(user_id)            # also gives new people their stand-in
    rows = db.get_name_aliases(user_id) if hidden else []
    return {"ready": True, "on": db.hides_names(user_id), "names": sorted(rows, key=lambda r: r["value"].lower())}


@router.put("")
def switch(body: Switch, user_id: str = Depends(get_current_user_id)):
    _ready()
    db.update_user_preference(user_id, hide_names=body.on)
    return show(user_id)


@router.post("")
def add(body: Word, user_id: str = Depends(get_current_user_id)):
    _ready()
    try:
        names_hidden.add(user_id, body.value)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    return show(user_id)


@router.delete("/{alias}")
def remove(alias: str, user_id: str = Depends(get_current_user_id)):
    """Only a word they added: the name of a saved person comes back by itself."""
    _ready()
    own = [r["alias"] for r in db.get_name_aliases(user_id) if r["kind"] == "own" and r["alias"] == alias]
    if not own:
        raise HTTPException(404, "That word isn't on your list.")
    db.delete_name_aliases(user_id, own)
    return show(user_id)
