"""
api/routers/launch.py - the two public endpoints behind the landing page's free seats.

  GET  /api/launch/seats      {"configured", "cap", "used", "left", "open"} - how many free seats are left
  POST /api/launch/waitlist   {"email"} - joins the waitlist (works whether or not seats are left)

No sign-in needed (the visitor has no account yet), so they are rate-limited per address and hold nothing private: the
seat count is a number, and the waitlist only ever takes an email address in. See seats.py.
"""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

import seats
from api.rate_limit import limiter

router = APIRouter()


class WaitlistIn(BaseModel):
    email: str = Field(..., max_length=254)
    website: str = Field("", max_length=200)   # a field no person sees: a bot fills it in, a person never does


@router.get("/seats")
@limiter.limit("60/minute")
def get_seats(request: Request):
    return seats.status()


@router.post("/waitlist")
@limiter.limit("6/minute")
def join_waitlist(request: Request, body: WaitlistIn):
    if body.website:                      # a bot: say yes, save nothing
        return {"ok": True}
    if not seats.valid_email(body.email):
        raise HTTPException(422, "That doesn't look like an email address.")
    seats.join_waitlist(body.email, "landing")
    # Always "ok" - whether it was new or already there - so the form can't be used to find out who is on the list.
    return {"ok": True}
