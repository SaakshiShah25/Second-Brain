"""
plans.py - the plans, their prices and their limits, all in one place.

The prices and the size of each allowance are suggestions to be decided by the owner. A price shown here must equal the
amount of its plan at Razorpay; billing.start() checks that before anyone is asked to pay.

AI is one allowance, counted in units, because one bar is easier to understand than five counters. A unit is roughly 1,400
tokens. Whatever is worked out without AI (looked-up answers, ticking, adding by hand, reminders, search) costs nothing.
"""

import os
from dataclasses import dataclass

MB = 1024 * 1024

# What each AI action takes from the allowance. Measured 27 Dec 2026 (evals/README.md): a saved note about 1,900-2,800 tokens,
# a question 660-860.
COST = {"interactions_logged": 2, "ai_questions_asked": 1, "voice_transcriptions": 1, "documents_read": 3}


@dataclass(frozen=True)
class Plan:
    name: str
    title: str
    monthly: int            # rupees
    yearly: int
    ai_units: int           # a month
    storage: int            # bytes of documents
    meeting_minutes: int    # a month
    connection_writes: bool  # may Claude / ChatGPT change things, or only read


PLANS = {p.name: p for p in (
    Plan("free", "Free", 0, 0, 200, 100 * MB, 60, False),
    Plan("pro", "Pro", 199, 1990, 1500, 1024 * MB, 600, True),
    Plan("max", "Max", 499, 4990, 5000, 5 * 1024 * MB, 1800, True),
    Plan("tester", "Free access", 0, 0, 0, 5 * 1024 * MB, 0, True),       # 0 = no limit, for ai_units and meeting_minutes
)}
RANK = {"free": 0, "pro": 1, "max": 2, "tester": 3}
PERIODS = ("month", "year")


def on() -> bool:
    """Are plans in force? Until then nobody is asked to pay and the older daily allowances apply (entitlements.py)."""
    return os.environ.get("PLANS_ON", "").strip().lower() in ("1", "true", "on", "yes")


def price(plan: str, period: str) -> int:
    return PLANS[plan].yearly if period == "year" else PLANS[plan].monthly


def public() -> list:
    """What the pricing screen shows."""
    return [{"name": p.name, "title": p.title, "monthly": p.monthly, "yearly": p.yearly, "ai_units": p.ai_units,
             "storage_mb": p.storage // MB, "meeting_minutes": p.meeting_minutes, "connection_writes": p.connection_writes}
            for p in PLANS.values() if p.name != "tester"]
