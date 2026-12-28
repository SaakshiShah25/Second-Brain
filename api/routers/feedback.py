"""
api/routers/feedback.py — "How is MyConfía working for you?" ratings and "Report a problem".

  GET  /api/feedback/prompt   {"ask": bool} - whether to show the rating card now. The app asks right after something went well
                              (a note saved, a to-do ticked off). Yes once the person has looked around a little: 4 such
                              successes, and not on their first day. After "not now", again after 5 more and 3 days; after
                              a rating, after 25 more and 30 days
  POST /api/feedback          a rating, a reported problem, or "not now" (kind = rating | issue | snooze)

Stored in the `feedback` table (schema.sql section 47) and shown on the admin page. A rating of "poor" or any
reported problem also emails the admin (observability.alert - throttled, so it can't flood). Nothing from a note is
ever attached unless the person ticks "include this reply" themselves (the `include` context field).
"""

from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

import db
import observability
from api.auth import get_current_user_id
from api.rate_limit import limiter

router = APIRouter()

# A success: a note saved, or a to-do ticked off.
MIN_BEFORE_ASKING = 4         # let them look around first...
FIRST_DAY_HOURS = 20          # ...and come back at least once
AFTER_NOT_NOW, DAYS_AFTER_NOT_NOW = 5, 3
AFTER_RATING, DAYS_AFTER_RATING = 25, 30
DAILY_CAP = 20  # per account - feedback is a few taps, never a stream

RATING_WORDS = {1: "poor", 2: "okay", 3: "good", 4: "loving it"}
# What the person can pick as reasons (rating) or category (problem). Anything else is dropped.
TAGS = {
    "wrong_answers", "slow", "confusing", "missing_feature", "other",
    "wrong_answer", "wrong_space", "broke", "idea",
    # what went well (a Good / Loving it rating)
    "quick_to_log", "understood_me", "reminders_helped", "helpful_answers", "kept_organised", "looks_good", "other_good",
}


class FeedbackIn(BaseModel):
    kind: str
    rating: Optional[int] = Field(None, ge=1, le=4)
    tags: list[str] = Field(default_factory=list, max_length=6)
    message: Optional[str] = Field(None, max_length=1500)
    screen: Optional[str] = Field(None, max_length=60)
    # app version, the last error's reference code, and (only if the person ticked it) the reply they are reporting
    context: dict = Field(default_factory=dict)


def _ago(days: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()


def _successes(user_id: str) -> int:
    return db.count_interactions(user_id) + db.count_done_tasks(user_id)


def _since_asked(row: dict, user_id: str) -> int:
    """How many things went well since the card was last answered. (Older answers counted only notes.)"""
    then = row.get("context") or {}
    try:
        if "successes_at" in then:
            return _successes(user_id) - int(then["successes_at"])
        return db.count_interactions(user_id) - int(then.get("notes_at", 0))
    except (TypeError, ValueError):
        return 0


@router.get("/prompt")
def prompt(user_id: str = Depends(get_current_user_id)):
    try:
        last = db.get_last_feedback(user_id, ["rating", "snooze"])
        if last is None:
            first = db.get_first_note_time(user_id)
            return {"ask": bool(first) and str(first) <= _ago(FIRST_DAY_HOURS / 24) and _successes(user_id) >= MIN_BEFORE_ASKING}
        more, days = (AFTER_NOT_NOW, DAYS_AFTER_NOT_NOW) if last["kind"] == "snooze" else (AFTER_RATING, DAYS_AFTER_RATING)
        return {"ask": str(last["created_at"]) <= _ago(days) and _since_asked(last, user_id) >= more}
    except Exception:
        return {"ask": False}  # table not created yet (schema.sql section 47): never nag


def _clean_context(ctx: dict) -> dict:
    out = {}
    for key in ("app_version", "error_id", "about", "included"):
        value = ctx.get(key)
        if isinstance(value, str) and value.strip():
            out[key] = value.strip()[: 2000 if key == "included" else 80]
    return out


def _successes_now(user_id: str) -> int:
    """Remembered with the answer, so the next ask can be 'so many more later'."""
    try:
        return _successes(user_id)
    except Exception:
        return 0


@router.post("")
@limiter.limit("10/minute")
def send(request: Request, body: FeedbackIn, user_id: str = Depends(get_current_user_id)):
    if body.kind not in ("rating", "issue", "snooze"):
        raise HTTPException(400, "That kind of feedback isn't known.")
    if body.kind == "rating" and body.rating is None:
        raise HTTPException(400, "Pick one of the faces first.")
    message = (body.message or "").strip() or None
    if body.kind == "issue" and not message:
        raise HTTPException(400, "Please say what went wrong.")
    if body.kind == "rating" and ("other" in body.tags or "other_good" in body.tags) and not message:
        raise HTTPException(400, "You chose “Something else” - please tell us what.")
    try:
        if body.kind != "snooze" and db.count_feedback_since(user_id, _ago(1), ["rating", "issue"]) >= DAILY_CAP:
            raise HTTPException(429, "You've sent a lot of feedback today - thank you. Please try again tomorrow.")
        row = db.insert_feedback({
            "user_id": user_id,
            "kind": body.kind,
            "rating": body.rating if body.kind == "rating" else None,
            "tags": [t for t in body.tags if t in TAGS],
            "message": message[:1500] if message else None,
            "screen": (body.screen or "")[:60] or None,
            "context": {**_clean_context(body.context), "successes_at": _successes_now(user_id)},
        })
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(503, "Feedback isn't available yet - please try again later.") from e

    if body.kind == "issue" or (body.kind == "rating" and (body.rating or 0) <= 1):
        try:
            who = db.get_user_email(user_id)
        except Exception:
            who = user_id
        what = "Problem reported" if body.kind == "issue" else "Poor rating"
        observability.alert(
            f"feedback:{body.kind}:{user_id}",
            f"{what} by {who}",
            f"{what} ({', '.join(row['tags']) or 'no category'}) on {row['screen'] or 'unknown screen'}.\n\n"
            f"{message or '(no message)'}\n\nSee the admin page → Feedback.",
        )
    return {"ok": True}
