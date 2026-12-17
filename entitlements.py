"""
entitlements.py — Free vs premium gating.

Everything a caller needs is two functions:

    entitlements.get_tier(user_id)                        -> "free" | "premium"
    entitlements.check_and_increment(user_id, "resource")  -> raises if the
                                                               free-tier cap
                                                               for this month
                                                               is already hit,
                                                               otherwise counts
                                                               this use and
                                                               returns normally

Premium accounts never hit a cap (see FREE_LIMITS below - a resource with
no configured limit is unlimited for everyone, and check_and_increment
skips the check entirely once get_tier() says "premium"). This module
only decides WHETHER an action is allowed - it never processes a
payment; that's api/routers/billing.py's job (Stripe Checkout + webhook),
which is what actually writes the `subscription` table this reads.

FREE_LIMITS is intentionally a plain module-level dict of placeholder
numbers, not something loaded from a config service - there's no pricing
model finalized yet, so these are meant to be edited directly here once
real tier boundaries are decided (see the PR/commit that added this file
for the open product-decision this was left at).
"""

import os
from datetime import date

import db
import observability

# Monthly caps for free-tier accounts. A resource name not listed here
# has no cap at all (e.g. reading your own notes/tasks is never
# metered - only the LLM-calling actions that cost real money against
# Groq/Cohere's free-tier quota are). Numbers below are placeholders -
# pick real ones based on actual per-user Groq/Cohere free-tier cost
# once that's measured, not guessed here.
FREE_LIMITS = {
    # "interactions_logged" (notes captured) is deliberately uncapped for everyone - still counted for the admin page.
    # Nothing is capped: notes, voice notes and questions are all unlimited. Add a "resource": N line to cap one.
    # "voice_transcriptions" (voice notes) is uncapped too - still counted for the admin page.
}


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
    """Raised by check_and_increment() when a free-tier account has hit
    this month's cap for a metered resource. Callers (api/routers/*.py)
    should catch this and return a 402/403 with an upgrade prompt, not a
    generic 500."""

    def __init__(self, resource: str, limit: int, window: str = "month"):
        self.resource = resource
        self.limit = limit
        self.window = window   # "day" or "month"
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


def check_and_increment(user_id: str, resource: str) -> None:
    """Call this right before performing a metered action (logging a
    note, asking a question, transcribing voice).
    Premium accounts always pass through untouched - usage isn't even
    counted for them, since there's nothing to enforce. A resource with
    no entry in FREE_LIMITS is unmetered for everyone (raises never).
    Raises LimitExceeded if a free account has already used up this
    month's cap for `resource` - callers must catch this and stop before
    doing the expensive work (the LLM call), not after.

    Fails OPEN (lets the action through, uncounted) on any OTHER error -
    same graceful-degradation contract as moderation.py's check(): this
    reads/writes the `subscription`/`usage_counter` tables (schema.sql
    section 24), which is new and easy to deploy out of order relative to
    the migration that creates them, plus this whole mechanism is a
    monetization/cost-control layer, not a safety one - a transient
    Supabase hiccup or a not-yet-migrated database should degrade to
    "temporarily unmetered", never to "the entire app 500s on every
    capture/ask call"."""
    # Every metered action is also an analytics event (observability.py):
    # the admin page counts captures/questions per user from these.
    observability.record("usage", resource, user_id=user_id)
    try:
        if get_tier(user_id) == "premium":
            return
        limit = FREE_LIMITS.get(resource)
        day_limit = daily_limits().get(resource)
        if limit is None and day_limit is None:
            return
        period = _current_period()
        today = date.today().isoformat()
        if limit is not None:
            current = db.get_usage_count(user_id, resource, period)
            if current >= limit:
                observability.record("limit", "user_monthly_cap", user_id=user_id, detail={"resource": resource, "limit": limit})
                observability.alert(
                    f"cap:{user_id}:{resource}:{period}",
                    f"A user hit their monthly {resource} cap",
                    f"User: {user_id}\nResource: {resource}\nCap: {limit}/month (entitlements.FREE_LIMITS)\n"
                    "They now see an upgrade/limit message for this action until next month.",
                )
                raise LimitExceeded(resource, limit)
        if day_limit is not None:
            day_key = f"{resource}@day"   # its own counter row, so it never mixes with the monthly one
            if db.get_usage_count(user_id, day_key, today) >= day_limit:
                observability.record("limit", "user_daily_cap", user_id=user_id, detail={"resource": resource, "limit": day_limit})
                raise LimitExceeded(resource, day_limit, "day")
            db.increment_usage(user_id, day_key, today)
        if limit is not None:
            db.increment_usage(user_id, resource, period)
    except LimitExceeded:
        raise
    except Exception as e:
        print(f"[warn] Entitlement check failed for user={user_id} resource={resource} ({e}). Failing open.")
