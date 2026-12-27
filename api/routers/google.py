"""
api/routers/google.py - Settings > Connected apps: Google Calendar, files from Drive, and the address to forward email to.
(google_link.py, inbound_email.py)
"""

import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

import db
import google_link
import inbound_email
import observability
from api.auth import get_current_user_id

router = APIRouter()
inbound = APIRouter()
Feature = Literal["calendar", "drive"]


class Back(BaseModel):
    code: str = Field(min_length=4, max_length=2000)
    state: str = Field(min_length=10, max_length=4000)
    picked: str = Field("", max_length=8000)


def _ready() -> None:
    if not google_link.status_ready():
        raise HTTPException(503, "Google isn't set up on this server yet.")


@router.get("")
def status(user_id: str = Depends(get_current_user_id)):
    mail = db.google_supported() and inbound_email.configured()
    return {**google_link.status(user_id), "email_ready": mail, "email_address": db.get_inbound_address(user_id) if mail else None}


@router.post("/{feature}/start")
def start(feature: Feature, user_id: str = Depends(get_current_user_id)):
    _ready()
    return {"url": google_link.start(user_id, feature)}


@router.post("/finish")
def finish(body: Back, user_id: str = Depends(get_current_user_id)):
    _ready()
    try:
        return google_link.finish(user_id, body.code, body.state, body.picked)
    except google_link.NotConnected as e:
        raise HTTPException(400, "Google isn't connected. Please start again.") from e
    except google_link.Trouble as e:
        raise HTTPException(400, str(e)) from e


@router.delete("/{feature}")
def disconnect(feature: Feature, user_id: str = Depends(get_current_user_id)):
    if db.google_supported():
        google_link.disconnect(user_id, feature)
    return {"ok": True}


# ---- the address for forwarded mail

@router.post("/email-address")
def email_address(new: bool = False, user_id: str = Depends(get_current_user_id)):
    if not (db.google_supported() and inbound_email.configured()):
        raise HTTPException(503, "Forwarding email isn't set up on this server yet.")
    return {"address": inbound_email.address(user_id, new)}


@router.delete("/email-address/off")
def email_address_off(user_id: str = Depends(get_current_user_id)):
    if db.google_supported():
        db.delete_inbound_address(user_id)
    return {"ok": True}


@inbound.post("/webhook")
async def webhook(request: Request):
    """From Resend, when an email arrives. No sign-in: the signature says who it is from."""
    if not inbound_email.configured():
        raise HTTPException(404, "Not found")
    body = await request.body()
    if len(body) > 1_000_000 or not inbound_email.genuine(request.headers, body):
        raise HTTPException(401, "Not signed by Resend")
    try:
        done = await run_in_threadpool(inbound_email.receive, json.loads(body))
    except Exception as e:  # noqa: BLE001 - they send it again
        observability.error("inbound email", e)
        raise HTTPException(503, "Try again later") from e
    return {"done": done}
