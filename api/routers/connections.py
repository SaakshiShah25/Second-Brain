"""
api/routers/connections.py - Settings > Connected apps: what Claude or ChatGPT may see, pausing and disconnecting, and what each did.
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

import connections
import db
from api.auth import get_current_user_id
from api.schemas import ConnectionChoice

router = APIRouter()


def _ready() -> None:
    if not db.connections_supported():
        raise HTTPException(503, "Choosing what a connection may see needs a database update first (scripts/migration_60_connections.sql).")


@router.get("")
def list_connections(user_id: str = Depends(get_current_user_id)):
    if not db.connections_supported():
        return {"ready": False, "connections": [], "spaces": [], "can_write": True}
    return {**connections.options(user_id), "connections": [connections.public(user_id, r) for r in db.get_connections(user_id)]}


@router.get("/log")
def log(connection_id: Optional[str] = Query(None, max_length=60), before: Optional[int] = None, user_id: str = Depends(get_current_user_id)):
    _ready()
    return [{k: r[k] for k in ("id", "connection_id", "said", "refused", "created_at")} for r in connections.history(user_id, connection_id, before)]


@router.patch("/{connection_id}")
def change(connection_id: str, body: ConnectionChoice, user_id: str = Depends(get_current_user_id)):
    _ready()
    if not connections.change(user_id, connection_id, body.model_dump()):
        raise HTTPException(404, "That connection isn't there any more.")
    return {"ok": True}


@router.delete("/{connection_id}")
def disconnect(connection_id: str, user_id: str = Depends(get_current_user_id)):
    _ready()
    if not connections.disconnect(user_id, connection_id):
        raise HTTPException(404, "That connection isn't there any more.")
    return {"ok": True}
