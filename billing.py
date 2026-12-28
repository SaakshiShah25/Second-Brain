"""
billing.py - paying for a plan, through Razorpay subscriptions (UPI Autopay, cards).

Who has what is worked out from `billing_subscription`, which only ever changes because of:
  - a message from Razorpay with a valid signature (handle_event), or
  - Razorpay's own answer when our server asks it (the daily check), for a message that never arrived.
Never because the phone or the browser says "paid".

Access follows `paid_until`, the end of the period Razorpay collected for. So cancelling can stop future collection at once,
and the person still keeps what they paid for.

A UPI subscription can't be changed once approved. Moving to another plan is therefore a new subscription, and the old one is
stopped only after the new one is approved:
  - up (Pro to Max, monthly to yearly): the new plan starts at once; what was left of the old one becomes free days first.
  - down: the new plan starts when the old one's paid time ends.
"""

import hashlib
import hmac
import json
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

import requests

import db
import observability
import plans

API = "https://api.razorpay.com/v1"
LIVE = {"created", "authenticated", "active", "pending", "halted", "paused"}     # could still collect money
ENDED = {"cancelled", "completed", "expired"}
GRACE = {"active": timedelta(days=2), "authenticated": timedelta(days=2), "pending": timedelta(days=5)}
APPROVE_WITHIN = 45 * 60            # seconds to approve in the UPI app
PAID_EVENTS = {"subscription.activated", "subscription.charged", "subscription.resumed"}
STATUS_OF = {f"subscription.{k}": v for k, v in {
    "authenticated": "authenticated", "activated": "active", "charged": "active", "pending": "pending", "halted": "halted",
    "paused": "paused", "resumed": "active", "cancelled": "cancelled", "completed": "completed"}.items()}


class Problem(Exception):
    """Something the person can be told."""


def _env(name: str) -> str:
    return os.environ.get(name, "").strip()


def plan_id(plan: str, period: str) -> str:
    return _env(f"RAZORPAY_PLAN_{plan.upper()}_{period.upper()}")


def ready() -> bool:
    """Can anyone pay? Needs every key, or a payment could be taken and never noticed."""
    return bool(plans.on() and db.billing_supported() and _env("RAZORPAY_KEY_ID") and _env("RAZORPAY_KEY_SECRET") and _env("RAZORPAY_WEBHOOK_SECRET")
                and all(plan_id(p, t) for p in ("pro", "max") for t in plans.PERIODS))


def _call(method: str, path: str, body: Optional[dict] = None) -> dict:
    r = requests.request(method, f"{API}{path}", json=body, auth=(_env("RAZORPAY_KEY_ID"), _env("RAZORPAY_KEY_SECRET")), timeout=20)
    if r.status_code >= 400:
        try:
            why = r.json()["error"]["description"]
        except Exception:  # noqa: BLE001
            why = ""
        raise RuntimeError(f"Razorpay said {r.status_code} to {method} {path.split('/')[1]}: {why[:200]}")
    return r.json()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _time(value) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, timezone.utc)
    moment = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


# ---------------------------------------------------------------- who has what

def access_until(row: dict) -> Optional[datetime]:
    """The moment this subscription stops giving its plan, or None if it doesn't give it now."""
    paid, starts, status = _time(row.get("paid_until")), _time(row.get("starts_at")), row["status"]
    end = None
    if paid:
        end = paid + GRACE.get(status, timedelta(0))
    elif status == "authenticated" and starts and starts <= _now():      # approved, and its first collection is on its way
        end = starts + GRACE["authenticated"]
    return end if end and end > _now() else None


def current(user_id: str) -> Optional[dict]:
    """The best subscription giving access now."""
    rows = [r for r in db.get_billing_subscriptions(user_id) if access_until(r)]
    return max(rows, key=lambda r: (plans.RANK[r["plan"]], access_until(r)), default=None)


def status(user_id: str) -> Optional[dict]:
    """What You → Plan says about the payment itself."""
    rows = db.get_billing_subscriptions(user_id)
    now = current(user_id)
    coming = next((r for r in rows if r["status"] == "authenticated" and r is not now and (_time(r["starts_at"]) or _now()) > _now()), None)
    if not now:
        failed = next((r for r in sorted(rows, key=lambda r: r["created_at"], reverse=True) if r["status"] == "halted"), None)
        return {"state": "failed", "plan": failed["plan"], "period": failed["period"]} if failed else None
    state = "retrying" if now["status"] == "pending" else "renews" if now["status"] in ("active", "authenticated") else "ends"
    until = _time(now["paid_until"]) or _time(now["starts_at"])
    return {"state": state, "plan": now["plan"], "period": now["period"], "until": until.date().isoformat(),
            "next": {"plan": coming["plan"], "period": coming["period"], "from": _time(coming["starts_at"]).date().isoformat()} if coming else None}


# ---------------------------------------------------------------- paying

def _when_to_start(user_id: str, plan: str, period: str) -> Optional[datetime]:
    """None = at once. Otherwise the first collection waits for what has been paid already."""
    old = current(user_id)
    if not old or not old.get("paid_until"):
        return None
    if old["plan"] == plan and old["period"] == period and old["status"] in ("active", "authenticated", "pending"):
        raise Problem("You already have this plan.")
    left = _time(old["paid_until"]) - _now()
    if left < timedelta(days=1):
        return None
    if _is_up(old, plan, period):
        def a_day(p, t):
            return plans.price(p, t) / (365 if t == "year" else 30)
        days = (left / timedelta(days=1)) * a_day(old["plan"], old["period"]) / a_day(plan, period)
        return _now() + timedelta(days=days) if days >= 1 else None
    return _time(old["paid_until"])


def _is_up(old: dict, plan: str, period: str) -> bool:
    return (plans.RANK[plan], period == "year") > (plans.RANK[old["plan"]], old["period"] == "year") and plans.RANK[plan] >= plans.RANK[old["plan"]]


def start(user_id: str, plan: str, period: str) -> dict:
    """Makes the subscription at Razorpay and returns what its payment sheet needs. Nothing is switched on here."""
    if plan not in ("pro", "max") or period not in plans.PERIODS:
        raise Problem("Choose one of the plans.")
    if not ready():
        raise Problem("Paying isn't switched on yet.")
    starts = _when_to_start(user_id, plan, period)
    wanted = plan_id(plan, period)
    # Tapped twice, or came back to it: the same sheet again, not a second subscription.
    for row in db.get_billing_subscriptions(user_id):
        age = (_now() - _time(row["created_at"])).total_seconds()
        if row["status"] == "created" and row["provider_plan_id"] == wanted and age < APPROVE_WITHIN - 600 and bool(row["starts_at"]) == bool(starts):
            return _sheet(row["id"], plan, period, _time(row["starts_at"]))
    listed = _call("GET", f"/plans/{wanted}")["item"]
    if listed["amount"] != plans.price(plan, period) * 100 or listed.get("currency", "INR") != "INR":
        observability.alert(f"price:{wanted}", "A plan's price at Razorpay differs from the app's",
                            f"{plan} {period}: the app shows Rs {plans.price(plan, period)}, Razorpay would take {listed['amount'] / 100}. Nobody can buy it until they match (plans.py).")
        raise Problem("Something is off with this plan's price, so we stopped before charging you. We've been told.")
    body = {"plan_id": wanted, "total_count": 120 if period == "month" else 10, "customer_notify": True, "expire_by": int(time.time()) + APPROVE_WITHIN}
    if starts:
        body["start_at"] = int(starts.timestamp())
    made = _call("POST", "/subscriptions", body)
    db.add_billing_subscription(id=made["id"], user_id=user_id, plan=plan, period=period, provider_plan_id=wanted, status="created",
                                starts_at=starts.isoformat() if starts else None)
    return _sheet(made["id"], plan, period, starts)


def _sheet(subscription_id: str, plan: str, period: str, starts: Optional[datetime]) -> dict:
    return {"key": _env("RAZORPAY_KEY_ID"), "subscription_id": subscription_id, "plan": plan, "period": period, "amount": plans.price(plan, period),
            "first_payment": starts.date().isoformat() if starts else None}


def _stop(row: dict) -> None:
    """No more collections. Safe to repeat."""
    try:
        _call("POST", f"/subscriptions/{row['id']}/cancel", {"cancel_at_cycle_end": False})
    except RuntimeError:
        if _call("GET", f"/subscriptions/{row['id']}")["status"] not in ENDED:       # it wasn't stopped already
            raise
    db.update_billing_subscription(row["id"], status="cancelled")


def cancel(user_id: str) -> Optional[dict]:
    """Stops every collection. The plan stays until the end of what was paid for."""
    for row in db.get_billing_subscriptions(user_id):
        if row["status"] in LIVE - {"created"}:
            _stop(row)
    return status(user_id)


def before_account_deletion(user_id: str) -> None:
    """Raises if anything could still be collected: then the account must not be deleted yet."""
    if db.billing_supported():
        for row in db.get_billing_subscriptions(user_id):
            if row["status"] in LIVE:
                _stop(row)


# ---------------------------------------------------------------- what Razorpay tells us

def signed(raw: bytes, signature: str) -> bool:
    secret = _env("RAZORPAY_WEBHOOK_SECRET")
    return bool(secret and signature) and hmac.compare_digest(hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest(), signature)


def handle_event(event_id: str, raw: bytes) -> str:
    """One signed message. Raises if it couldn't be dealt with, so that Razorpay sends it again; doing it twice is harmless."""
    body = json.loads(raw)
    kind, payload = body.get("event") or "", body.get("payload") or {}
    sub, payment = ((payload.get(k) or {}).get("entity") or {} for k in ("subscription", "payment"))
    if not kind.startswith("subscription.") or not sub.get("id"):
        return "not ours"
    if db.payment_event_done(event_id):
        return "seen before"
    db.add_payment_event(event_id, kind=kind, subscription_id=sub["id"], payment_id=payment.get("id"), amount=payment.get("amount"), happened_at=body.get("created_at"))
    row = db.get_billing_subscription(sub["id"])
    if not row:
        observability.alert(f"payment:{sub['id']}", "A payment message about a subscription we don't know", f"{kind} for {sub['id']}. Check it in the Razorpay dashboard.")
    elif sub.get("plan_id") != row["provider_plan_id"]:
        observability.alert(f"payment:{sub['id']}", "A payment message about a different plan than was bought", f"{kind} for {sub['id']}. Nothing was changed.")
    else:
        _follow(row, STATUS_OF.get(kind), sub, int(body.get("created_at") or 0), paid=kind in PAID_EVENTS)
    db.finish_payment_event(event_id)
    return "done"


# When two messages carry the same second, the later step of the story wins.
_ORDER = ["created", "authenticated", "active", "pending", "halted", "paused", "completed", "cancelled", "expired"]


def _follow(row: dict, new_status: Optional[str], sub: dict, at: int, paid: bool) -> dict:
    """Brings our row in line. Messages may come late or out of order: time already paid for is never taken back, and an older
    message never undoes a newer status."""
    fields = {}
    if paid and sub.get("current_end"):
        end = _time(sub["current_end"])
        if not _time(row["paid_until"]) or end > _time(row["paid_until"]):
            fields["paid_until"] = end.isoformat()
    newer = at > row["last_event_at"] or (at == row["last_event_at"] and new_status and _ORDER.index(new_status) >= _ORDER.index(row["status"]))
    if new_status and newer and row["status"] not in ENDED:
        fields.update(status=new_status, last_event_at=at)
    starts = _time(row.get("starts_at"))
    approved = new_status == "authenticated" and starts is not None
    if approved and not row["paid_until"] and not fields.get("paid_until") and _credited(row, starts):
        fields["paid_until"] = starts.isoformat()          # an upgrade: the days left of the old plan, as days of the new one
    if fields:
        db.update_billing_subscription(row["id"], **fields)
        row = {**row, **fields}
        observability.record("billing", new_status or "updated", user_id=row["user_id"])
    if paid or approved:
        for other in db.get_billing_subscriptions(row["user_id"]):
            if other["id"] != row["id"] and other["status"] in LIVE - {"created"} and _time(other["created_at"]) < _time(row["created_at"]):
                _stop(other)
    from entitlements import forget

    forget(row["user_id"])
    return row


def _credited(row: dict, starts: datetime) -> bool:
    """Was this a move up from a plan that still had time on it?"""
    before = [r for r in db.get_billing_subscriptions(row["user_id"])
              if r["id"] != row["id"] and r.get("paid_until") and _time(r["created_at"]) < _time(row["created_at"]) and _time(r["paid_until"]) > _now()]
    return bool(before) and all(_is_up(r, row["plan"], row["period"]) for r in before)


# ---------------------------------------------------------------- the daily check

def reconcile() -> list:
    """Asks Razorpay about every subscription that could still matter, puts ours right, and returns what differed."""
    if not db.billing_supported() or not _env("RAZORPAY_KEY_SECRET"):
        return []
    found = []
    for row in db.get_open_billing_subscriptions():
        try:
            sub = _call("GET", f"/subscriptions/{row['id']}")
        except Exception as e:  # noqa: BLE001 - reported, and tried again tomorrow
            found.append(f"{row['id']}: couldn't ask Razorpay ({type(e).__name__})")
            continue
        end, ours = _time(sub.get("current_end")), _time(row["paid_until"])
        missed = sub["status"] == "active" and sub.get("paid_count", 0) > 0 and end and (not ours or end > ours + timedelta(hours=1))
        if sub["status"] != row["status"] or missed:
            found.append(f"{row['id']}: we had {row['status']} until {str(row['paid_until'])[:10]}, Razorpay says {sub['status']} until {str(end)[:10]}. Corrected.")
            _follow(row, sub["status"] if sub["status"] in _ORDER else None, sub, int(time.time()), paid=bool(missed))
    return found
