"""Tests must never touch the real app: no events written to the admin dashboard's table, no emails to the admin,
no database. (A test that imports api.main loads .env, and observability would then flush its fake events - models
called "m1", "m3" - into the live app_event table, where they showed up as "nvidia fallback failed x30".)"""
import os
import pathlib
import sys
import types

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent

# Set before anything imports db/observability; load_dotenv() never overrides a variable that is already set.
os.environ["ALERT_EMAIL"] = ""
os.environ["RESEND_API_KEY"] = ""
os.environ["SUPABASE_URL"] = "http://127.0.0.1:9"
os.environ["SUPABASE_KEY"] = "test-key-not-real"
os.environ["SUPABASE_SERVICE_KEY"] = "test-key-not-real"
os.environ["SEAT_CAP"] = "0"  # the free-seat cap is off unless a test turns it on (tests/test_seats.py)


try:                                     # Newer Supabase libraries try a dead address again after 1, 2 and 4 seconds, and the address above is dead
    import postgrest._sync.request_builder as _requests_to_supabase
    if hasattr(_requests_to_supabase, "get_retry_delay"):
        _requests_to_supabase.get_retry_delay = lambda attempt: 0
except ImportError:
    pass


def every_route(app):
    """(method, path) of every address under /api/. Read from the app's own description: what `app.routes` holds differs between
    versions of FastAPI. A route left out of the description isn't here; tests/test_wiring.py knows which those are."""
    for path, methods in app.openapi()["paths"].items():
        for method in sorted(m.upper() for m in methods):
            if path.startswith("/api/") and method not in ("HEAD", "OPTIONS"):
                yield method, path


def _own_modules():
    """The app's own modules that are loaded now (not the tests, not what pip installed)."""
    for module in list(sys.modules.values()):
        path = getattr(module, "__file__", None)
        if path and (pathlib.Path(path).parent == ROOT or ROOT / "api" in pathlib.Path(path).parents):
            yield module


@pytest.fixture(autouse=True)
def _every_module_put_back():
    """Several tests put a stand-in straight into a module (cap.db = ..., mod._classify_with = ...). Left there, the tests after it
    ran against it: all of them together failed where each file alone passed."""
    before = [(module, dict(vars(module))) for module in _own_modules()]
    yield
    for module, names in before:
        now = vars(module)
        for name in [n for n in now if n not in names and not isinstance(now[n], types.ModuleType)]:      # (a part loaded meanwhile stays)
            del now[name]
        now.update(names)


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


def pytest_terminal_summary(terminalreporter):
    """On GitHub, the tests that failed are named on the run's page (the full log is only for people who are signed in)."""
    if os.environ.get("GITHUB_ACTIONS"):
        for report in (terminalreporter.stats.get("failed", []) + terminalreporter.stats.get("error", []))[:9]:
            crash = getattr(getattr(report, "longrepr", None), "reprcrash", None)
            why = str(getattr(crash, "message", report.longrepr))[:300].replace("%", "%25").replace("\r", "").replace("\n", "%0A")
            terminalreporter.write_line(f"::error title=Test failed::{report.nodeid}%0A{why}")
