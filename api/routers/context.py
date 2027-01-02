"""api/routers/context.py - You > My context: what Claude and ChatGPT are told about the person (mcp_tools.get_my_context)."""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import access
import db
import mcp_tools
import privacy
from api.auth import get_current_user_id

router = APIRouter()


class Change(BaseModel):
    about: Optional[str] = Field(None, max_length=4000)
    parts: Optional[dict[str, bool]] = None


@router.get("")
def show(user_id: str = Depends(get_current_user_id)):
    saved = db.get_my_context(user_id) if db.next_version_supported() else {}
    with access.using(privacy.view(user_id, access.EVERYTHING)):          # Private spaces are in no app's answer, so not in this one
        text = mcp_tools.get_my_context(user_id, {})["text"]
    return {"ready": db.next_version_supported(), "about": saved.get("about") or "", "parts": mcp_tools.context_parts(saved), "preview": text}


@router.put("")
def change(body: Change, user_id: str = Depends(get_current_user_id)):
    if not db.next_version_supported():
        raise HTTPException(503, "Your context can't be saved on this server yet.")
    fields = {}
    if body.about is not None:
        fields["about"] = body.about.strip()
    if body.parts is not None:
        fields["parts"] = {**mcp_tools.context_parts(db.get_my_context(user_id)), **{k: v for k, v in body.parts.items() if k in mcp_tools.CONTEXT_PARTS}}
    if fields:
        db.save_my_context(user_id, **fields)
    return show(user_id)
