"""
api/routers/sharing.py - shared spaces.

  /api/sharing   for the owner: who is in a space, links, roles, whose to-do something is
  /api/shared    for the people invited: the ONLY routes that show someone a thing that isn't theirs. Each one goes through
                 sharing.enter() (are you in this space, now?) and reads inside that one space. Never add a route here that takes
                 the owner's id from the request, and never point one at an ordinary route.
"""

import os
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

import date_utils
import db
import moderation
import privacy
import sharing
from api.auth import get_current_user_id
from api.rate_limit import limiter
from api.routers.ask import _enforce
from api.routers.documents import send_file

router = APIRouter()
shared = APIRouter()
_GONE = "This isn't available. It may have been removed, or you may not be in this space any more."


class Role(BaseModel):
    role: Literal["edit", "view"]


class Who(BaseModel):
    who: Optional[str] = Field(None, max_length=40)       # None = the owner


class Token(BaseModel):
    token: str = Field(min_length=20, max_length=80)


class Words(BaseModel):
    text: str = Field(min_length=1, max_length=8000)


class NewTodo(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    due_date: Optional[str] = Field(None, max_length=10)
    due_time: Optional[str] = Field(None, max_length=8)
    list_id: Optional[int] = None
    assignee: Optional[str] = Field(None, max_length=40)


class TodoChange(BaseModel):
    """Only what was sent is changed; null clears it."""
    text: Optional[str] = Field(None, min_length=1, max_length=3000)
    done: Optional[bool] = None
    due_date: Optional[str] = Field(None, max_length=10)
    due_time: Optional[str] = Field(None, max_length=8)
    assignee: Optional[str] = Field(None, max_length=40)


class Question(BaseModel):
    query: str = Field(min_length=1, max_length=1000)


def _ready() -> None:
    if not db.sharing_supported():
        raise HTTPException(503, "Sharing isn't available yet.")


def _do(what, *args, **kwargs):
    _ready()
    try:
        return what(*args, **kwargs)
    except sharing.Closed:
        raise HTTPException(404, _GONE) from None
    except sharing.NotAllowed as e:
        raise HTTPException(403, str(e)) from None


def _said(text: str) -> str:
    text = text.strip()
    if not text:
        raise HTTPException(400, "Write something first.")
    return text


def _when(fields: dict) -> dict:
    if fields.get("due_date") and not date_utils.to_valid_date(fields["due_date"]):
        raise HTTPException(400, "That date can't be read. Pick it again.")
    if fields.get("due_time"):
        fields["due_time"] = date_utils.to_valid_time(fields["due_time"])
        if not fields["due_time"]:
            raise HTTPException(400, "Write the time like 19:00 or 7pm.")
    return fields


# ---------------------------------------------------------------- the owner

@router.get("")
def all_shared(user_id: str = Depends(get_current_user_id)):
    if not db.sharing_supported():
        return {"ready": False, "spaces": {}}
    return {"ready": True, "spaces": sharing.shared_spaces(user_id)}


@router.get("/{space_id}")
def settings(space_id: int, user_id: str = Depends(get_current_user_id)):
    return _do(sharing.settings_of, user_id, space_id)


@router.post("/{space_id}/invites")
@limiter.limit("20/minute")
def invite(request: Request, space_id: int, body: Role, user_id: str = Depends(get_current_user_id)):
    token = _do(sharing.invite, user_id, space_id, body.role)
    # After the "#" the secret stays in the browser: no server log on the way ever holds it.
    # FRONTEND_URL may list several addresses; the first one is the main site.
    site = os.environ.get("FRONTEND_URL", "").split(",")[0].strip().rstrip("/")
    return {"link": f"{site}/join#{token}"}


@router.delete("/{space_id}")
def stop(space_id: int, user_id: str = Depends(get_current_user_id)):
    """Stop sharing: everybody out, and no link opens it any more."""
    _do(sharing.stop_sharing, user_id, space_id)
    return {"ok": True}


@router.delete("/{space_id}/invites/{invite_id}")
def cancel_invite(space_id: int, invite_id: int, user_id: str = Depends(get_current_user_id)):
    _ready()
    db.delete_invite(user_id, space_id, invite_id)
    return {"ok": True}


@router.patch("/{space_id}/people/{member}")
def change_role(space_id: int, member: str, body: Role, user_id: str = Depends(get_current_user_id)):
    _do(sharing.set_role, user_id, space_id, member, body.role)
    return {"ok": True}


@router.delete("/{space_id}/people/{member}")
def remove(space_id: int, member: str, user_id: str = Depends(get_current_user_id)):
    _do(sharing.remove, user_id, space_id, member)
    return {"ok": True}


@router.put("/{space_id}/todos/{task_id}")
def assign(space_id: int, task_id: int, body: Who, user_id: str = Depends(get_current_user_id)):
    _do(sharing.assign, user_id, space_id, task_id, body.who)
    return {"ok": True}


# ---------------------------------------------------------------- the people invited

@shared.get("")
def mine(user_id: str = Depends(get_current_user_id)):
    """The spaces shared with me, and what in them is mine to do."""
    if not db.sharing_supported():
        return {"spaces": [], "todos": []}
    return {"spaces": sharing.my_rooms(user_id), "todos": sharing.assigned_to(user_id)}


@shared.post("/look")
@limiter.limit("20/minute")
def look(request: Request, body: Token, user_id: str = Depends(get_current_user_id)):
    return {k: v for k, v in _do(sharing.look, user_id, body.token).items() if not k.startswith("_")}


@shared.post("/join")
@limiter.limit("20/minute")
def join(request: Request, body: Token, user_id: str = Depends(get_current_user_id)):
    return {"space_id": _do(sharing.join, user_id, body.token)}


@shared.get("/{space_id}")
def space(space_id: int, user_id: str = Depends(get_current_user_id)):
    return _do(sharing.open_room, user_id, space_id)


@shared.post("/{space_id}/leave")
def leave(space_id: int, user_id: str = Depends(get_current_user_id)):
    _do(sharing.leave, user_id, space_id)
    return {"ok": True}


@shared.post("/{space_id}/notes")
def add_note(space_id: int, body: Words, user_id: str = Depends(get_current_user_id)):
    return {"id": _do(sharing.add_note, user_id, space_id, _said(body.text))}


@shared.patch("/{space_id}/notes/{note_id}")
def change_note(space_id: int, note_id: int, body: Words, user_id: str = Depends(get_current_user_id)):
    _do(sharing.change_note, user_id, space_id, note_id, _said(body.text))
    return {"ok": True}


@shared.delete("/{space_id}/notes/{note_id}")
def delete_note(space_id: int, note_id: int, user_id: str = Depends(get_current_user_id)):
    _do(sharing.delete_own, user_id, space_id, "note", note_id)
    return {"ok": True}


@shared.post("/{space_id}/todos")
def add_todo(space_id: int, body: NewTodo, user_id: str = Depends(get_current_user_id)):
    given = _when(body.model_dump())
    given["text"] = " ".join(_said(given["text"]).split())
    if given["due_time"] and not given["due_date"]:
        given["due_date"] = date.today().isoformat()
    return {"id": _do(sharing.add_todo, user_id, space_id, **given)}


@shared.patch("/{space_id}/todos/{task_id}")
def change_todo(space_id: int, task_id: int, body: TodoChange, user_id: str = Depends(get_current_user_id)):
    fields = _when(body.model_dump(exclude_unset=True))
    if "text" in fields:
        fields["text"] = " ".join(_said(fields["text"] or "").split())
    _do(sharing.change_todo, user_id, space_id, task_id, fields)
    return {"ok": True}


@shared.delete("/{space_id}/todos/{task_id}")
def delete_todo(space_id: int, task_id: int, user_id: str = Depends(get_current_user_id)):
    _do(sharing.delete_own, user_id, space_id, "todo", task_id)
    return {"ok": True}


@shared.get("/{space_id}/documents/{document_id}/file")
def file_of(space_id: int, document_id: int, user_id: str = Depends(get_current_user_id)):
    return send_file(_do(sharing.document, user_id, space_id, document_id))


@shared.post("/{space_id}/ask")
@limiter.limit("20/minute")
def ask(request: Request, space_id: int, body: Question, user_id: str = Depends(get_current_user_id)):
    question = _said(body.query)
    room = _do(sharing.enter, user_id, space_id)                # before anything is counted
    if privacy.is_private(room.owner, space_id):
        return _do(sharing.ask, user_id, space_id, question)    # looked up by words: no AI, nothing counted
    checked = moderation.check(question)
    if not checked["safe"]:
        raise HTTPException(503, moderation.UNAVAILABLE_MESSAGE) if checked.get("unavailable") else HTTPException(400, "I can't help with that request.")
    _enforce(user_id, "ai_questions_asked")                     # the asker's own allowance, not the owner's
    return _do(sharing.ask, user_id, space_id, question)
