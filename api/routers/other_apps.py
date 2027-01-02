"""api/routers/other_apps.py - looking through Gmail, Slack and Drive, and connecting Slack (other_apps.py)."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

import db
import other_apps
from api.auth import get_current_user_id
from api.rate_limit import limiter
from google_link import NotConnected, Trouble

router = APIRouter()
Source = Literal["gmail", "slack", "drive"]
NAMES = {"gmail": "Gmail", "slack": "Slack", "drive": "Google Drive"}


class Back(BaseModel):
    code: str = Field(min_length=4, max_length=2000)
    state: str = Field(min_length=10, max_length=4000)


def _slack_ready() -> None:
    if not other_apps.slack_ready():
        raise HTTPException(503, "Slack isn't set up on this server yet.")


@router.get("")
def status(user_id: str = Depends(get_current_user_id)):
    return other_apps.status(user_id)


@router.post("/slack/start")
def slack_start(user_id: str = Depends(get_current_user_id)):
    _slack_ready()
    return {"url": other_apps.slack_start(user_id)}


@router.post("/slack/finish")
def slack_finish(body: Back, user_id: str = Depends(get_current_user_id)):
    _slack_ready()
    try:
        other_apps.slack_finish(user_id, body.code, body.state)
    except (NotConnected, Trouble) as e:
        raise HTTPException(400, str(e) or "Slack didn't accept that. Please start again.") from e
    return {"ok": True}


@router.delete("/slack")
def slack_off(user_id: str = Depends(get_current_user_id)):
    if db.next_version_supported():
        other_apps.slack_disconnect(user_id)
    return {"ok": True}


def _asked(source: str, run):
    if not db.next_version_supported():
        raise HTTPException(503, f"{NAMES[source]} isn't set up on this server yet.")
    try:
        return run()
    except NotConnected as e:
        raise HTTPException(400, f"{NAMES[source]} isn't connected. Connect it in Settings.") from e
    except Trouble as e:
        raise HTTPException(502, str(e)) from e


@router.get("/{source}/search")
@limiter.limit("30/minute")
def search(request: Request, source: Source, q: str = Query("", max_length=200), user_id: str = Depends(get_current_user_id)):
    return _asked(source, lambda: other_apps.search(user_id, source, q))


@router.get("/{source}/item")
def item(source: Source, id: str = Query(..., max_length=200), user_id: str = Depends(get_current_user_id)):  # noqa: A002
    return {"text": _asked(source, lambda: other_apps.whole(user_id, source, id))}
