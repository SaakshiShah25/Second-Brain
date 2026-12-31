"""
api/routers/billing.py - plans, paying, cancelling, and the messages Razorpay sends (billing.py, plans.py, entitlements.py).

  GET  /api/billing            the person's plan, what they have used, and the plans to choose from
  GET  /api/billing/plans      the same plans for the public pricing page, no sign-in
  POST /api/billing/interest   "I want this plan", while it can't be paid for yet
  POST /api/billing/start      begins a payment; the browser then opens Razorpay's own sheet
  POST /api/billing/cancel     no more payments; the plan stays until the end of what was paid for
  POST /api/billing/webhook    from Razorpay only: checked by its signature, not by a sign-in
"""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

import billing
import db
import entitlements
import plans
from api.auth import get_current_user_id
from api.rate_limit import limiter

router = APIRouter()


class Wanted(BaseModel):
    plan: Literal["pro", "max"]


class Choice(BaseModel):
    plan: Literal["pro", "max"]
    period: Literal["month", "year"]


@router.get("")
def mine(user_id: str = Depends(get_current_user_id)):
    plan = entitlements.plan_of(user_id)
    next_month = (date.today().replace(day=28).toordinal() + 4)
    return {"on": plans.on(), "can_pay": billing.ready(), "plan": plan.name, "title": plan.title,
            "ai": {"used": entitlements.units_used(user_id), "limit": plan.ai_units if plans.on() else 0,
                   "resets": date.fromordinal(next_month).replace(day=1).isoformat()},
            "storage": {"used": entitlements.storage_used(user_id), "limit": plan.storage},
            "payment": billing.status(user_id) if db.billing_supported() else None, "plans": plans.public(),
            "today": [] if plans.on() else entitlements.today_used(user_id),
            "can_ask": db.next_version_supported(), "wants": db.get_plan_interest(user_id) if db.next_version_supported() else None}


@router.post("/interest")
@limiter.limit("10/minute")
def interest(request: Request, body: Wanted, user_id: str = Depends(get_current_user_id)):
    """The admin sees who asked, and can give them the plan."""
    if not db.next_version_supported():
        raise HTTPException(503, "Asking for a plan isn't available yet.")
    email = (db.get_user_email(user_id) or "").lower()
    if not email:
        raise HTTPException(400, "Your account has no email address, so we couldn't write to you.")
    db.save_plan_interest(user_id, email, body.plan)
    return {"wants": body.plan}


@router.get("/plans")
def for_everyone():
    """The public pricing page. No sign-in."""
    return {"on": plans.on(), "plans": plans.public()}


@router.post("/start")
@limiter.limit("10/minute")
def start(request: Request, body: Choice, user_id: str = Depends(get_current_user_id)):
    try:
        return billing.start(user_id, body.plan, body.period)
    except billing.Problem as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:  # noqa: BLE001 - Razorpay down, or a key is wrong
        print(f"[error] couldn't start a payment: {e}")
        raise HTTPException(503, "The payment service isn't answering just now. Nothing was charged. Please try again in a minute.") from e


@router.post("/cancel")
def cancel(user_id: str = Depends(get_current_user_id)):
    if not db.billing_supported():
        raise HTTPException(400, "There is nothing to cancel.")
    try:
        return {"payment": billing.cancel(user_id)}
    except Exception as e:  # noqa: BLE001
        print(f"[error] couldn't cancel: {e}")
        raise HTTPException(503, "We couldn't reach the payment service, so your plan is NOT cancelled yet. Please try again, or cancel the Autopay in your UPI app.") from e


@router.post("/webhook", include_in_schema=False)
async def webhook(request: Request):
    raw = await request.body()
    if len(raw) > 200_000 or not billing.signed(raw, request.headers.get("x-razorpay-signature", "")):
        raise HTTPException(400, "Not signed")
    event_id = request.headers.get("x-razorpay-event-id", "")
    if not event_id:
        raise HTTPException(400, "No event id")
    return {"ok": True, "result": await run_in_threadpool(billing.handle_event, event_id, raw)}
