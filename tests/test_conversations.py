"""Saved chats: kept encrypted, one person's own, and never overwritten unseen."""

import inspect
import uuid

import pytest
from fastapi.testclient import TestClient

import crypto_utils
import db
from api.auth import get_current_user_id
from api.main import app
from evals import world


@pytest.fixture
def client(monkeypatch):
    world.build()
    monkeypatch.setitem(db._next_seen, "ok", True)
    who = {"id": world.USER}
    app.dependency_overrides[get_current_user_id] = lambda: who["id"]
    c = TestClient(app)
    c.who = who
    yield c
    app.dependency_overrides.clear()


def _said(text):
    return {"role": "user", "content": text, "at": "2026-12-31T10:00:00Z"}


def test_a_chat_is_kept_and_encrypted(client):
    cid = str(uuid.uuid4())
    assert client.put(f"/api/conversations/{cid}", json={"title": "Goa plan", "messages": [_said("book hotel")]}).json() == {"version": 1}
    row = db.get_client().tables["conversation"][0]
    assert "Goa plan" not in row["title"] and "book hotel" not in str(row["messages"])
    assert crypto_utils.decrypt(row["title"]) == "Goa plan"
    listed = client.get("/api/conversations").json()
    assert listed["ready"] and listed["conversations"][0]["title"] == "Goa plan"
    assert "messages" not in inspect.getsource(db.get_conversations).split("select(")[1].split(")")[0].replace("message_count", "")
    assert client.get(f"/api/conversations/{cid}").json()["messages"][0]["content"] == "book hotel"


def test_two_devices_never_overwrite_each_other(client):
    cid = str(uuid.uuid4())
    client.put(f"/api/conversations/{cid}", json={"messages": [_said("one")]})
    assert client.put(f"/api/conversations/{cid}", json={"messages": [_said("one"), _said("two")], "version": 1}).json() == {"version": 2}
    assert client.put(f"/api/conversations/{cid}", json={"messages": [_said("other")], "version": 1}).status_code == 409
    assert client.put(f"/api/conversations/{cid}", json={"messages": [_said("other")]}).status_code == 409
    assert len(client.get(f"/api/conversations/{cid}").json()["messages"]) == 2


def test_somebody_elses_chat_is_out_of_reach(client):
    cid = str(uuid.uuid4())
    client.put(f"/api/conversations/{cid}", json={"messages": [_said("mine")]})
    client.who["id"] = "somebody-else"
    assert client.get(f"/api/conversations/{cid}").status_code == 404
    assert client.put(f"/api/conversations/{cid}", json={"messages": [], "version": 1}).status_code == 404
    client.delete(f"/api/conversations/{cid}")
    client.who["id"] = world.USER
    assert client.get(f"/api/conversations/{cid}").status_code == 200
    assert client.get("/api/conversations/not-an-id").status_code == 404


def test_before_the_migration_chats_stay_on_the_device(client, monkeypatch):
    monkeypatch.setattr(db, "next_version_supported", lambda: False)
    assert client.get("/api/conversations").json() == {"ready": False, "conversations": []}
    assert client.put(f"/api/conversations/{uuid.uuid4()}", json={"messages": []}).status_code == 503
