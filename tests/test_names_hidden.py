"""Names, phone numbers and email addresses never reach an AI (names_hidden.py), and are back in what the person reads.
Run: python -m pytest tests/test_names_hidden.py"""

import base64
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import db
import names_hidden
from api.auth import get_current_user_id
from api.main import app
from test_access import house  # noqa: F401 - the fixture
from test_people import U, world  # noqa: F401 - the fixture
from test_privacy import sent  # noqa: F401 - everything that leaves for an AI is written down


@pytest.fixture
def on(world, monkeypatch):  # noqa: F811
    monkeypatch.setitem(db._next_seen, "ok", True)
    names_hidden._lists.clear()
    db.create_person(U, "Priya Nair", "colleague")
    db.create_person(U, "Will Rao", "friend")
    yield world
    names_hidden._lists.clear()


def test_out_and_back(on):
    h = names_hidden.Hidden(U)
    said = "Priya's plan: ask PRIYA NAIR and Will to call +91 98200 12345 or write to priya@acme.co.in by 2027-01-05. I will pay 4500."
    out = h.hide(said)
    for word in ("priya", "nair", "98200", "acme"):
        assert word not in out.lower()
    assert "Will" not in out and "I will pay 4500" in out and "2027-01-05" in out
    assert h.show(out) == said.replace("PRIYA NAIR", "Priya Nair")
    assert h.show("person 99 and Phone7 are nobody's") == "person 99 and Phone7 are nobody's"


def test_ordinary_numbers_and_words_are_left_alone(on):
    h = names_hidden.Hidden(U)
    for said in ("Invoice INV-20261231001 for 1,25,000 rupees", "From 2026-12-31 10:30 to 2027-01-02 11:45", "Mom and Dr are coming", "Priyanka called", "https://x.com/9820012345678", "Willing to go"):
        assert h.hide(said) == said


def test_the_same_person_keeps_the_same_stand_in_and_a_deleted_one_is_forgotten(on):
    first = names_hidden.Hidden(U).hide("Priya")
    names_hidden.forget(U)
    db.create_person(U, "Zoya")
    assert names_hidden.Hidden(U).hide("Priya") == first
    assert all("riya" not in r["value"] for r in on.tables["name_alias"])                  # encrypted where it is kept
    db.delete_person(U, next(p["id"] for p in db.get_people(U) if p["name"] == "Zoya"))
    names_hidden.forget(U)
    assert names_hidden.Hidden(U).hide("Zoya") == "Zoya"


def test_messages_and_tool_calls(on):
    h = names_hidden.Hidden(U)
    messages = h.messages([{"role": "system", "content": "People: Priya Nair"}, {"role": "assistant", "content": None, "tool_calls": [{"id": "1", "type": "function", "function": {"name": "find", "arguments": '{"who": "Priya"}'}}]},
                           {"role": "tool", "tool_call_id": "1", "content": "Priya likes tea"}])
    assert "Priya" not in json.dumps(messages) and messages[1]["tool_calls"][0]["function"]["name"] == "find" and messages[2]["tool_call_id"] == "1"
    alias = h.hide("Priya")
    call = SimpleNamespace(function=SimpleNamespace(name="find", arguments=json.dumps({"who": alias})))
    resp = h.answer(SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=f"{alias} likes tea", tool_calls=[call]))]))
    assert resp.choices[0].message.content == "Priya likes tea" and "Priya" in call.function.arguments


def test_the_list_can_be_seen_added_to_and_switched_off(on):
    app.dependency_overrides[get_current_user_id] = lambda: U
    try:
        c = TestClient(app)
        assert {r["value"] for r in c.get("/api/names").json()["names"]} == {"Priya", "Nair", "Will", "Rao"}
        mine = next(r for r in c.post("/api/names", json={"value": "Project Falcon"}).json()["names"] if r["kind"] == "own")
        assert "Falcon" not in names_hidden.Hidden(U).hide("Project Falcon is late")
        assert c.post("/api/names", json={"value": 'a"b'}).status_code == 400
        saved = next(r for r in c.get("/api/names").json()["names"] if r["value"] == "Priya")
        assert c.delete(f"/api/names/{saved['alias']}").status_code == 404
        assert len(c.delete(f"/api/names/{mine['alias']}").json()["names"]) == 4
        assert c.put("/api/names", json={"on": False}).json()["on"] is False
        assert names_hidden.Hidden(U).hide("Priya") == "Priya"
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def signed_in():
    """The app goes by the token in the request, which these tests don't have."""
    token = jwt(U)
    return {"Authorization": f"Bearer {token}"}


def jwt(user):
    part = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")  # noqa: E731
    return f"{part({})}.{part({'sub': user})}.x"


def test_no_saved_name_leaves_for_an_ai(sent, signed_in):  # noqa: F811
    """Notes are saved, questions asked, people summed up: every request to every AI is looked at."""
    h = sent
    db._next_seen["ok"] = True
    names_hidden._lists.clear()
    words = [w for w in names_hidden.words_of(db.get_people(U))]
    assert "priya" in words
    h.log.clear()
    for path, body in (("/api/chat", {"text": "What did Priya say about the plan? Her number is 98200 12345", "history": [{"role": "user", "content": "Tell me about Priya"}]}),
                       ("/api/chat", {"text": "Met Priya, she wants the plan by Friday", "history": []}), ("/api/capture", {"raw_text": "Priya says the plan is late"}),
                       ("/api/ask", {"query": "What does Priya plan?"}), (f"/api/people/{h.priya}/brief", {}), (f"/api/people/{h.priya}/ask", {"question": "What did Priya plan?"})):
        assert h.app.post(path, json=body, headers=signed_in).status_code == 200, path
    assert h.log
    for where, body in h.log:
        assert "Priya" not in body and "98200" not in body, (where, body[max(0, body.find("Priya") - 200):body.find("Priya") + 80])


def test_a_meeting_and_a_connected_app_say_whose_they_are():
    """Both work outside an ordinary request, where nobody is known by default: then nothing could be hidden."""
    import inspect

    import api.routers.mcp as mcp
    import meetings

    assert "set_user(user_id)" in inspect.getsource(meetings._run) and "set_user(user_id)" in inspect.getsource(mcp)
