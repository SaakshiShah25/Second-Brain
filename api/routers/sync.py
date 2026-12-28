"""api/routers/sync.py - what was done offline, sent when the phone is back online (sync.py)."""

from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, ValidationError

import date_utils
import db
import llm_budget
import moderation
import sent
import sync
from api.auth import get_current_user_id
from api.routers import chat
from api.schemas import ChatRequest

router = APIRouter()
_ID = r"^[0-9a-f-]{16,40}$"


class Op(BaseModel):
    id: str = Field(..., pattern=_ID)
    kind: Literal["add_task", "add_note", "edit_task", "edit_note"]
    fields: dict[str, Any]
    before: dict[str, Any] = {}                       # what the phone saw in those fields when they were changed
    target: Optional[int] = None                      # what is changed ...
    target_op: Optional[str] = Field(None, pattern=_ID)   # ... or the change that added it, when that was offline too
    written_on: Optional[str] = Field(None, max_length=10)


class Ops(BaseModel):
    ops: list[Op] = Field(..., min_length=1, max_length=50)


class Message(BaseModel):
    id: str = Field(..., pattern=_ID)
    written_on: Optional[str] = Field(None, max_length=10)
    message: ChatRequest


def _ready() -> None:
    if not db.offline_supported():
        raise HTTPException(503, "Saving without internet isn't available yet.")


@router.post("")
def send(body: Ops, user_id: str = Depends(get_current_user_id)):
    _ready()
    try:
        return {"results": sync.apply(user_id, [op.model_dump() for op in body.ops])}
    except ValidationError as e:
        raise HTTPException(422, "One of the changes can't be read.")


@router.post("/message")
async def send_message(body: Message, request: Request, user_id: str = Depends(get_current_user_id)):
    """Something written in the chat box offline: sorted now, as if it had been sent on the day it was written. It is saved, never
    answered: a question asked offline was answered on the phone."""
    await run_in_threadpool(_ready)
    # It was sent with a connection that then dropped: it may have been saved the first time (sent.py).
    before = await sent.reply(user_id, body.id, wait=25)
    if before and before["state"] == "working":
        return {"status": "busy"}
    if before and before["state"] == "done" and before["result"].get("answer") not in (moderation.UNAVAILABLE_MESSAGE, llm_budget.BUSY_MESSAGE):
        if (await run_in_threadpool(sync.claim, user_id, body.id))["state"] == "new":
            await run_in_threadpool(db.finish_sync_op, user_id, body.id, None)
        return {"status": "done", "result": before["result"]}
    claimed = await run_in_threadpool(sync.claim, user_id, body.id)
    if claimed["state"] != "new":
        return {"status": {"done": "again", "busy": "busy", "broken": "unsure"}[claimed["state"]]}
    try:
        with date_utils.written_on(sync.written(body.written_on)):
            result = await chat.chat(body.message.model_copy(update={"save_only": True, "history": []}), request, user_id)
    except HTTPException:
        await run_in_threadpool(db.release_sync_op, user_id, body.id)  # it wasn't saved: the phone keeps it and may send it again
        raise
    if result["intent"] == "blocked":
        await run_in_threadpool(db.release_sync_op, user_id, body.id)
        if result.get("answer") in (moderation.UNAVAILABLE_MESSAGE, llm_budget.BUSY_MESSAGE):
            raise HTTPException(503, "The AI is busy just now.")               # the phone keeps it and tries again by itself
    else:
        await run_in_threadpool(db.finish_sync_op, user_id, body.id, None)
    return {"status": "done", "result": result}
