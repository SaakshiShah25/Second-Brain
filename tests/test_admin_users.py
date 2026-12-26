"""The admin page leaves out test accounts, and the Excel export lists the real ones with their usage."""
import io
from datetime import datetime, timedelta, timezone

import pytest
from openpyxl import load_workbook

import db
from api.routers import admin

NOW = datetime.now(timezone.utc)
iso = lambda days: (NOW - timedelta(days=days)).isoformat()


@pytest.fixture
def world(monkeypatch):
    accounts = {
        "a": {"email": "real.active@gmail.com", "created_at": iso(20), "last_sign_in_at": iso(1)},
        "b": {"email": "real.quiet@gmail.com", "created_at": iso(40), "last_sign_in_at": iso(15)},
        "c": {"email": "real.gone@gmail.com", "created_at": iso(60), "last_sign_in_at": iso(45)},
        "d": {"email": "never.came@gmail.com", "created_at": iso(5), "last_sign_in_at": None},
        "t1": {"email": "load1@myconfia.local", "created_at": iso(30), "last_sign_in_at": iso(30)},
        "t2": {"email": "someone@example.com", "created_at": iso(30), "last_sign_in_at": iso(30)},
    }
    events = [
        {"user_id": "a", "kind": "request", "name": "POST /api/chat", "created_at": iso(1), "tokens": None},
        {"user_id": "a", "kind": "request", "name": "GET /api/tasks", "created_at": iso(3), "tokens": None},
        {"user_id": "a", "kind": "usage", "name": "interactions_logged", "created_at": iso(3), "tokens": None},
        {"user_id": "a", "kind": "llm", "name": "extraction", "created_at": iso(3), "tokens": 5000},
        {"user_id": "t1", "kind": "request", "name": "GET /x", "created_at": iso(1), "tokens": None},
        {"user_id": "b", "kind": "refused", "name": "GET /y", "created_at": iso(0), "tokens": None},   # not real use
    ]
    notes = [{"user_id": "a", "created_at": iso(3)}, {"user_id": "a", "created_at": iso(9)}, {"user_id": "c", "created_at": iso(50)}]
    monkeypatch.setattr(db, "get_all_users", lambda: accounts)
    monkeypatch.setattr(db, "get_app_events", lambda since: events)
    monkeypatch.setattr(db, "get_note_dates", lambda: notes)
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    # the permanent per-day record: "c" used the app on 3 days long before the 30 days of events we keep
    monkeypatch.setattr(db, "get_activity_days", lambda: [{"user_id": "c", "day": iso(d)[:10]} for d in (58, 55, 50)])
    return accounts


def test_test_accounts_are_recognised(monkeypatch):
    for email in ("load1@myconfia.local", "both@myconfia.local", "x@example.com", "a@b.test"):
        assert admin.is_test_account(email), email
    assert admin.is_test_account("sanketshah3@gmail.com")                    # not a real inbox, hidden by name
    for email in ("me@company.com", "someone@gmail.com", "", None):
        assert not admin.is_test_account(email), email
    monkeypatch.setenv("ADMIN_HIDE_EMAILS", "Someone.Else@Gmail.com, other@x.com")
    assert admin.is_test_account("someone.else@gmail.com") and admin.is_test_account("other@x.com")


def test_the_table_has_only_real_people_with_a_status_and_day_counts(world):
    rows = {r["email"]: r for r in admin._users_table()}
    assert "sanketshah3@gmail.com" not in rows
    assert set(rows) == {"real.active@gmail.com", "real.quiet@gmail.com", "real.gone@gmail.com", "never.came@gmail.com"}
    a = rows["real.active@gmail.com"]
    assert a["status"] == "Active (last 7 days)" and a["days_as_member"] == 21   # joined 20 days ago: the day joined is day 1
    assert a["days_used"] == 3 and a["days_with_a_note"] == 2     # activity on 2 days + a note on one more day (9 days ago)
    assert a["captures_30"] == 1 and a["tokens_30"] == 5000 and a["days_since_last_use"] == 1
    assert rows["real.quiet@gmail.com"]["status"] == "Quiet (8-30 days)" and rows["real.quiet@gmail.com"]["days_used"] == 0
    assert rows["real.gone@gmail.com"]["days_used"] == 3          # 3 recorded days from long ago; the note was saved on one of them
    assert rows["real.gone@gmail.com"]["status"] == "Inactive (30+ days)" and rows["real.gone@gmail.com"]["days_with_a_note"] == 1
    assert rows["never.came@gmail.com"]["status"] == "Never signed in" and rows["never.came@gmail.com"]["last_used"] is None
    assert len(admin._users_table(include_test=True)) == 6


def test_the_excel_file_has_both_sheets_and_the_right_columns(world):
    wb = load_workbook(io.BytesIO(admin.users_workbook(admin._users_table())))
    assert wb.sheetnames == ["All users", "Inactive", "About these columns"]
    header = [c.value for c in wb["All users"][1]]
    assert header[:2] == ["Email", "Status"] and "Days used (all time)" in header and "Days since last use" in header
    assert not any("could have been used" in h or "% of those" in h for h in header)
    assert wb["All users"].max_row == 5                      # header + 4 real people
    not_using = [r[0].value for r in wb["Inactive"].iter_rows(min_row=2)]
    assert sorted(not_using) == ["never.came@gmail.com", "real.gone@gmail.com"]


def test_the_backup_ai_card_counts_notes_that_went_through_nvidia(monkeypatch):
    nowiso = NOW.isoformat()
    events = [
        {"user_id": "a", "kind": "llm", "name": "extraction", "model": "nvidia/nemotron-3-ultra-550b-a55b", "tokens": 5300, "created_at": nowiso, "detail": {"fallback": True}},
        {"user_id": "a", "kind": "llm", "name": "extraction", "model": "nvidia/nemotron-3-ultra-550b-a55b", "tokens": 5200, "created_at": nowiso, "detail": {"fallback": True}},
        {"user_id": "a", "kind": "llm", "name": "moderation", "model": "qwen/qwen4-35b-a3b", "tokens": 900, "created_at": nowiso, "detail": {"fallback": True}},
        {"user_id": "a", "kind": "llm", "name": "extraction", "model": "openai/gpt-oss-120b", "tokens": 5700, "created_at": nowiso, "detail": {}},
        {"user_id": "a", "kind": "limit", "name": "groq_tokens_per_minute", "created_at": nowiso, "detail": {"feature": "extraction"}},
        {"user_id": "a", "kind": "limit", "name": "groq_tokens_per_minute", "created_at": nowiso, "detail": {"feature": "intent"}},
        {"user_id": "a", "kind": "limit", "name": "nvidia_fallback_failed", "model": "nvidia/nemotron-3-ultra-550b-a55b", "created_at": nowiso, "detail": {"message": "timed out"}},
        *[{"user_id": "a", "kind": "usage", "name": "interactions_logged", "created_at": nowiso, "detail": {}} for _ in range(4)],
    ]
    blank = {"status": None, "duration_ms": None, "model": None, "tokens": None, "error_id": None}   # real events always have these
    events = [{**blank, **e} for e in events]
    monkeypatch.setattr(db, "get_all_users", lambda: {"a": {"email": "real@gmail.com", "created_at": iso(5), "last_sign_in_at": iso(0)}})
    monkeypatch.setattr(db, "get_app_events", lambda since: events)
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    monkeypatch.setenv("NVIDIA_API_KEY", "x")
    out = admin._overview(1)
    fb = out["fallback"]
    assert fb["enabled"] and fb["notes"] == 2 and fb["failed"] == 1 and fb["logged"] == 4
    assert fb["groq_refused"] == 2                      # every step counts now, not only note reading
    assert fb["calls"] == 3 and fb["steps"] == [{"step": "extraction", "count": 2}, {"step": "moderation", "count": 1}]
    assert fb["tokens"] == 11400 and fb["models"][0] == {"model": "nvidia/nemotron-3-ultra-550b-a55b", "notes": 2}
    assert fb["last_failure"] == "timed out"
    # the NVIDIA model is not listed against Groq's daily budget
    assert not any(b["model"].startswith("nvidia/") for b in out["budget"])


def test_days_are_calendar_days_so_days_used_cannot_look_bigger_than_days_since_joining():
    # joined late on the 1st, now early on the 14th: 12 days and a few hours have passed, but it is 13 calendar days
    now = datetime(2026, 11, 14, 3, 0, tzinfo=timezone.utc)
    assert admin._days_ago("2026-11-01T22:00:00+00:00", now) == 13
    assert admin._days_ago("2026-11-14T00:30:00+00:00", now) == 0
    assert admin._days_ago("2026-11-13T23:59:00+00:00", now) == 1
    assert admin._days_ago(None, now) is None


def test_activity_days_are_written_once_and_survive_a_missing_table(monkeypatch):
    import observability

    saved = []
    monkeypatch.setattr(db, "upsert_activity_days", lambda rows: saved.append(rows))
    monkeypatch.setattr(observability, "_active_seen", set())
    monkeypatch.setattr(observability, "_active_retry_at", 0.0)
    batch = [
        {"user_id": "a", "kind": "request", "created_at": "2026-11-14T08:00:00+00:00"},
        {"user_id": "a", "kind": "llm", "created_at": "2026-11-14T09:00:00+00:00"},       # same person, same day
        {"user_id": "a", "kind": "refused", "created_at": "2026-11-15T09:00:00+00:00"},   # a refused call is not use
        {"user_id": None, "kind": "request", "created_at": "2026-11-14T09:00:00+00:00"},  # the cron job is nobody
    ]
    observability._save_active_days(batch)
    observability._save_active_days(batch)                                               # already saved: nothing more to write
    assert saved == [[{"user_id": "a", "day": "2026-11-14"}]]

    def boom(rows):
        raise RuntimeError("no table")

    monkeypatch.setattr(db, "upsert_activity_days", boom)
    observability._save_active_days([{"user_id": "b", "kind": "request", "created_at": "2026-11-14T08:00:00+00:00"}])   # no crash
    assert observability._active_retry_at > 0


def test_a_person_with_no_stored_data_shows_zero_not_blank_and_sent_notes_are_not_stored_notes(monkeypatch):
    # nine notes were sent and processed, then deleted: logged in the events, nothing stored now
    events = [{"user_id": "a", "kind": "usage", "name": "interactions_logged", "created_at": iso(20), "tokens": None} for _ in range(9)]
    monkeypatch.setattr(db, "get_all_users", lambda: {"a": {"email": "p@gmail.com", "created_at": iso(40), "last_sign_in_at": iso(20)}})
    monkeypatch.setattr(db, "get_app_events", lambda since: events)
    monkeypatch.setattr(db, "get_note_dates", lambda: [])
    monkeypatch.setattr(db, "get_activity_days", lambda: [])
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [{"user_id": "someone-else", "notes": 3, "tasks": 1}])   # the function works, they have no row
    row = admin._users_table()[0]
    assert row["captures_30"] == 9 and row["notes"] == 0 and row["tasks"] == 0 and row["days_with_a_note"] == 0


def test_sent_saved_and_failed_notes_are_counted_with_reasons_and_in_the_excel(monkeypatch):
    nowiso = NOW.isoformat()
    blank = {"status": None, "duration_ms": None, "model": None, "tokens": None, "error_id": None, "detail": {}}
    def ev(name, **kw):
        return {**blank, "user_id": "a", "kind": "usage", "name": name, "created_at": nowiso, **kw}
    events = [ev("interactions_logged") for _ in range(6)] + [ev("capture_saved") for _ in range(3)] + [
        ev("capture_failed", detail={"reason": "AI busy or out of budget"}), ev("capture_failed", detail={"reason": "AI busy or out of budget"}),
        ev("capture_failed", detail={"reason": "error"}),
    ]
    events = [{**blank, **e} for e in events]
    monkeypatch.setattr(db, "get_all_users", lambda: {"a": {"email": "real@gmail.com", "created_at": iso(5), "last_sign_in_at": iso(0)}})
    monkeypatch.setattr(db, "get_app_events", lambda since: events)
    monkeypatch.setattr(db, "get_note_dates", lambda: [])
    monkeypatch.setattr(db, "get_activity_days", lambda: [])
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    out = admin._overview(7)["notes_outcome"]
    assert out["sent"] == 6 and out["saved"] == 3 and out["failed"] == 3 and out["unknown"] == 0
    assert out["reasons"][0] == {"reason": "AI busy or out of budget", "count": 2}
    row = admin._users_table()[0]
    assert (row["captures_30"], row["saved_30"], row["failed_30"]) == (6, 3, 3)
    assert row["sent_tracked"] == 6 and row["sent_before_tracking"] == 0 and row["in_progress"] == 0


def test_a_capture_records_how_it_ended(monkeypatch):
    import asyncio
    from fastapi import HTTPException
    from api.routers import capture

    seen = []
    monkeypatch.setattr(capture.observability, "record", lambda kind, name, **kw: seen.append((name, kw.get("status"), kw.get("detail"))))

    async def ok(*a, **k):
        return {"status": "saved"}

    async def busy(*a, **k):
        raise HTTPException(429, "busy")

    async def boom(*a, **k):
        raise RuntimeError("x")

    monkeypatch.setattr(capture, "_capture_text_attempt", ok)
    assert asyncio.run(capture._capture_text_core("u", "t", None, None, None)) == {"status": "saved"}
    monkeypatch.setattr(capture, "_capture_text_attempt", busy)
    with pytest.raises(HTTPException):
        asyncio.run(capture._capture_text_core("u", "t", None, None, None))
    monkeypatch.setattr(capture, "_capture_text_attempt", boom)
    with pytest.raises(RuntimeError):
        asyncio.run(capture._capture_text_core("u", "t", None, None, None))
    assert [s[0] for s in seen] == ["capture_saved", "capture_failed", "capture_failed"]
    assert seen[1][2]["reason"] == "AI busy or out of budget" and seen[2][2]["reason"] == "error"


def test_events_with_test_only_model_names_never_count_as_real_usage(monkeypatch):
    blank = {"status": None, "duration_ms": None, "tokens": None, "error_id": None, "user_id": None, "created_at": NOW.isoformat()}
    events = [
        {**blank, "kind": "llm", "name": "extraction", "model": "m3", "tokens": 5300, "detail": {"fallback": True}},
        {**blank, "kind": "limit", "name": "nvidia_fallback_failed", "model": "m1", "detail": {"error": "HTTPError"}},
    ]
    monkeypatch.setattr(db, "get_all_users", lambda: {})
    monkeypatch.setattr(db, "get_app_events", lambda since: events)
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    fb = admin._overview(7)["fallback"]
    assert fb["notes"] == 0 and fb["failed"] == 0 and fb["models"] == []


def test_notes_sent_before_result_tracking_began_are_split_from_the_ones_that_can_be_compared(monkeypatch):
    blank = {"status": None, "duration_ms": None, "model": None, "tokens": None, "error_id": None, "detail": {}, "user_id": "a", "kind": "usage"}
    ev = lambda name, days: {**blank, "name": name, "created_at": iso(days)}
    # 5 sent over the last 20 days; outcomes only exist from 2 days ago: 3 sent since, of which 2 saved and 1 still unaccounted for
    events = [ev("interactions_logged", d) for d in (20, 15, 10)] + [ev("interactions_logged", d) for d in (2, 1, 0)] \
        + [ev("capture_saved", 2), ev("capture_saved", 1)]
    monkeypatch.setattr(db, "get_all_users", lambda: {"a": {"email": "real@gmail.com", "created_at": iso(30), "last_sign_in_at": iso(0)}})
    monkeypatch.setattr(db, "get_app_events", lambda since: events)
    monkeypatch.setattr(db, "get_note_dates", lambda: [])
    monkeypatch.setattr(db, "get_activity_days", lambda: [])
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    row = admin._users_table()[0]
    assert row["captures_30"] == 6 and row["sent_before_tracking"] == 3 and row["sent_tracked"] == 3
    assert row["saved_30"] == 2 and row["failed_30"] == 0 and row["in_progress"] == 1
    wb = load_workbook(io.BytesIO(admin.users_workbook([row])))
    assert wb.sheetnames[-1] == "About these columns" and "tracking began" in wb["About these columns"]["A2"].value


def test_timestamps_with_odd_fraction_digits_still_give_days_since(monkeypatch):
    now = datetime(2026, 11, 16, 9, 0, tzinfo=timezone.utc)
    for ts in ("2026-11-16T04:50:12.12345+00:00", "2026-11-15T04:50:12.1+00:00", "2026-11-15T04:50:12.123456Z", "2026-11-15"):
        assert admin._days_ago(ts, now) in (0, 1), ts
    assert admin._days_ago("2026-11-16T04:50:12.12345+00:00", now) == 0


def test_events_this_server_could_not_save_still_show_instead_of_a_page_of_zeros(monkeypatch):
    import observability

    monkeypatch.setattr(db, "get_all_users", lambda: {})
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    monkeypatch.setattr(db, "get_app_events", lambda since: [])          # the table reads fine but is empty: writes are failing
    monkeypatch.setattr(observability, "_table_ok", False)
    monkeypatch.setattr(observability, "_last_error", "permission denied for table app_event")
    monkeypatch.setattr(observability, "_recent", __import__("collections").deque(
        [{"created_at": NOW.isoformat(), "user_id": "a", "kind": "llm", "name": "extraction", "model": "openai/gpt-oss-120b",
          "tokens": 4200, "status": None, "duration_ms": 10, "error_id": None, "detail": {}}], maxlen=10))
    o = admin._overview(1)
    assert o["persisted"] is False
    assert o["data_health"]["saving"] is False and "permission denied" in o["data_health"]["last_error"]
    assert next(b["used"] for b in o["budget"] if b["model"] == "openai/gpt-oss-120b") == 4200


# ---- the redesigned page: windows, "active", plain problems, people ----

def _ev(**kw):
    base = {"user_id": "a", "kind": "request", "name": "GET /api/tasks", "status": 200, "duration_ms": None, "model": None,
            "tokens": None, "error_id": None, "detail": {}, "created_at": NOW.isoformat()}
    return {**base, **kw}


def _page(monkeypatch, events, accounts=None, **kw):
    accounts = accounts if accounts is not None else {
        "a": {"email": "ann@gmail.com", "created_at": iso(30), "last_sign_in_at": iso(0)},
        "b": {"email": "bob@gmail.com", "created_at": iso(20), "last_sign_in_at": iso(9)},
        "c": {"email": "cy@gmail.com", "created_at": iso(0), "last_sign_in_at": None}}
    monkeypatch.setattr(admin, "_events", lambda since: (events, True))
    monkeypatch.setattr(db, "get_all_users", lambda: accounts)
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [{"user_id": "a", "notes": 3, "note_bytes": 2048, "tasks": 2, "task_bytes": 1024,
                                                             "documents": 0, "document_bytes": 0, "index_chunks": 0, "index_bytes": 0}])
    return admin._overview(**kw)


def test_today_means_since_midnight_in_the_admins_timezone_not_the_last_24_hours(monkeypatch):
    yesterday_late = (NOW - timedelta(hours=26)).isoformat()
    out = _page(monkeypatch, [_ev(created_at=yesterday_late), _ev(user_id="b")], days=1, tz=0)
    assert out["summary"]["active"] == 1                       # only today's request: 26 hours ago is yesterday
    assert len(out["daily"]) == 1
    out = _page(monkeypatch, [_ev(created_at=yesterday_late)], days=7, tz=330)
    assert len(out["daily"]) == 7 and sum(1 for d in out["daily"] if d["active"]) == 1     # quiet days are listed too
    # a person in India (UTC+5:30) just after local midnight sees that moment as the start of a new day
    assert out["daily"][-1]["day"] == (NOW + timedelta(minutes=330)).date().isoformat()


def test_active_means_a_person_used_the_app_not_that_the_admin_looked_at_this_page(monkeypatch):
    events = [_ev(user_id="a", name="GET /api/admin/overview"),            # the owner opening the dashboard
              _ev(user_id="a", kind="limit", name="ai_unavailable"),       # something that happened to them
              _ev(user_id="b", name="POST /api/chat")]
    out = _page(monkeypatch, events, days=1)
    assert out["summary"]["active"] == 1
    people = {p["email"]: p for p in out["people"]}
    assert people["bob@gmail.com"]["active"] and not people["ann@gmail.com"]["active"]
    assert out["people"][0]["email"] == "bob@gmail.com"                    # active people first


def test_problems_are_in_plain_words_say_what_the_person_saw_and_hide_what_the_app_handled(monkeypatch):
    events = [_ev(kind="error", name="POST /api/capture/text (saving your note)", status=500, error_id="AB12CD", detail={"message": "boom"}),
              _ev(kind="error", name="POST /api/capture/text (saving your note)", status=500, error_id="EF34", user_id="b", detail={"message": "boom"}),
              _ev(kind="limit", name="ai_unavailable", detail={"route": "POST /api/ask"}),
              _ev(kind="limit", name="groq_tokens_per_minute"), _ev(kind="limit", name="groq_tokens_per_minute"),
              _ev(kind="limit", name="nvidia_fallback_failed")]
    out = _page(monkeypatch, events, days=1)
    titles = {i["title"]: i for i in out["issues"]}
    assert titles["Something broke while saving a note"]["count"] == 2 and titles["Something broke while saving a note"]["people"] == 2
    assert titles["Something broke while saving a note"]["refs"] == ["AB12CD", "EF34"]
    assert "reference code" in titles["Something broke while saving a note"]["impact"]
    assert titles["Something broke while saving a note"]["where"] == "POST /api/capture/text"      # the route, without the area words
    assert titles["Something broke while saving a note"]["cause"] == "Error: boom" and titles["Something broke while saving a note"]["hint"]
    assert "The AI was too busy while answering a question" in titles
    assert not any("Groq" in t or "backup" in t for t in titles)           # handled by the app: nobody was stopped
    assert {"title": "Groq's per-minute limit was reached", "count": 2} in out["handled"]
    assert out["summary"]["stopped_people"] == 1 + 1                       # a and b (a: error + busy, b: error)


def test_people_show_this_period_and_what_is_stored_separately(monkeypatch):
    events = [_ev(user_id="a", kind="usage", name="interactions_logged"), _ev(user_id="a", kind="usage", name="interactions_logged"),
              _ev(user_id="a", kind="usage", name="ai_questions_asked"), _ev(user_id="a", kind="usage", name="capture_saved"),
              _ev(user_id="a", kind="usage", name="capture_failed", detail={"reason": "cancelled by the person"})]
    out = _page(monkeypatch, events, days=1)
    ann = next(p for p in out["people"] if p["email"] == "ann@gmail.com")
    assert ann["notes"] == 2 and ann["questions"] == 1 and ann["stored"] == {"notes": 3, "tasks": 2, "kb": 3}
    assert out["summary"]["notes_sent"] == 2 and out["summary"]["notes_saved"] == 1
    assert out["summary"]["notes_failed"] == 0                             # pressing Stop is not a failure
    assert out["summary"]["new_signups"] == 1                              # cy joined today


def test_the_nightly_email_looks_back_24_hours_whatever_time_it_runs(monkeypatch):
    seen = []
    monkeypatch.setattr(admin, "_events", lambda since: (seen.append(since) or [], True))
    monkeypatch.setattr(db, "get_all_users", lambda: {})
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    out = admin._overview(1, rolling=True)
    assert abs((datetime.fromisoformat(out["since"]) - (datetime.now(timezone.utc) - timedelta(days=1))).total_seconds()) < 5
    assert len(out["daily"]) in (1, 2)


def test_expected_404s_and_bots_are_not_problems_but_a_missing_api_address_is(monkeypatch):
    events = [_ev(kind="refused", name="GET /api/push/key", status=404, detail={"message": "Push notifications aren't set up on this server."})] * 6 + [
        _ev(kind="refused", name="GET /", status=404, user_id=None), _ev(kind="refused", name="HEAD /", status=404, user_id=None),
        _ev(kind="refused", name="POST /api/brief/send-daily-emails", status=404, user_id=None, detail={"message": "Not Found"})]
    out = _page(monkeypatch, events, days=1)
    assert [(i["severity"], i["where"], i["count"]) for i in out["issues"]] == [("setup", "POST /api/brief/send-daily-emails", 1)]
    assert out["issues"][0]["people"] == 0 and "no longer has" in out["issues"][0]["hint"]
    assert out["summary"]["problems"] == 1 and out["summary"]["stopped_people"] == 0 and out["daily"][-1]["problems"] == 1


def test_a_problem_can_be_traced_who_how_often_where_and_when(monkeypatch):
    events = [_ev(kind="error", name="POST /api/notes/{id} (opening or editing notes)", status=500, error_id="AAA111", user_id="a",
                  detail={"type": "ReadTimeout", "message": "The read operation timed out", "at": "api/routers/notes.py:88 in update_note"}),
              _ev(kind="error", name="POST /api/notes/{id} (opening or editing notes)", status=500, error_id="BBB222", user_id="a",
                  detail={"type": "ReadTimeout", "message": "The read operation timed out", "at": "api/routers/notes.py:88 in update_note"})]
    issue = _page(monkeypatch, events, days=1)["issues"][0]
    assert issue["severity"] == "broke" and issue["count"] == 2 and issue["people"] == 1
    assert issue["who"] == [{"who": "ann@gmail.com", "count": 2}]
    assert issue["cause"] == "ReadTimeout: The read operation timed out" and issue["at"] == "api/routers/notes.py:88 in update_note"
    assert [o["ref"] for o in issue["occurrences"]] == ["BBB222", "AAA111"] and "slowly" in issue["hint"]


def test_todos_and_list_items_are_counted_from_the_data_and_shown_per_day(monkeypatch):
    monkeypatch.setattr(db, "get_notes_since", lambda since: [{"user_id": "a", "created_at": iso(0)}, {"user_id": "a", "created_at": iso(0)}])
    monkeypatch.setattr(db, "get_tasks_since", lambda since: [{"user_id": "a", "created_at": iso(0), "list_id": None},
                                                               {"user_id": "b", "created_at": iso(0), "list_id": 5},
                                                               {"user_id": "b", "created_at": iso(0), "list_id": 6}])
    out = _page(monkeypatch, [], days=1)
    assert (out["summary"]["notes_saved"], out["summary"]["todos_saved"], out["summary"]["list_items_saved"]) == (2, 1, 2)
    assert out["daily"][-1]["notes"] == 2 and out["daily"][-1]["todos"] == 1 and out["daily"][-1]["items"] == 2


def test_month_by_month_comes_from_lasting_data(monkeypatch):
    accounts = {"a": {"email": "ann@gmail.com", "created_at": "2026-10-03T00:00:00+00:00", "last_sign_in_at": None},
                "b": {"email": "bob@gmail.com", "created_at": "2026-11-10T00:00:00+00:00", "last_sign_in_at": None},
                "t": {"email": "x@example.com", "created_at": "2026-11-10T00:00:00+00:00", "last_sign_in_at": None}}
    monkeypatch.setattr(db, "get_all_users", lambda: accounts)
    monkeypatch.setattr(db, "get_note_dates", lambda: [{"user_id": "a", "created_at": "2026-10-04T00:00:00+00:00"},
                                                       {"user_id": "a", "created_at": "2026-11-04T00:00:00+00:00"},
                                                       {"user_id": "t", "created_at": "2026-11-04T00:00:00+00:00"}])
    monkeypatch.setattr(db, "get_tasks_since", lambda since: [{"user_id": "b", "created_at": "2026-11-11T00:00:00+00:00", "list_id": None},
                                                               {"user_id": "b", "created_at": "2026-11-11T00:00:00+00:00", "list_id": 2}])
    monkeypatch.setattr(db, "get_activity_days", lambda: [{"user_id": "a", "day": "2026-10-04"}, {"user_id": "a", "day": "2026-11-04"},
                                                          {"user_id": "b", "day": "2026-11-11"}, {"user_id": "t", "day": "2026-11-11"}])
    monkeypatch.setattr(db, "get_monthly_usage", lambda resource: [{"user_id": "a", "period": "2026-11-01", "count": 4}])
    rows = {r["month"]: r for r in admin._monthly()["months"]}
    assert rows["2026-10"]["new_signups"] == 1 and rows["2026-10"]["active"] == 1 and rows["2026-10"]["notes"] == 1
    nov = rows["2026-11"]
    assert (nov["new_signups"], nov["accounts"], nov["active"], nov["notes"], nov["todos"], nov["list_items"], nov["questions"]) == (1, 2, 2, 1, 1, 1, 4)
    assert nov["came_back"] == 1 and nov["was_active_before"] == 1       # ann was active in October and again in November
    assert list(rows)[0] >= "2026-12" and rows[list(rows)[0]]["partial"]  # newest first, the running month marked partial
    monkeypatch.setattr(db, "get_activity_days", lambda: (_ for _ in ()).throw(RuntimeError("no table")))
    assert admin._monthly()["months"][0]["active"] is None               # a missing table shows as a dash, not as zero


def test_every_number_on_the_overview_leaves_out_test_accounts_and_stray_speed_tests(world, monkeypatch):
    now = NOW.isoformat()
    ev = lambda uid, kind, name, **kw: {"user_id": uid, "kind": kind, "name": name, "created_at": now, "tokens": kw.get("tokens"),
                                       "model": kw.get("model"), "status": kw.get("status"), "duration_ms": None, "error_id": None, "detail": kw.get("detail")}
    events = [
        ev("a", "usage", "interactions_logged"), ev("a", "usage", "capture_saved"), ev("a", "llm", "extraction", tokens=700, model="llama"),
        # a test account sent 3 notes, used 90,000 tokens and hit an error: none of it may show
        *[ev("t1", "usage", "interactions_logged") for _ in range(3)], ev("t1", "llm", "extraction", tokens=90000, model="llama"),
        ev("t1", "error", "POST /api/capture", status=500, detail={"type": "Boom", "message": "x"}),
        ev("t1", "limit", "user_monthly_cap"),
        # my own speed tests: AI calls with nobody attached, named like no real feature
        ev(None, "llm", "chat", tokens=40000, model="qwen"), ev(None, "llm", "llm_chain", tokens=40000, model="qwen"),
    ]
    monkeypatch.setattr(db, "get_app_events", lambda since: events)
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [{"user_id": "a", "notes": 2, "tasks": 1}, {"user_id": "t1", "notes": 500, "tasks": 500}])
    out = admin._overview(7)
    assert out["summary"]["notes_sent"] == 1 and out["summary"]["problems"] == 0
    assert out["errors"] == [] and out["limits"] == []
    assert [f["tokens"] for f in out["features"]] == [700]                   # only the real person's AI use
    assert out["storage"]["notes"] == 2 and out["storage"]["tasks"] == 1     # not the test account's 500
    assert {u["email"] for u in out["users"]} == {"real.active@gmail.com"}
    assert out["accounts"] == 4 and out["hidden_accounts"] == 2              # load1@myconfia.local and someone@example.com


def test_the_launch_tab_accounts_for_every_signup_and_leaves_out_test_accounts(monkeypatch):
    import seats

    accounts = {
        "h1": {"email": "first@gmail.com", "created_at": iso(0), "last_sign_in_at": iso(0)},
        "h2": {"email": "second@gmail.com", "created_at": iso(0), "last_sign_in_at": iso(0)},
        "old": {"email": "veteran@gmail.com", "created_at": iso(90), "last_sign_in_at": iso(1)},
        "w": {"email": "waiting@gmail.com", "created_at": iso(0), "last_sign_in_at": iso(0)},
        "lost": {"email": "never.opened@gmail.com", "created_at": iso(0), "last_sign_in_at": iso(0)},
        "t": {"email": "load1@myconfia.local", "created_at": iso(0), "last_sign_in_at": iso(0)},
    }
    claims = [
        {"user_id": "old", "email": "veteran@gmail.com", "kind": "existing", "claimed_at": iso(2)},
        {"user_id": "t", "email": "load1@myconfia.local", "kind": "test", "claimed_at": iso(0)},
        {"user_id": "h2", "email": "second@gmail.com", "kind": "new", "claimed_at": iso(0.1)},
        {"user_id": "h1", "email": "first@gmail.com", "kind": "new", "claimed_at": iso(0.2)},
    ]
    waitlist = [{"email": "Waiting@gmail.com", "source": "signed_in", "created_at": iso(0)},
                {"email": "stranger@x.com", "source": "landing", "created_at": iso(0)}]
    monkeypatch.setenv("SEAT_CAP", "25")
    monkeypatch.setattr(db, "get_all_users", lambda: accounts)
    monkeypatch.setattr(db, "get_seat_claims", lambda: claims)
    monkeypatch.setattr(db, "get_waitlist", lambda: waitlist)
    monkeypatch.setattr(db, "get_app_events", lambda since: [])
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [{"user_id": "h1", "notes": 3, "tasks": 2}])
    monkeypatch.setattr(db, "get_activity_days", lambda: [{"user_id": "h1", "day": iso(0)[:10]}])
    out = admin._launch()
    assert out["setup"]["ready"] and out["seats"] == {"cap": 25, "used": 2, "left": 23, "open": True}
    assert [(h["seat"], h["email"]) for h in out["holders"]] == [(1, "first@gmail.com"), (2, "second@gmail.com")]   # in the order they joined
    first = out["holders"][0]
    assert first["notes"] == 3 and first["todos"] == 2 and first["activated"] and first["days_used"] == 1
    assert out["holders"][1]["activated"] is False                                   # signed up, saved nothing yet
    states = {o["email"]: o["state"] for o in out["others"]}
    assert states == {"waiting@gmail.com": "On the waitlist", "never.opened@gmail.com": "Signed up, has not opened the app yet"}
    assert [(w["email"], w["has_account"]) for w in out["waitlist"]] == [("Waiting@gmail.com", True), ("stranger@x.com", False)]
    assert out["totals"]["holders"] == 2 and out["totals"]["activated"] == 1 and out["totals"]["waitlist"] == 2
    assert "load1@myconfia.local" not in str(out)                                      # no test account anywhere


def test_the_launch_tab_says_so_when_the_seat_tables_are_missing(monkeypatch):
    monkeypatch.setattr(db, "get_all_users", lambda: {})
    monkeypatch.setattr(db, "get_seat_claims", lambda: (_ for _ in ()).throw(RuntimeError("no such table")))
    monkeypatch.setattr(db, "get_waitlist", lambda: (_ for _ in ()).throw(RuntimeError("no such table")))
    monkeypatch.setattr(db, "get_app_events", lambda since: [])
    monkeypatch.setattr(db, "get_storage_by_user", lambda: [])
    monkeypatch.setattr(db, "get_activity_days", lambda: [])
    out = admin._launch()
    assert not out["setup"]["ready"] and "migration_53_seats.sql" in out["setup"]["problem"]
