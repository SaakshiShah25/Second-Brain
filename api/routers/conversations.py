"""
api/routers/conversations.py - the chats a person keeps, so they are there on every device. The app writes a whole chat at a time and says
which version it started from; if another device saved in between, it gets that one back (409) and puts the two together itself.
"""

import json
import uuid
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

import db
from api.auth import get_current_user_id
from api.rate_limit import limiter

router = APIRouter()
MOST_MESSAGES = 400
MOST_BYTES = 2_000_000
_NOT_YET = "Chats are kept on this device only for now."


class ConversationIn(BaseModel):
    title: str = Field("", max_length=120)
    messages: list[dict[str, Any]] = Field(max_length=MOST_MESSAGES)
    space_id: Optional[int] = None
    version: int = Field(0, ge=0)            # the one these messages were built on; 0: never saved


def _id(value: str) -> str:
    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise HTTPException(404, "That chat doesn't exist.")


def _ready() -> None:
    if not db.next_version_supported():
        raise HTTPException(503, _NOT_YET)


@router.get("")
def list_conversations(user_id: str = Depends(get_current_user_id)):
    if not db.next_version_supported():
        return {"ready": False, "conversations": []}
    return {"ready": True, "conversations": db.get_conversations(user_id)}


@router.get("/{conversation_id}")
def read_conversation(conversation_id: str, user_id: str = Depends(get_current_user_id)):
    _ready()
    found = db.get_conversation(user_id, _id(conversation_id))
    if not found:
        raise HTTPException(404, "That chat doesn't exist.")
    return {k: found.get(k) for k in ("id", "title", "messages", "space_id", "version", "updated_at")}


@router.put("/{conversation_id}")
@limiter.limit("120/minute")
def write_conversation(request: Request, conversation_id: str, body: ConversationIn, user_id: str = Depends(get_current_user_id)):
    _ready()
    conversation_id = _id(conversation_id)
    if len(json.dumps(body.messages)) > MOST_BYTES:
        raise HTTPException(413, "This chat is too long to keep. Start a new one.")
    space = body.space_id if body.space_id and db.get_initiative(user_id, body.space_id) else None
    fields = {"title": body.title.strip(), "messages": body.messages, "message_count": len(body.messages), "space_id": space}
    if body.version == 0 and db.add_conversation(user_id, conversation_id, **fields):
        return {"version": 1}
    if body.version and db.save_conversation(user_id, conversation_id, body.version, **fields):
        return {"version": body.version + 1}
    if db.get_conversation(user_id, conversation_id):
        raise HTTPException(409, "This chat was changed on another device.")
    raise HTTPException(404, "That chat doesn't exist.")       # deleted on another device, or somebody else's id


@router.delete("/{conversation_id}")
def remove_conversation(conversation_id: str, user_id: str = Depends(get_current_user_id)):
    _ready()
    db.delete_conversation(user_id, _id(conversation_id))
    return {"ok": True}
