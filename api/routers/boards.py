"""
api/routers/boards.py - a space's cards (boards.py) and the few cards on Home (now_cards.py).

Space 0 is "Others". Every read and write is limited to the signed-in person's own rows (db.py).
"""

from datetime import date, datetime
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from groq import RateLimitError
from pydantic import BaseModel, Field

import boards
import db
import llm_budget
import moderation
import now_cards
import privacy
from api.auth import get_current_user_id
from api.rate_limit import limiter
from api.routers import ask as ask_router
from date_utils import to_valid_date

router = APIRouter()
now_router = APIRouter()


class CardIn(BaseModel):
    kind: str = Field(..., max_length=20)
    title: Optional[str] = Field(None, max_length=80)
    settings: dict[str, Any] = {}
    size: Optional[Literal["half", "full"]] = None


class CardEdit(BaseModel):
    title: Optional[str] = Field(None, max_length=80)
    settings: Optional[dict[str, Any]] = None
    size: Optional[Literal["half", "full"]] = None


class Description(BaseModel):
    text: str = Field(..., min_length=2, max_length=300)
    space_id: Optional[int] = None


class Order(BaseModel):
    ids: list[int] = Field(..., max_length=100)


class LogIn(BaseModel):
    values: list[float] = Field([], max_length=3)
    day: Optional[str] = None


class PutAway(BaseModel):
    kind: Literal["todo", "note", "old_todo", "person_date", "todo_date", "document", "meeting", "event"]
    id: int
    action: Literal["later", "stop"]


def _ready() -> None:
    if not db.boards_supported():
        raise HTTPException(503, "Cards aren't available yet.")


def _space(user_id: str, space_id: int) -> Optional[int]:
    if space_id == 0:
        return None
    if not db.get_initiative(user_id, space_id):
        raise HTTPException(404, "That space doesn't exist.")
    return space_id


def _card(user_id: str, card_id: int) -> dict:
    card = db.get_widget(user_id, card_id)
    if not card:
        raise HTTPException(404, "That card doesn't exist.")
    return card


@router.get("/kinds")
def kinds(user_id: str = Depends(get_current_user_id)):
    return [{"kind": k, "label": v[0], "group": v[1], "several": v[3]} for k, v in boards.KINDS.items()]


@router.get("/{space_id}")
def get_board(space_id: int, today: Optional[str] = None, user_id: str = Depends(get_current_user_id)):
    day = to_valid_date(today)
    return boards.board(user_id, _space(user_id, space_id), date.fromisoformat(day) if day else None)


@router.post("/{space_id}/cards")
def add_card(space_id: int, body: CardIn, user_id: str = Depends(get_current_user_id)):
    _ready()
    try:
        return boards.add(user_id, _space(user_id, space_id), body.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post("/describe")
@limiter.limit("20/minute")
def describe_card(request: Request, body: Description, user_id: str = Depends(get_current_user_id)):
    """A preview of the card that was described. Nothing is saved until it is added."""
    def on_ai():
        if privacy.is_private(user_id, body.space_id):
            raise HTTPException(422, "No AI reads a Private space, so I can't work that one out. Pick a kind of card instead.")
        ask_router._require(user_id)
        checked = moderation.check(body.text)
        if not checked["safe"]:
            raise HTTPException(400, moderation.refusal(checked))
        ask_router._enforce(user_id, "ai_questions_asked")
    try:
        card = boards.describe(body.text, on_ai)
    except RateLimitError:
        raise HTTPException(429, llm_budget.BUSY_MESSAGE)
    if not card:
        raise HTTPException(422, "I couldn't turn that into a card. Try “a tracker for Dad's BP” or “count 8 glasses of water a day”.")
    return card


@router.put("/{space_id}/order")
def order_cards(space_id: int, body: Order, user_id: str = Depends(get_current_user_id)):
    _ready()
    rows = {r["id"]: r for r in db.get_widgets(user_id, _space(user_id, space_id))}
    for n, card_id in enumerate([i for i in body.ids if i in rows], 1):
        if rows[card_id]["position"] != n:
            db.update_widget(user_id, card_id, position=n)
    return {"ok": True}


@router.post("/{space_id}/arrange")
def start_arranging(space_id: int, user_id: str = Depends(get_current_user_id)):
    """Writes the starting board down, so that its cards can be moved and removed."""
    _ready()
    return boards.ensure_stored(user_id, _space(user_id, space_id))


@router.patch("/cards/{card_id}")
def edit_card(card_id: int, body: CardEdit, user_id: str = Depends(get_current_user_id)):
    _ready()
    card = _card(user_id, card_id)
    made = boards.clean({**card, **body.model_dump(exclude_unset=True, exclude_none=True)})
    if not made:
        raise HTTPException(400, "Those settings don't fit this card.")
    db.update_widget(user_id, card_id, title=made["title"], settings=made["settings"], size=made["size"])
    return {**card, **made}


@router.delete("/cards/{card_id}")
def remove_card(card_id: int, user_id: str = Depends(get_current_user_id)):
    """Takes the card off the board. To-dos, lists and notes it showed stay; what was logged on it goes with it."""
    _ready()
    card = _card(user_id, card_id)
    db.delete_widget(user_id, card["id"])
    return {"ok": True}


@router.post("/cards/{card_id}/log")
def log_on_card(card_id: int, body: LogIn, user_id: str = Depends(get_current_user_id)):
    _ready()
    card = _card(user_id, card_id)
    values = boards.values_for(card, body.values) if card["kind"] in boards.LOGGED else None
    if values is None:
        raise HTTPException(400, "That doesn't fit this card.")
    return db.add_item_log(user_id, card_id, values, to_valid_date(body.day) or date.today().isoformat())


@router.delete("/logs/{log_id}")
def remove_log(log_id: int, user_id: str = Depends(get_current_user_id)):
    _ready()
    db.delete_item_log(user_id, log_id)
    return {"ok": True}


def _moment(at: Optional[str]) -> Optional[datetime]:
    """The person's own clock (2026-12-27T09:30), not the server's."""
    try:
        return datetime.fromisoformat(at).replace(tzinfo=None) if at else None
    except ValueError:
        return None


@now_router.get("")
def now(at: Optional[str] = None, user_id: str = Depends(get_current_user_id)):
    """The cards on Home."""
    return {"cards": now_cards.cards(user_id, _moment(at))}


@now_router.get("/rediscover")
def rediscover(at: Optional[str] = None, user_id: str = Depends(get_current_user_id)):
    """Things set aside a while ago."""
    return {"cards": now_cards.rediscover(user_id, _moment(at))}


@now_router.post("/put-away")
def put_away(body: PutAway, user_id: str = Depends(get_current_user_id)):
    _ready()
    now_cards.put_away(user_id, body.kind, body.id, body.action)
    return {"ok": True}
