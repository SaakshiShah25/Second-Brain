"""Paying (billing.py) and allowances (entitlements.py), against a pretend Razorpay that behaves as their documents say."""
import hashlib
import hmac
import itertools
import json
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

import billing
import db
import documents
import entitlements
import plans
from api.routers import settings
from test_people import U, world  # noqa: F401 - `world` is a fixture

SECRET = "made-up-secret"
KEYS = {"PLANS_ON": "1", "RAZORPAY_KEY_ID": "rzp_test_x", "RAZORPAY_KEY_SECRET": "x", "RAZORPAY_WEBHOOK_SECRET": SECRET,
        **{f"RAZORPAY_PLAN_{p}_{t}": f"plan_{p}_{t}" for p in ("PRO", "MAX") for t in ("MONTH", "YEAR")}}


class Razorpay:
    """Subscriptions in memory. `tell` signs and delivers a message the way their server does."""

    def __init__(self):
        self.subs, self.n, self.clock, self.down = {}, itertools.count(1), int(datetime.now(timezone.utc).timestamp()), False

    def call(self, method, path, body=None):
        if self.down:
            raise ConnectionError("down")
        kind, _, rest = path.strip("/").partition("/")
        if kind == "plans":
            plan, period = rest.lower().split("_")[1:]
            return {"item": {"amount": plans.price(plan, period) * 100, "currency": "INR"}}
        if not rest:
            assert set(body) <= {"plan_id", "total_count", "customer_notify", "expire_by", "start_at"}       # anything else is refused; nothing personal is sent
            sub = {"id": f"sub_{next(self.n)}", "status": "created", "plan_id": body["plan_id"], "start_at": body.get("start_at"), "current_end": None, "paid_count": 0}
            self.subs[sub["id"]] = sub
            return dict(sub)
        sub_id, _, action = rest.partition("/")
        sub = self.subs[sub_id]
        if action == "cancel":
            if sub["status"] in billing.ENDED:
                raise RuntimeError("already cancelled")
            sub["status"] = "cancelled"
        return dict(sub)

    def tell(self, what, sub_id, event_id=None, at=None, signature=None, **fields):
        sub = self.subs[sub_id]
        sub.update(fields)
        if f"subscription.{what}" in billing.STATUS_OF:
            sub["status"] = billing.STATUS_OF[f"subscription.{what}"]
        self.clock += 1
        raw = json.dumps({"event": f"subscription.{what}", "created_at": at or self.clock, "payload": {"subscription": {"entity": sub}, "payment": {"entity": {"id": "pay_1", "amount": 19900}}}}).encode()
        good = hmac.new(SECRET.encode(), raw, hashlib.sha256).hexdigest()
        assert billing.signed(raw, good) and not billing.signed(raw, signature or "0" * 64) and not billing.signed(raw + b" ", good)
        return billing.handle_event(event_id or f"evt_{self.clock}", raw)

    def pay(self, sub_id, days=30):
        end = int((datetime.now(timezone.utc) + timedelta(days=days)).timestamp())
        self.tell("authenticated", sub_id)
        self.tell("activated", sub_id, current_end=end, paid_count=1)
        self.tell("charged", sub_id, current_end=end, paid_count=1)


@pytest.fixture
def shop(world, monkeypatch):                                                         # noqa: F811
    for k, v in KEYS.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(db, "billing_supported", lambda: True)
    monkeypatch.setattr(db, "get_user_email", lambda uid: "someone@example.test")
    r = Razorpay()
    monkeypatch.setattr(billing, "_call", r.call)
    monkeypatch.setattr(billing.observability, "alert", lambda *a: r.__dict__.setdefault("alerts", []).append(a))
    entitlements.forget()
    entitlements._passes.clear()
    entitlements._passes.update(hour=0, all=0)
    yield r
    entitlements.forget()


def buy(shop, plan="pro", period="month", days=None):
    sub = billing.start(U, plan, period)["subscription_id"]
    shop.pay(sub, days or (365 if period == "year" else 30))
    return sub


def now_on():
    entitlements.forget()
    return entitlements.plan_of(U).name


@pytest.mark.parametrize("period, days", [("month", 30), ("year", 365)])
def test_pay(shop, period, days):
    sheet = billing.start(U, "pro", period)
    assert sheet["amount"] == plans.price("pro", period) and sheet["first_payment"] is None
    assert now_on() == "free"                                                          # asking to pay switches nothing on
    shop.tell("authenticated", sheet["subscription_id"])
    assert now_on() == "free"                                                          # approved is not paid
    shop.pay(sheet["subscription_id"], days)
    assert now_on() == "pro"
    assert billing.status(U) == {"state": "renews", "plan": "pro", "period": period, "until": (datetime.now(timezone.utc) + timedelta(days=days)).date().isoformat(), "next": None}


def test_tapping_pay_twice_is_one_subscription(shop):
    assert billing.start(U, "pro", "month")["subscription_id"] == billing.start(U, "pro", "month")["subscription_id"] and len(shop.subs) == 1
    buy(shop)
    with pytest.raises(billing.Problem, match="already have"):
        billing.start(U, "pro", "month")


def test_the_same_message_twice_and_in_the_wrong_order(shop):
    sub = billing.start(U, "pro", "month")["subscription_id"]
    end = int((datetime.now(timezone.utc) + timedelta(days=30)).timestamp())
    late = shop.clock
    assert shop.tell("charged", sub, event_id="evt_same", current_end=end) == "done"
    before = [dict(r) for r in db.get_billing_subscriptions(U)]
    assert shop.tell("charged", sub, event_id="evt_same", current_end=end + 10 ** 6) == "seen before"
    shop.tell("authenticated", sub, at=late, current_end=None)                          # the first message, arriving last
    assert db.get_billing_subscriptions(U) == before and now_on() == "pro"


def test_moving_up_keeps_what_was_paid_for_and_never_collects_twice(shop):
    old = buy(shop)                                                                    # Pro, 30 days left = Rs 199
    sheet = billing.start(U, "max", "month")
    first = date.fromisoformat(sheet["first_payment"])
    assert 11 <= (first - date.today()).days <= 12                                     # the same money buys about 12 days of Max
    assert shop.subs[old]["status"] == "active" and now_on() == "pro"                  # nothing is stopped until the new one is approved
    shop.tell("authenticated", sheet["subscription_id"])
    assert now_on() == "max" and shop.subs[old]["status"] == "cancelled"
    shop.pay(sheet["subscription_id"], 42)
    assert now_on() == "max" and billing.status(U)["state"] == "renews"


def test_moving_down_waits_for_the_end_of_the_paid_time(shop):
    old = buy(shop, "max")
    sheet = billing.start(U, "pro", "month")
    assert (date.fromisoformat(sheet["first_payment"]) - datetime.now(timezone.utc).date()).days in (29, 30)
    shop.tell("authenticated", sheet["subscription_id"])
    said = billing.status(U)
    assert now_on() == "max" and shop.subs[old]["status"] == "cancelled"
    assert (said["state"], said["next"]["plan"]) == ("ends", "pro")


def test_cancel_keeps_the_paid_time(shop):
    sub = buy(shop)
    assert billing.cancel(U)["state"] == "ends" and shop.subs[sub]["status"] == "cancelled" and now_on() == "pro"
    shop.tell("cancelled", sub)
    assert now_on() == "pro"
    db.update_billing_subscription(sub, paid_until=(datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat())
    assert now_on() == "free" and billing.status(U) is None


def test_a_failed_renewal(shop):
    sub = buy(shop, days=1)
    db.update_billing_subscription(sub, paid_until=(datetime.now(timezone.utc) - timedelta(days=1)).isoformat())
    shop.tell("pending", sub)
    assert now_on() == "pro" and billing.status(U)["state"] == "retrying"
    shop.tell("halted", sub)
    assert now_on() == "free" and billing.status(U)["state"] == "failed"
    buy(shop)                                                                          # approving a new one works, and the old can't collect any more
    assert now_on() == "pro" and shop.subs[sub]["status"] == "cancelled"


def test_messages_that_must_not_switch_anything_on(shop):
    sub = billing.start(U, "pro", "month")["subscription_id"]
    end = int((datetime.now(timezone.utc) + timedelta(days=30)).timestamp())
    shop.tell("charged", sub, plan_id="plan_MAX_YEAR", current_end=end)                # not what was bought
    shop.subs["sub_other"] = {"id": "sub_other", "status": "active", "plan_id": "plan_PRO_MONTH"}
    shop.tell("charged", "sub_other", current_end=end)                                 # not one of ours
    assert now_on() == "free" and len(shop.alerts) == 2


def test_a_message_that_fails_half_way_is_done_again(shop):
    old, new = buy(shop), billing.start(U, "max", "month")["subscription_id"]
    shop.down = True
    with pytest.raises(ConnectionError):
        shop.tell("authenticated", new, event_id="evt_half")                           # the old one couldn't be stopped: Razorpay will send it again
    shop.down = False
    assert shop.tell("authenticated", new, event_id="evt_half") == "done" and shop.subs[old]["status"] == "cancelled" and now_on() == "max"


def test_a_price_that_differs_from_razorpay_is_never_charged(shop, monkeypatch):
    monkeypatch.setattr(plans, "price", lambda p, t: 199 if len(shop.subs) else 1)
    real = shop.call
    monkeypatch.setattr(billing, "_call", lambda m, p, b=None: {"item": {"amount": 19900}} if "plans" in p else real(m, p, b))
    with pytest.raises(billing.Problem, match="price"):
        billing.start(U, "pro", "month")
    assert shop.subs == {}


def test_the_daily_check_finds_a_payment_whose_message_was_lost(shop):
    sub = billing.start(U, "pro", "month")["subscription_id"]
    shop.subs[sub].update(status="active", paid_count=1, current_end=int((datetime.now(timezone.utc) + timedelta(days=30)).timestamp()))
    assert len(billing.reconcile()) == 1 and now_on() == "pro" and billing.reconcile() == []


def test_deleting_the_account_stops_the_payments_first(shop, monkeypatch):
    sub, gone = buy(shop), []
    monkeypatch.setattr(db, "delete_account", gone.append)
    shop.down = True
    with pytest.raises(HTTPException) as e:
        settings.delete_account(U)
    assert e.value.status_code == 503 and gone == []
    shop.down = False
    settings.delete_account(U)
    assert gone == [U] and shop.subs[sub]["status"] == "cancelled"


# ---------------------------------------------------------------- the allowance

def test_one_allowance_for_everything(shop, monkeypatch):
    for _ in range(plans.PLANS["free"].ai_units // 2):
        entitlements.check_and_increment(U, "interactions_logged")
    assert entitlements.units_used(U) == 200
    with pytest.raises(entitlements.LimitExceeded) as e:
        entitlements.check_and_increment(U, "ai_questions_asked")
    assert e.value.window == "month" and "starts over on 1 " in entitlements.message(e.value)
    entitlements.check_and_increment(U, "something_without_ai")
    buy(shop)
    entitlements.check_and_increment(U, "ai_questions_asked")                          # paid: carries straight on


def test_free_access_for_a_tester(shop):
    db.set_plan_grant("Someone@Example.test", None, "", "")
    assert now_on() == "tester"
    for _ in range(300):
        entitlements.check_and_increment(U, "interactions_logged")
    db.set_plan_grant("someone@example.test", (date.today() - timedelta(days=1)).isoformat(), "", "")
    assert now_on() == "free" and len(db.get_plan_grants()) == 1


def test_an_outage_is_not_unlimited_free_ai(shop, monkeypatch):
    monkeypatch.setattr(db, "get_usage_count", lambda *a: (_ for _ in ()).throw(RuntimeError("down")))
    for _ in range(entitlements.FREE_PASSES_EACH):
        entitlements.check_and_increment(U, "ai_questions_asked")
    with pytest.raises(entitlements.LimitExceeded) as e:
        entitlements.check_and_increment(U, "ai_questions_asked")
    assert e.value.window == "outage" and shop.alerts


def test_storage_has_a_limit_and_nothing_is_taken_away(shop, monkeypatch):
    monkeypatch.setattr(db, "documents_supported", lambda: True)
    kept = documents.add(U, b"x" * 100, "text/plain", "a.txt", "my passport", True)
    monkeypatch.setattr(entitlements, "storage_used", lambda uid: plans.PLANS["free"].storage)
    with pytest.raises(documents.Full):
        documents.add(U, b"x", "text/plain", "b.txt", "my visa", True)
    assert db.get_document(U, kept["id"])


def test_with_plans_off_nothing_can_be_bought(shop, monkeypatch):
    monkeypatch.delenv("PLANS_ON")
    assert not billing.ready()
    with pytest.raises(billing.Problem):
        billing.start(U, "pro", "month")


def test_nothing_left_means_no_ai_at_all_but_what_needs_none_still_works(shop, monkeypatch):
    from fastapi.testclient import TestClient

    from api.auth import get_current_user_id
    from api.main import app
    import moderation

    asked = []
    monkeypatch.setattr(moderation, "check", lambda text: asked.append(text) or {"safe": True})
    db.create_list(U, "Groceries", "🛒")
    db.add_usage(U, "ai_units", entitlements._current_period(), plans.PLANS["free"].ai_units)
    app.dependency_overrides[get_current_user_id] = lambda: U
    try:
        c = TestClient(app)
        for path, body in (("/api/chat", {"text": "Lunch with Rohan, he wants the deck by Friday", "history": []}), ("/api/ask", {"query": "What did I decide about pricing?"}),
                           ("/api/capture", {"raw_text": "Lunch with Rohan, he wants the deck by Friday"})):
            assert c.post(path, json=body).status_code == 402, path
        assert asked == []
        assert c.post("/api/transcribe", files={"file": ("a.webm", b"x")}).status_code == 402
        assert c.post("/api/chat", json={"text": "add milk to my groceries", "history": []}).status_code == 200
        assert c.post("/api/notes", json={"raw_text": "kept by hand"}).status_code == 200
        assert entitlements.units_used(U) == 200                                       # none of that was charged
    finally:
        app.dependency_overrides.pop(get_current_user_id, None)
