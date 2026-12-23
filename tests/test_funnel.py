"""The landing-page funnel: anonymous ticks are counted once per visitor and step, your own visits (?src=me) never count, and
nothing identifying is kept. Run: python -m pytest tests/test_funnel.py -q"""

import os
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import observability  # noqa: E402
from api.routers import admin, launch  # noqa: E402


def tick(step, visitor, src="", when=None):
    return {"created_at": (when or datetime.now(timezone.utc)).isoformat(), "user_id": None, "kind": "funnel", "name": step,
            "detail": {"v": visitor, "src": src}}


def test_funnel_counts_each_visitor_once_and_skips_own_visits():
    now = datetime.now(timezone.utc)
    events = [tick("landing", "a", "linkedin-post1"), tick("landing", "a", "linkedin-post1"), tick("landing", "b", "linkedin-post1"),
              tick("cta", "a", "linkedin-post1"), tick("login", "a", "linkedin-post1"), tick("signup_start", "a", "linkedin-post1"),
              tick("landing", "me", "me"), tick("landing", "c", "")]
    real = {"u1": {"created_at": now.isoformat(), "email": "x@example.com"}}
    f = admin._funnel(events, real, now)
    assert f["totals"] == {"landing": 3, "try": 0, "cta": 1, "login": 1, "signup_start": 1, "accounts": 1}
    by = {s["src"]: s for s in f["sources"]}
    assert by["linkedin-post1"]["landing"] == 2 and by["(no source)"]["landing"] == 1 and "me" not in by
    assert f["days"][-1]["landing"] == 3 and f["days"][-1]["accounts"] == 1


def test_visit_records_only_a_random_id_and_a_clean_source(monkeypatch):
    seen = []
    monkeypatch.setattr(observability, "record", lambda kind, name, **kw: seen.append((kind, name, kw)))
    launch.visit.__wrapped__(None, launch.VisitIn(step="landing", visitor="ab-12<script>", src="LinkedIn Post 1!"))
    kind, name, kw = seen[0]
    assert (kind, name) == ("funnel", "landing")
    assert kw["detail"] == {"v": "ab-12script", "src": "linkedinpost1"} and kw["user_id"] is None
    launch.visit.__wrapped__(None, launch.VisitIn(step="cta", visitor="", src="x"))
    assert len(seen) == 1                       # no visitor id: nothing is counted


# ---- the "try it" box on the landing page: shows a result, saves nothing ----

def _fake_reply(content):
    class _M:
        pass
    m = _M(); m.content = content
    c = _M(); c.message = m
    r = _M(); r.choices = [c]
    return r


def test_try_it_cleans_what_the_model_says(monkeypatch):
    from datetime import date
    raw = {"items": [
        {"text": "  Call   mom ", "kind": "todo", "date": "2026-12-23", "time": "20:00", "space": "Family<b>"},
        {"text": "Rohan sends proposal", "kind": "note", "date": "2026-12-30", "time": "09:00", "space": ""},
        {"text": "", "kind": "todo"}, "junk",
        {"text": "x" * 200, "kind": "weird", "date": "not-a-date", "time": "99:99", "space": "Work"}]}
    items = launch._clean_try(raw, date(2026, 12, 23))
    assert items[0] == {"text": "Call mom", "kind": "todo", "date": "2026-12-23", "time": "20:00", "space": "Familyb"}
    assert items[1]["time"] is None and items[1]["space"] == "Notes"          # a note has no reminder time
    assert len(items[2]["text"]) == 60 and items[2]["kind"] == "note" and items[2]["date"] is None and items[2]["time"] is None


def test_try_it_saves_nothing_and_is_capped(monkeypatch):
    seen = []
    monkeypatch.setattr(observability, "record", lambda *a, **k: seen.append(a))
    monkeypatch.setattr(launch.llm_budget, "can_spend", lambda *a, **k: True)
    monkeypatch.setattr(launch.llm_budget, "chat", lambda *a, **k: _fake_reply('{"items": [{"text": "Call mom", "kind": "todo", "date": "2026-12-23", "time": "20:00", "space": "Family"}]}'))
    launch._try_count.update(day="", n=0)
    out = launch.try_it.__wrapped__(None, launch.TryIn(text="Remind me to call mom tonight at 8", today="2026-12-23"))
    assert out["items"][0]["space"] == "Family" and seen == []                 # nothing recorded or stored
    launch._try_count.update(day=__import__("datetime").date.today().isoformat(), n=launch.TRY_PER_DAY)
    try:
        launch.try_it.__wrapped__(None, launch.TryIn(text="Remind me to call mom", today="2026-12-23"))
        assert False, "the daily cap should stop it"
    except launch.HTTPException as e:
        assert e.status_code == 503
    launch._try_count.update(day="", n=0)
