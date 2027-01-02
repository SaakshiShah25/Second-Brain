"""
entitlements.py - what an account may use.

    plan_of(user_id)                          its plan (plans.py): free access given by an admin, a paid plan, or Free
    check_and_increment(user_id, "resource")  counts an AI action before it is done; raises LimitExceeded when there is no
                                              allowance left

With plans switched on (PLANS_ON=1) there is one monthly AI allowance per plan. Until then the older daily allowances apply.
Saving by hand, lists, reminders, search, export and looked-up answers are never counted.

A failed check lets the action through, because a hiccup in the database must not stop the app - but only so many times, and
the owner is told, so an outage doesn't turn into unlimited free AI.
"""

import os
import time
from datetime import date

import db
import observability
import plans

# Daily fair-use caps for free accounts. These protect the shared free AI budget (Groq: 200k tokens a day per model; a capture
# costs about 5.1k tokens and a question about 4.7k - see PRODUCTION_SETUP.md; notes that Groq can no longer take go to the
# NVIDIA backup (extraction.py), questions have no backup, so questions get the smaller allowance), so only the actions that call an AI model are
# capped. Adding a to-do or a list entry by hand never calls one and is never limited. The numbers can be changed on Render
# without a deploy (DAILY_CAP_NOTES / DAILY_CAP_QUESTIONS / DAILY_CAP_VOICE; 0 or "off" removes that cap), e.g. once the
# Groq plan is upgraded. A day is the server's (UTC) day, so it starts over at 5:30 AM India time.
def _daily_cap(env: str, default: int):
    raw = os.environ.get(env, "").strip().lower()
    if raw in ("0", "off", "none", "unlimited"):
        return None
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


def daily_limits() -> dict:
    caps = {
        "interactions_logged": _daily_cap("DAILY_CAP_NOTES", 10),         # notes captured by typing or voice (past Groq's budget the NVIDIA backup takes them)
        "ai_questions_asked": _daily_cap("DAILY_CAP_QUESTIONS", 3),       # questions answered from your notes
        "voice_transcriptions": _daily_cap("DAILY_CAP_VOICE", 12),        # voice recordings turned into text
    }
    return {k: v for k, v in caps.items() if v}


class LimitExceeded(Exception):
    """The allowance is used up. Callers return a 402 with message(e): the app then offers a bigger plan, if there is one."""

    def __init__(self, resource: str, limit: int, window: str = "month"):
        self.resource = resource
        self.limit = limit
        self.window = window   # "day", "month", or "outage" (the check itself keeps failing)
        super().__init__(f"Free-tier {window}ly limit reached for '{resource}' ({limit}/{window})")


def get_tier(user_id: str) -> str:
    """'premium' only while the subscription is both marked premium AND
    still within its paid-through period - so a canceled subscription
    keeps working until current_period_end (what the user already paid
    for), then quietly reverts to free on its own with no separate
    "expire" job needed to run anywhere."""
    sub = db.get_subscription(user_id)
    if sub.get("tier") != "premium":
        return "free"
    period_end = sub.get("current_period_end")
    if period_end and period_end < date.today().isoformat():
        return "free"
    return "premium"


def _current_period() -> str:
    return date.today().replace(day=1).isoformat()


# ---------------------------------------------------------------- the plan

_plans_known: dict = {}         # user -> (when it was looked up, Plan)
REMEMBER = 60


def forget(user_id: str = None) -> None:
    """The plan just changed: look it up again."""
    _plans_known.clear() if user_id is None else _plans_known.pop(user_id, None)


def plan_of(user_id: str) -> plans.Plan:
    known = _plans_known.get(user_id)
    if known and time.time() - known[0] < REMEMBER:
        return known[1]
    plan = plans.PLANS[_plan_name(user_id)]
    if len(_plans_known) > 5000:
        _plans_known.clear()
    _plans_known[user_id] = (time.time(), plan)
    return plan


def _plan_name(user_id: str) -> str:
    if get_tier(user_id) == "premium":          # marked by hand before there were plans
        return "tester"
    if not db.billing_supported():
        return "free"
    from api.auth import verified_email         # only an address the account has proved is its own

    email = verified_email(user_id) or (db.get_user_email(user_id) or "").lower()
    from api.routers.admin import ADMIN_EMAILS

    if email and email in ADMIN_EMAILS:
        return "tester"
    grant = db.get_plan_grant(email) if email else None
    if grant and (not grant["until"] or grant["until"] >= date.today().isoformat()):
        return grant.get("plan") if grant.get("plan") in plans.PLANS else "tester"
    import billing

    paid = billing.current(user_id)
    return paid["plan"] if paid else "free"


def today_used(user_id: str) -> list:
    """Before plans are on: how much of today's allowance is gone."""
    today = date.today().isoformat()
    return [] if get_tier(user_id) == "premium" else [{"what": k, "used": db.get_usage_count(user_id, f"{k}@day", today), "limit": v} for k, v in daily_limits().items()]


def units_used(user_id: str) -> int:
    try:
        return db.get_usage_count(user_id, "ai_units", _current_period())
    except Exception:  # noqa: BLE001
        return 0


def storage_used(user_id: str) -> int:
    return sum(d.get("size_bytes") or 0 for d in db.get_documents(user_id) if d.get("source") != "gdrive") if db.documents_supported() else 0


def room_for(user_id: str, size: int) -> bool:
    """May a document of this size be kept? Files already there are never touched, whatever the plan becomes."""
    try:
        return storage_used(user_id) + size <= plan_of(user_id).storage
    except Exception as e:  # noqa: BLE001 - a hiccup must not refuse someone's file
        print(f"[warn] couldn't check the storage limit: {type(e).__name__}")
        return True


# ---------------------------------------------------------------- when the check itself fails

FREE_PASSES_EACH, FREE_PASSES_ALL = 15, 200        # an hour
_passes: dict = {"hour": 0, "all": 0}


def _free_pass(user_id: str, resource: str, error: Exception) -> None:
    hour = int(time.time() // 3600)
    if _passes["hour"] != hour:
        _passes.clear()
        _passes.update(hour=hour, all=0)
    _passes["all"] += 1
    _passes[user_id] = _passes.get(user_id, 0) + 1
    print(f"[warn] Entitlement check failed for user={user_id} resource={resource} ({error}). Letting it through.")
    if _passes["all"] >= 5:
        observability.alert("entitlements-failing", "The allowance check is failing",
                            f"{_passes['all']} AI actions were let through uncounted this hour. It stops at {FREE_PASSES_EACH} a person and {FREE_PASSES_ALL} in all.\nLast error: {type(error).__name__}")
    if _passes[user_id] > FREE_PASSES_EACH or _passes["all"] > FREE_PASSES_ALL:
        raise LimitExceeded(resource, 0, "outage") from error


def check_and_increment(user_id: str, resource: str) -> None:
    """Call right before an action that uses AI. Raises LimitExceeded when the allowance is used up; the caller must stop there."""
    observability.record("usage", resource, user_id=user_id)       # what the admin page counts
    try:
        if plans.on() and db.billing_supported():
            _use_allowance(user_id, resource)
        else:
            _use_daily(user_id, resource)
    except LimitExceeded:
        raise
    except Exception as e:  # noqa: BLE001
        _free_pass(user_id, resource, e)


def require(user_id: str) -> None:
    """Stops someone with nothing left before the safety check and the sorting, which use AI too. Counts nothing."""
    try:
        if not (plans.on() and db.billing_supported()):
            return
        plan = plan_of(user_id)
        used_up = plan.ai_units and db.get_usage_count(user_id, "ai_units", _current_period()) >= plan.ai_units
    except Exception as e:  # noqa: BLE001 - check_and_increment decides what an outage means
        print(f"[warn] couldn't check the allowance: {type(e).__name__}")
        return
    if used_up:
        observability.record("limit", "user_monthly_cap", user_id=user_id, detail={"resource": "ai", "limit": plan.ai_units})
        raise LimitExceeded("ai", plan.ai_units)


def _use_allowance(user_id: str, resource: str) -> None:
    cost, plan = plans.COST.get(resource), plan_of(user_id)
    if not cost:
        return
    if plan.ai_units and db.get_usage_count(user_id, "ai_units", _current_period()) >= plan.ai_units:
        observability.record("limit", "user_monthly_cap", user_id=user_id, detail={"resource": resource, "limit": plan.ai_units})
        raise LimitExceeded(resource, plan.ai_units)
    db.add_usage(user_id, "ai_units", _current_period(), cost)


def _use_daily(user_id: str, resource: str) -> None:
    """Before plans: a few AI actions a day for everyone who isn't marked premium."""
    limit = daily_limits().get(resource)
    if get_tier(user_id) == "premium" or limit is None:
        return
    today, key = date.today().isoformat(), f"{resource}@day"
    if db.get_usage_count(user_id, key, today) >= limit:
        observability.record("limit", "user_daily_cap", user_id=user_id, detail={"resource": resource, "limit": limit})
        raise LimitExceeded(resource, limit, "day")
    db.increment_usage(user_id, key, today)


def message(e: LimitExceeded) -> str:
    """What the person is told, wherever they hit it."""
    if e.window == "outage":
        return "We can't check your allowance right now, so AI is paused for a little while. Saving by hand still works."
    if e.window == "day":
        return (f"You've used today's free allowance ({e.limit} a day for this). It starts over tomorrow morning - to-dos and "
                "list items you add by hand are always unlimited.")
    first = date.fromordinal(date.today().replace(day=28).toordinal() + 4).replace(day=1)
    return f"You've used this month's AI. Adding by hand, reminders and search still work. It starts over on 1 {first.strftime('%B')}."
