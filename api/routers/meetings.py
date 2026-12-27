"""
api/routers/meetings.py - recording a meeting and the page made from it (meetings.py).

  PUT    /api/meetings/recording/{client_id}/pieces/{n}   one minute of sound; the first one begins the meeting
  POST   /api/meetings/recording/{client_id}/finish       {"missing": [...]} to send again, or the page is on its way
  GET    /api/meetings, /{id}, /{id}/transcript
  POST   /{id}/people, /{id}/settle, /{id}/retry          who it was with; whose promise it was; try the page again
  PATCH / DELETE /{id}
"""

import re
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile
from groq import RateLimitError
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import db
import llm_budget
import meetings
from api.auth import get_current_user_id

router = APIRouter()
_MAX_PIECE = 6 * 1024 * 1024


class Finish(BaseModel):
    pieces: int = Field(ge=0, le=1000)
    anyway: bool = False


class Who(BaseModel):
    person_ids: list[int] = Field([], max_length=20)
    names: list[str] = Field([], max_length=20)


class Settle(BaseModel):
    kind: Literal["unclear", "theirs"]
    index: int = Field(ge=0, le=50)
    what: str = Field(max_length=300)          # the words on the screen: the list may have changed since
    whose: Literal["me", "them", "remind"]


class Edit(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=80)
    place: Optional[str] = Field(None, max_length=80)


def _ready() -> None:
    if not db.meetings_supported():
        raise HTTPException(503, "Run scripts/migration_58_billing.sql and scripts/migration_59_meetings.sql in the Supabase SQL editor to turn this on.")


def _mine(user_id: str, meeting_id: int) -> dict:
    _ready()
    if m := db.get_meeting(user_id, meeting_id):
        return m
    raise HTTPException(404, "That meeting isn't here any more.")


def _numbers(text: str) -> list:
    return [int(n) for n in re.findall(r"\d+", text or "")][:20]


@router.put("/recording/{client_id}/pieces/{seq}")
async def piece(client_id: str, seq: int, file: UploadFile, seconds: int = Form(...), started_at: str = Form(""), local_date: str = Form(""), place: str = Form(""),
                person_ids: str = Form(""), names: str = Form(""), space_id: Optional[int] = Form(None), user_id: str = Depends(get_current_user_id)):
    await run_in_threadpool(_ready)
    if not re.fullmatch(r"[0-9a-f-]{36}", client_id) or not 0 <= seq < 1000 or not 0 <= seconds <= 180:
        raise HTTPException(400, "That recording can't be read.")
    if seq * 60 > meetings.MAX_SECONDS + 600:
        raise HTTPException(413, "That recording is too long.")
    audio = await file.read(_MAX_PIECE + 1)
    if len(audio) > _MAX_PIECE:
        raise HTTPException(413, "That piece of the recording is too big.")

    def work():
        day = local_date if re.fullmatch(r"\d{4}-\d\d-\d\d", local_date) else date.today().isoformat()
        meeting = meetings.begin(user_id, client_id, meetings.started(started_at), day, place, _numbers(person_ids), [n for n in names.split("\n") if n.strip()][:20], space_id)
        meetings.add_piece(user_id, meeting, seq, seconds, audio)
        return {"id": meeting["id"]}
    try:
        return await run_in_threadpool(work)
    except meetings.NoMinutes:
        raise HTTPException(402, "You've used this month's meeting time. What was recorded so far is kept.")
    except RateLimitError:
        raise HTTPException(429, llm_budget.BUSY_MESSAGE)
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001 - the phone still has the piece and sends it again
        print(f"[warn] meeting piece failed: {type(e).__name__}: {e}")
        raise HTTPException(503, "That minute couldn't be written down yet. It is kept on this phone and sent again.") from e


@router.post("/recording/{client_id}/finish")
def finish(client_id: str, body: Finish, user_id: str = Depends(get_current_user_id)):
    _ready()
    meeting = db.get_meeting_by_client(user_id, client_id)
    if not meeting:
        raise HTTPException(404, "Nothing was recorded.")
    return {"id": meeting["id"], "missing": meetings.finish(user_id, meeting, body.pieces, body.anyway)}


@router.get("/minutes")
def minutes(user_id: str = Depends(get_current_user_id)):
    """How much of this month's meeting time is left, asked before recording."""
    _ready()
    limit = meetings.entitlements.plan_of(user_id).meeting_minutes
    used = meetings.seconds_used(user_id) // 60
    return {"limit": limit, "used": used, "left": max(0, limit - used) if limit else None}


@router.get("")
def everything(user_id: str = Depends(get_current_user_id)):
    if not db.meetings_supported():
        return {"ready": False, "meetings": []}
    keep = ("id", "client_id", "status", "date", "started_at", "seconds", "title", "place", "people", "checked")
    return {"ready": True, "meetings": [{k: v for k, v in meetings.public(user_id, m).items() if k in keep} for m in db.get_meetings(user_id)]}


@router.get("/{meeting_id}")
def one(meeting_id: int, user_id: str = Depends(get_current_user_id)):
    return meetings.public(user_id, _mine(user_id, meeting_id))


@router.get("/{meeting_id}/transcript")
def transcript(meeting_id: int, user_id: str = Depends(get_current_user_id)):
    _mine(user_id, meeting_id)
    return {"text": "\n\n".join(p["text"] for p in db.get_meeting_pieces(user_id, meeting_id) if p.get("text"))}


@router.delete("/{meeting_id}/transcript", status_code=204)
def forget_transcript(meeting_id: int, user_id: str = Depends(get_current_user_id)):
    if _mine(user_id, meeting_id)["status"] != "ready":
        raise HTTPException(409, "The summary isn't ready yet, and it is made from the transcript.")
    db.delete_meeting_pieces(user_id, meeting_id)


@router.post("/{meeting_id}/people")
def who(meeting_id: int, body: Who, user_id: str = Depends(get_current_user_id)):
    return meetings.public(user_id, meetings.confirm_people(user_id, _mine(user_id, meeting_id), body.person_ids, body.names))


@router.post("/{meeting_id}/settle")
def settle(meeting_id: int, body: Settle, user_id: str = Depends(get_current_user_id)):
    m = _mine(user_id, meeting_id)
    rows = (m.get("card") or {}).get(body.kind) or []
    if body.index >= len(rows) or rows[body.index]["what"] != body.what:
        raise HTTPException(409, "That has changed since. Please look again.")
    return meetings.public(user_id, meetings.settle(user_id, m, body.kind, body.index, body.whose))


@router.post("/{meeting_id}/retry")
def retry(meeting_id: int, user_id: str = Depends(get_current_user_id)):
    """The page failed, or the recording was never finished: make it from the words that are there."""
    meetings.finish(user_id, _mine(user_id, meeting_id), 0, anyway=True)
    return meetings.public(user_id, _mine(user_id, meeting_id))


@router.patch("/{meeting_id}")
def edit(meeting_id: int, body: Edit, user_id: str = Depends(get_current_user_id)):
    m = _mine(user_id, meeting_id)
    fields = {k: (v or "").strip() or None for k, v in body.model_dump(exclude_unset=True).items()}
    if card := m.get("card"):
        if fields.get("title"):
            fields["card"] = {**card, "title": fields["title"]}
    db.update_meeting(user_id, meeting_id, **fields)
    return meetings.public(user_id, _mine(user_id, meeting_id))


@router.delete("/{meeting_id}", status_code=204)
def remove(meeting_id: int, user_id: str = Depends(get_current_user_id)):
    """The page and the transcript. Its note and to-dos stay, like any others."""
    _mine(user_id, meeting_id)
    db.delete_meeting(user_id, meeting_id)
