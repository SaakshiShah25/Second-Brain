"""Changes made offline (sync.py): each is carried out once however often it is sent, nothing somebody else changed is overwritten, and
"tomorrow" counts from the day it was written."""
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

import db
import moderation
import search_index
import sync
from api.auth import get_current_user_id
from api.routers import chat, notes, tasks
from api.routers import sync as router
from test_people import U, world  # noqa: F401 - `world` is a fixture

TODAY = date.today()


def day(n):
    return (TODAY + timedelta(days=n)).isoformat()


@pytest.fixture
def app(world, monkeypatch):                                                         # noqa: F811
    monkeypatch.setattr(search_index, "enqueue", lambda *a, **k: None)
    for m in (tasks, notes):
        monkeypatch.setattr(m, "db", db)
        monkeypatch.setattr(m, "search_index", search_index)
    api = FastAPI()
    api.include_router(router.router, prefix="/api/sync")
    api.dependency_overrides[get_current_user_id] = lambda: U
    client = TestClient(api)

    def send(*ops):
        r = client.post("/api/sync", json={"ops": list(ops)})
        assert r.status_code == 200, r.text
        return r.json()["results"]
    client.sync, client.store = send, world
    return client


def op(kind, fields, **more):
    return {"id": str(uuid.uuid4()), "kind": kind, "fields": fields, **more}


def open_tasks():
    return {t["id"]: t for t in db.get_all_tasks_with_context(U)}


def test_an_add_sent_twice_is_saved_once(app):
    work = next(i["id"] for i in db.get_initiatives(U) if i["name"] == "Work")
    milk, note = op("add_task", {"description": "Buy milk", "initiative_id": work}), op("add_note", {"raw_text": "Rain today", "initiative_id": work})
    first, second = app.sync(milk, note), app.sync(milk, note)
    assert [r["status"] for r in first + second] == ["done"] * 4 and first == second
    assert [t["description"] for t in open_tasks().values()] == ["Buy milk"] and len(db.get_all_interactions_with_context(U)) == 1


def test_adding_then_changing_the_same_thing_offline(app):
    a = op("add_task", {"description": "Call Priya"})
    out = app.sync(a, op("edit_task", {"due_date": day(3)}, before={"due_date": None}, target_op=a["id"]),
                   op("edit_task", {"status": "done"}, before={"status": "open"}, target_op=a["id"]))
    t = open_tasks()[out[0]["id"]]
    assert [r["status"] for r in out] == ["done"] * 3 and (t["due_date"], t["status"]) == (day(3), "done")


def test_somebody_changed_it_meanwhile(app):
    t = db.create_task(U, None, "Send the quote", due_date=day(1))
    db.update_task_fields(U, t, due_date=day(5))                                     # on the laptop
    mine = op("edit_task", {"due_date": day(2)}, before={"due_date": day(1)}, target=t)
    assert app.sync(mine) == [{"op": mine["id"], "status": "conflict", "id": t, "now": {"due_date": day(5)}}]
    assert open_tasks()[t]["due_date"] == day(5)                                     # nothing overwritten
    again = op("edit_task", {"due_date": day(2)}, before={"due_date": day(5)}, target=t)     # "use mine"
    assert app.sync(again)[0]["status"] == "done" and open_tasks()[t]["due_date"] == day(2)


def test_a_change_to_something_else_in_it_is_no_clash(app):
    t = db.create_task(U, None, "Send the quote", due_date=day(1))
    db.update_task_fields(U, t, description="Send the new quote")
    assert app.sync(op("edit_task", {"due_date": day(2)}, before={"due_date": day(1)}, target=t))[0]["status"] == "done"
    assert (open_tasks()[t]["description"], open_tasks()[t]["due_date"]) == ("Send the new quote", day(2))


def test_a_repeating_todo_is_ticked_once(app):
    t = db.create_task(U, None, "Vitamins", due_date=day(0), repeat="daily")
    tick = op("edit_task", {"status": "done"}, before={"status": "open", "due_date": day(0)}, target=t)
    app.sync(tick)
    assert open_tasks()[t]["due_date"] == day(1)
    app.sync(tick)                                                                   # the answer got lost
    assert app.sync(tick)[0]["status"] == "done" and open_tasks()[t]["due_date"] == day(1)


def test_ticked_on_both(app):
    t = db.create_task(U, None, "Buy milk")
    db.update_task_status(U, t, "done")
    assert app.sync(op("edit_task", {"status": "done"}, before={"status": "open"}, target=t))[0]["status"] == "done"


def test_gone_and_somebody_elses(app):
    t, theirs = db.create_task(U, None, "Buy milk"), db.create_task("someone-else", None, "Their secret")
    note = db.create_interaction("someone-else", raw_text="Their note")
    db.delete_task(U, t)
    out = app.sync(op("edit_task", {"status": "done"}, target=t), op("edit_task", {"description": "x"}, target=theirs), op("edit_note", {"raw_text": "x"}, target=note),
                   op("edit_task", {"status": "done"}, target_op=str(uuid.uuid4())))
    assert [r["status"] for r in out] == ["gone"] * 4
    assert next(r for r in db.get_all_tasks_with_context("someone-else"))["description"] == "Their secret"


def test_one_that_is_refused_stops_nothing_else_and_can_be_sent_again(app):
    bad = op("add_task", {"description": "x", "initiative_id": 99999})
    out = app.sync(bad, op("add_task", {"description": "Buy milk"}))
    assert [r["status"] for r in out] == ["refused", "done"] and "space" in out[0]["message"]
    assert db.get_sync_op(U, bad["id"]) is None


def test_note_edits(app):
    n = db.create_interaction(U, raw_text="Old", summary="Old")
    assert app.sync(op("edit_note", {"raw_text": "New"}, before={"raw_text": "Old"}, target=n))[0]["status"] == "done"
    assert app.sync(op("edit_note", {"raw_text": "Other"}, before={"raw_text": "Old"}, target=n))[0]["now"] == {"raw_text": "New"}


@pytest.mark.parametrize("saved_first", [True, False])
def test_a_try_that_died_half_way(app, saved_first):
    """The server stopped between claiming the id and writing down that it was done."""
    a = op("add_task", {"description": "Buy milk"})
    db.create_task(U, None, "Buy milk")                                              # an older one with the same words
    app.store.tables["task"][-1]["created_at"] = "2026-01-01T00:00:00+00:00"
    db.claim_sync_op(U, a["id"])
    claimed = app.store.tables["sync_op"][-1]
    now = datetime.now(timezone.utc)
    claimed["done"], claimed["created_at"] = False, now.isoformat()
    if saved_first:
        db.create_task(U, None, "Buy milk")
        app.store.tables["task"][-1]["created_at"] = now.isoformat()
    assert app.sync(a, op("add_task", {"description": "Later"})) == [{"op": a["id"], "status": "busy"}]      # may still be running; the order is kept
    claimed["created_at"] = (now - timedelta(minutes=5)).isoformat()
    assert app.sync(a)[0]["status"] == "done"
    assert len([t for t in open_tasks().values() if t["description"] == "Buy milk"]) == 2                    # the old one and this one, never a third


def test_a_message_is_sorted_once_and_counts_from_the_day_it_was_written(app, monkeypatch):
    seen = []

    async def pretend(body, request, user_id):
        import date_utils
        from fastapi.concurrency import run_in_threadpool
        assert body.save_only and body.history == []
        seen.append(await run_in_threadpool(date_utils.resolve_relative_phrase, "tomorrow"))
        return {"intent": "capture", "status": "saved", "parts": []}
    monkeypatch.setattr(chat, "chat", pretend)
    m = {"id": str(uuid.uuid4()), "written_on": day(-2), "message": {"text": "dentist tomorrow", "history": [{"role": "user", "content": "old"}]}}
    assert app.post("/api/sync/message", json=m).json()["status"] == "done"
    assert app.post("/api/sync/message", json=m).json() == {"status": "again"} and seen == [day(-1)]
    import date_utils
    assert date_utils.day_written() == TODAY                                         # and only for that message


def test_a_message_the_ai_could_not_take_is_kept_to_send_again(app, monkeypatch):
    async def down(body, request, user_id):
        raise HTTPException(503, "The AI is busy")
    monkeypatch.setattr(chat, "chat", down)
    m = {"id": str(uuid.uuid4()), "message": {"text": "dentist tomorrow"}}
    assert app.post("/api/sync/message", json=m).status_code == 503 and db.get_sync_op(U, m["id"]) is None

    async def busy(body, request, user_id):
        return {"intent": "blocked", "answer": moderation.UNAVAILABLE_MESSAGE}
    monkeypatch.setattr(chat, "chat", busy)
    assert app.post("/api/sync/message", json=m).status_code == 503 and db.get_sync_op(U, m["id"]) is None
    db.claim_sync_op(U, m["id"])
    app.store.tables["sync_op"][-1].update(done=False, created_at=(datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat())    # (after 90 days it is cleared away)
    assert app.post("/api/sync/message", json=m).json() == {"status": "unsure"}      # never saved twice behind the person's back


def test_before_the_migration_nothing_is_taken(app, monkeypatch):
    monkeypatch.setattr(db, "offline_supported", lambda: False)
    assert app.post("/api/sync", json={"ops": [op("add_task", {"description": "x"})]}).status_code == 503


def test_a_wrong_clock():
    assert sync.written("1999-01-01") == TODAY and sync.written(None) == TODAY and sync.written(day(-3)) == TODAY - timedelta(days=3)
