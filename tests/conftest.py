"""Tests must never touch the real app: no events written to the admin dashboard's table, no emails to the admin,
no database. (A test that imports api.main loads .env, and observability would then flush its fake events - models
called "m1", "m3" - into the live app_event table, where they showed up as "nvidia fallback failed x30".)"""
import os

import pytest

# Set before anything imports db/observability; load_dotenv() never overrides a variable that is already set.
os.environ["ALERT_EMAIL"] = ""
os.environ["RESEND_API_KEY"] = ""
os.environ["SUPABASE_URL"] = "http://127.0.0.1:9"
os.environ["SUPABASE_KEY"] = "test-key-not-real"
os.environ["SUPABASE_SERVICE_KEY"] = "test-key-not-real"
os.environ["SEAT_CAP"] = "0"  # the free-seat cap is off unless a test turns it on (tests/test_seats.py)


@pytest.fixture(autouse=True)
def _no_event_persistence(monkeypatch):
    import db
    import observability

    import api.routers.push
    import push_notify

    # Some tests swap these for stand-ins and don't put them back.
    monkeypatch.setattr(push_notify, "db", db)
    monkeypatch.setattr(api.routers.push, "push_notify", push_notify)
    # What one test's made-up database answered ("that table is there") says nothing about the next test's.
    for name in [n for n in vars(db) if n.endswith("_seen") and isinstance(getattr(db, n), dict)]:
        monkeypatch.setattr(db, name, {"ok": False, "asked": 0.0})
    db._keys_by_id.clear()
    db._keys_by_user.clear()
    monkeypatch.setattr(observability, "_ensure_worker", lambda: None)  # events stay in memory, nothing is flushed
    yield
    observability._pending.clear()
