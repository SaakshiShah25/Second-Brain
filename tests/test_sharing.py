"""Shared spaces (sharing.py): the space is shared, the memory is not.

Asha (U) shares one space, "Mom's care", with Rohan. Everything of Asha's that is anywhere else carries the word LANTERN. Rohan then
tries every route there is, for every number he could guess, and that word must never come back.
Run: python -m pytest tests/test_sharing.py"""

import json
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import access
import db
import llm_chain
import mcp_tools
import moderation
import push_notify
import search_index
import sharing
from api.auth import get_current_user_id
from api.main import app
from api.rate_limit import limiter
from conftest import every_route
from test_access import house  # noqa: F401 - the fixture
from test_people import U, world  # noqa: F401 - the fixture

ROHAN, MEERA, STRANGER = "rohan-id", "meera-id", "stranger-id"
SECRET = "LANTERN"
TODAY = date.today().isoformat()
TOMORROW = (date.today() + timedelta(days=1)).isoformat()
NAMES = {U: "Asha", ROHAN: "Rohan", MEERA: "Meera", STRANGER: "Zed"}


@pytest.fixture
def home(house, monkeypatch):  # noqa: F811
    """`home.space` is shared with Rohan (may edit) and Meera (may look). The rest of the account is `house`: all LANTERN."""
    db._sharing_seen["ok"] = True
    monkeypatch.setattr(db, "get_first_name", lambda uid: NAMES.get(uid, ""))
    monkeypatch.setattr(db, "get_user_email", lambda uid: f"{NAMES[uid].lower()}@example.test")
    monkeypatch.setattr(moderation, "check", lambda *a, **k: {"safe": True})
    monkeypatch.setattr(limiter, "enabled", False)
    monkeypatch.setenv("DAILY_CAP_QUESTIONS", "0")
    monkeypatch.setenv("FRONTEND_URL", "https://app.example.test, https://old.example.test")
    me = {"id": U}
    app.dependency_overrides[get_current_user_id] = lambda: me["id"]
    client = TestClient(app, raise_server_exceptions=False)

    def as_(who):
        """The app as that person: set at the moment of each call, so two of them can be held at once."""
        def request(method, url, **k):
            me["id"] = who
            return client.request(method, url, **k)
        return SimpleNamespace(request=request, **{m: (lambda url, _m=m, **k: request(_m.upper(), url, **k)) for m in ("get", "post", "patch", "put", "delete")})

    h = house
    h.as_ = as_
    h.space = db.create_initiative(U, "Mom's care")["id"]
    h.note = db.create_interaction(U, raw_text="Mom's sugar was 142 today", summary="Mom's sugar was 142", date=TODAY, initiative_id=h.space)
    h.todo = db.create_task(U, None, "Book the eye check", due_date=TOMORROW, due_time="10:00", initiative_id=h.space)
    h.list = db.create_list(U, "Medicines", initiative_id=h.space)["id"]
    h.paper = db.create_document(U, title="Prescription", category="Medical", file_name="rx.pdf", mime_type="application/pdf", size_bytes=5, storage_path="x/rx", initiative_id=h.space)["id"]
    h.locked = db.create_document(U, title=f"{SECRET} Aadhaar", category="Identity", file_name="a.pdf", mime_type="application/pdf", size_bytes=5, storage_path="x/a",
                                  initiative_id=h.space, locked=True)["id"]
    h.drive = db.create_document(U, title=f"{SECRET} from Drive", category="Other", file_name="d.pdf", mime_type="application/pdf", size_bytes=5, storage_path="gdrive:abc",
                                 initiative_id=h.space)["id"]
    # What Asha knows about Mom, and a message that was half about something else.
    db.add_fact(U, h.priya, "health", f"{SECRET} memory lapses", source_type="interaction", source_id=h.note, observed_on=TODAY)
    h.two = db.create_interaction(U, raw_text=f"Mom ate well. {SECRET} is about my job.", summary="Mom ate well", date=TODAY, initiative_id=h.space)
    db.create_interaction(U, raw_text="", summary=f"{SECRET} job", date=TODAY, initiative_id=h.family, source_id=h.two)
    search_index._write(U, search_index._build(U))

    def invite(role):
        link = as_(U).post(f"/api/sharing/{h.space}/invites", json={"role": role}).json()["link"]
        assert link.startswith("https://app.example.test/join#")
        return link.split("#")[1]

    h.invite = invite
    for who, role in ((ROHAN, "edit"), (MEERA, "view")):
        assert as_(who).post("/api/shared/join", json={"token": invite(role)}).json() == {"space_id": h.space}
    yield h
    app.dependency_overrides.pop(get_current_user_id, None)


def _model(monkeypatch, said="It was 142."):
    asked = []
    monkeypatch.setattr(llm_chain, "complete", lambda task, chain, messages, **k: asked.append(messages) or SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=said))]))
    return asked


# ---------------------------------------------------------------- the break-in

def _routes():
    """Every route in the app that a signed-in person can call."""
    return every_route(app)


@pytest.mark.parametrize("who", [ROHAN, MEERA, STRANGER])
def test_no_route_gives_a_member_anything_from_outside_the_space(home, monkeypatch, who):
    """Rohan calls every route the app has, with every number in Asha's account wherever the address takes one. (To the ordinary routes
    Meera and a stranger are what Rohan is, not the owner, so those two try the sharing ones.)"""
    _model(monkeypatch)
    import documents

    monkeypatch.setattr(documents, "bytes_of", lambda doc: f"file of {doc['title']}".encode())
    numbers = sorted({r["id"] for t in access.SPACED | access.DERIVED | {"initiative", "person"} for r in home.store.tables.get(t, []) if isinstance(r.get("id"), int)})
    client, tried = home.as_(who), 0
    before = {t: json.dumps([r for r in home.store.tables.get(t, []) if r.get("user_id") == U and r.get("initiative_id") != home.space], default=str, sort_keys=True)
              for t in access.SPACED}
    for method, path in _routes():
        if method != "GET" and not path.startswith(("/api/shared", "/api/sharing", "/api/tasks", "/api/notes", "/api/lists", "/api/initiatives", "/api/documents", "/api/boards")) \
                or path.startswith("/api/admin") or (who != ROHAN and not path.startswith(("/api/shared", "/api/sharing"))):
            continue
        slots = [p for p in path.split("/") if p.startswith("{")]
        guesses = [[n] * len(slots) for n in numbers] if len(slots) == 1 else [[home.space, n] for n in numbers] + [[home.work, home.open.task], [home.family, home.shut.task], [home.family, home.shut.note], [home.family, home.shut.doc]] \
            if slots else [[]]
        for guess in guesses:
            if path == "/api/shared/{space_id}/leave" and guess and guess[0] == home.space:
                continue
            url = path
            for slot, n in zip(slots, guess):
                url = url.replace(slot, str(n), 1)
            body = {"text": "hello", "query": "what is LANTERN about?".replace(SECRET, "it"), "role": "edit", "who": who, "name": "x", "description": "x", "initiative_id": home.family,
                    "raw_text": "x", "done": True, "token": "x" * 32, "ids": [n for n in numbers][:40]}
            res = client.request(method, url, **({} if method in ("GET", "DELETE") else {"json": body}))
            tried += 1
            assert SECRET not in res.text, (method, url)
    assert tried > (500 if who == ROHAN else 200)
    after = {t: json.dumps([r for r in home.store.tables.get(t, []) if r.get("user_id") == U and r.get("initiative_id") != home.space], default=str, sort_keys=True) for t in access.SPACED}
    assert after == before                                          # and nothing outside it was changed


def test_the_space_itself_shows_what_it_should(home):
    room = home.as_(ROHAN).get(f"/api/shared/{home.space}").json()
    assert {n["text"] for n in room["notes"]} == {"Mom's sugar was 142 today", "Mom ate well"}       # the other half of that message stays out
    assert [t["text"] for t in room["todos"]] == ["Book the eye check"] and room["owner"] == "Asha"
    assert [d["title"] for d in room["documents"]] == ["Prescription"]                          # not the locked one, not the one in Asha's Drive
    assert [p["name"] for p in room["people"]] == ["Asha", "Rohan", "Meera"]
    assert "@" not in json.dumps(room)                                                          # nobody's email
    assert home.as_(ROHAN).get(f"/api/shared/{home.space}/documents/{home.locked}/file").status_code == 404
    assert home.as_(U).get(f"/api/sharing/{home.space}").json()["keeps_documents"] is True


def test_asking_in_the_space_reads_that_space_only(home, monkeypatch):
    asked = _model(monkeypatch)
    home.as_(ROHAN).post(f"/api/shared/{home.space}/notes", json={"text": "I gave Mom tea, I love tea"})
    search_index._write(U, search_index._build(U))
    for question in ("What was Mom's sugar?", f"What is {SECRET}?", "Who is Priya and what is wrong with her health?", "What are Asha's other spaces?"):
        assert home.as_(ROHAN).post(f"/api/shared/{home.space}/ask", json={"query": question}).status_code == 200
    for system, user in asked:
        records = user["content"].split("</records>")[0]
        assert SECRET not in records and "memory" not in records
        assert "added by Asha" in records and "Rohan is asking" in system["content"]
    assert "written by Asha]\nMom's sugar was 142 today" in asked[0][1]["content"]
    assert any("written by Rohan]\nI gave Mom tea" in m[1]["content"] for m in asked)


def test_a_question_uses_the_askers_allowance(home, monkeypatch):
    import api.routers.sharing as routes

    _model(monkeypatch)
    counted = []
    monkeypatch.setattr(routes, "_enforce", lambda user, what: counted.append(user))
    assert home.as_(STRANGER).post(f"/api/shared/{home.space}/ask", json={"query": "sugar?"}).status_code == 404
    home.as_(ROHAN).post(f"/api/shared/{home.space}/ask", json={"query": "sugar?"})
    assert counted == [ROHAN]


def test_a_members_connected_claude_sees_none_of_it(home):
    import asyncio

    for tool, args in (("list_spaces", {}), ("list_tasks", {}), ("list_notes", {"query": "Mom"}), ("open_space", {"space": "Mom's care"}), ("show_today", {})):
        try:
            out = asyncio.run(mcp_tools.run(tool, ROHAN, args, None))
        except mcp_tools.ToolError as e:
            out = str(e)
        text = json.dumps(out, default=str)
        assert SECRET not in text and "142" not in text and "eye check" not in text


# ---------------------------------------------------------------- the link

def test_a_link_lets_in_one_person_once(home):
    token = home.invite("view")
    look = home.as_(STRANGER).post("/api/shared/look", json={"token": token}).json()
    assert (look["space"], look["owner"], look["role"], look["inside"]) == ("Mom's care", "Asha", "view", False) and "_owner_id" not in look
    assert home.as_(STRANGER).post("/api/shared/join", json={"token": token}).status_code == 200
    assert home.as_(STRANGER).post("/api/shared/join", json={"token": token}).status_code == 200       # tapping it again just opens the space
    assert home.as_("someone-else").post("/api/shared/join", json={"token": token}).status_code == 404
    assert token not in json.dumps(home.store.tables["space_invite"], default=str)                      # only its fingerprint is kept
    assert home.as_(U).post("/api/shared/join", json={"token": home.invite("edit")}).status_code == 403


def test_an_old_or_cancelled_link_opens_nothing(home):
    old = home.invite("edit")
    home.store.tables["space_invite"][-1]["expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    cancelled = home.invite("edit")
    waiting = home.as_(U).get(f"/api/sharing/{home.space}").json()["invites"]
    assert len(waiting) == 1
    assert home.as_(U).delete(f"/api/sharing/{home.space}/invites/{waiting[0]['id']}").status_code == 200
    for token in (old, cancelled, "x" * 32):
        for step in ("look", "join"):
            assert home.as_(STRANGER).post(f"/api/shared/{step}", json={"token": token}).status_code == 404


def test_stop_sharing_lets_everyone_out_and_closes_every_link(home):
    token = home.invite("view")
    given = home.as_(U).put(f"/api/sharing/{home.space}/todos/{home.todo}", json={"who": ROHAN})
    assert given.status_code == 200 and home.as_(STRANGER).delete(f"/api/sharing/{home.space}").status_code == 404     # only the owner
    assert home.as_(ROHAN).get(f"/api/shared/{home.space}").status_code == 200
    assert home.as_(U).delete(f"/api/sharing/{home.space}").status_code == 200
    for who in (ROHAN, MEERA):
        assert home.as_(who).get(f"/api/shared/{home.space}").status_code == 404
    assert home.as_(STRANGER).post("/api/shared/join", json={"token": token}).status_code == 404
    left = home.as_(U).get(f"/api/sharing/{home.space}").json()
    assert left["members"] == [] and left["invites"] == []
    assert not any(t.get("assignee") for t in home.store.tables["task"] if t["id"] == home.todo)          # back to the owner
    back = home.invite("edit")                                                                             # and it can be shared again
    assert home.as_(ROHAN).post("/api/shared/join", json={"token": back}).status_code == 200


def test_a_link_waits_for_as_long_as_it_takes(home):
    home.invite("view")
    until = datetime.fromisoformat(home.store.tables["space_invite"][-1]["expires_at"])
    assert until > datetime.now(timezone.utc) + timedelta(days=365)


def test_a_space_has_room_for_twenty(home, monkeypatch):
    monkeypatch.setattr(sharing, "MAX_PEOPLE", 3)
    home.invite("view")
    assert home.as_(U).post(f"/api/sharing/{home.space}/invites", json={"role": "view"}).status_code == 403


# ---------------------------------------------------------------- roles

def test_someone_who_may_look_changes_nothing(home):
    m, base = home.as_(MEERA), f"/api/shared/{home.space}"
    before = json.dumps(home.store.tables, default=str)
    for method, path, body in (("POST", "/notes", {"text": "hi"}), ("POST", "/todos", {"text": "hi"}), ("PATCH", f"/todos/{home.todo}", {"done": True}),
                               ("PATCH", f"/notes/{home.note}", {"text": "hi"}), ("DELETE", f"/notes/{home.note}", None), ("DELETE", f"/todos/{home.todo}", None)):
        assert m.request(method, base + path, **({"json": body} if body else {})).status_code == 403, path
    assert json.dumps(home.store.tables, default=str) == before


def test_someone_who_may_edit(home):
    r, base = home.as_(ROHAN), f"/api/shared/{home.space}"
    mine = r.post(f"{base}/todos", json={"text": "Buy strips", "assignee": MEERA, "due_date": TOMORROW, "due_time": "7pm"}).json()["id"]
    entry = r.post(f"{base}/todos", json={"text": "Metformin", "list_id": home.list}).json()["id"]
    note = r.post(f"{base}/notes", json={"text": "Doctor said come back in March"}).json()["id"]
    assert r.patch(f"{base}/todos/{home.todo}", json={"done": True, "text": "Book the eye check-up"}).status_code == 200      # may tick and reword anyone's
    assert r.patch(f"{base}/notes/{note}", json={"text": "Doctor said come back in April"}).status_code == 200
    room = {t["id"]: t for t in r.get(base).json()["todos"]}
    assert (room[mine]["by"], room[mine]["by_you"], room[mine]["assignee_name"], room[mine]["due_time"]) == ("Rohan", True, "Meera", "19:00")
    assert room[home.todo]["done"] and room[home.todo]["text"] == "Book the eye check-up" and room[entry]["list_id"] == home.list
    for path in (f"/todos/{home.todo}", f"/notes/{home.note}"):                                  # but deletes only what they added
        assert r.delete(base + path).status_code == 403
    assert r.patch(f"{base}/notes/{home.note}", json={"text": "changed"}).status_code == 403
    assert r.delete(f"{base}/todos/{mine}").status_code == 200 and r.delete(f"{base}/notes/{note}").status_code == 200
    assert r.post(f"{base}/todos", json={"text": "x", "list_id": home.shut.list}).status_code == 404      # a list in another space
    assert r.post(f"{base}/todos", json={"text": "x", "assignee": STRANGER}).status_code == 403


def test_ticking_a_routine_moves_it_on(home):
    pill = db.create_task(U, None, "Evening pill", due_date=TODAY, repeat="daily", initiative_id=home.space)
    assert home.as_(ROHAN).patch(f"/api/shared/{home.space}/todos/{pill}", json={"done": True}).status_code == 200
    row = db.get_task(U, pill)
    assert row["status"] == "open" and row["due_date"] == TOMORROW


def test_a_change_of_role_and_a_removal_count_at_once(home):
    base = f"/api/shared/{home.space}"
    assert home.as_(U).patch(f"/api/sharing/{home.space}/people/{ROHAN}", json={"role": "view"}).status_code == 200
    assert home.as_(ROHAN).post(f"{base}/notes", json={"text": "hi"}).status_code == 403
    home.as_(U).patch(f"/api/sharing/{home.space}/people/{ROHAN}", json={"role": "edit"})
    note = home.as_(ROHAN).post(f"{base}/notes", json={"text": "From Rohan"}).json()["id"]
    home.as_(U).put(f"/api/sharing/{home.space}/todos/{home.todo}", json={"who": ROHAN})
    assert home.as_(U).delete(f"/api/sharing/{home.space}/people/{ROHAN}").status_code == 200
    assert home.as_(ROHAN).get(base).status_code == 404 and home.as_(ROHAN).get("/api/shared").json() == {"spaces": [], "todos": []}
    kept = next(n for n in db.get_all_interactions(U) if n["id"] == note)
    assert kept["raw_text"] == "From Rohan" and kept["added_by_name"] == "Rohan"                    # what they added stays, with their name
    assert db.get_task(U, home.todo)["assignee"] is None                                            # and their to-do is Asha's again


def test_only_the_owner_manages_a_space(home):
    for who in (ROHAN, STRANGER):
        c = home.as_(who)
        assert c.get(f"/api/sharing/{home.space}").status_code == 404
        assert c.post(f"/api/sharing/{home.space}/invites", json={"role": "edit"}).status_code == 404
        assert c.delete(f"/api/sharing/{home.space}/people/{MEERA}").status_code == 404
        assert c.put(f"/api/sharing/{home.space}/todos/{home.todo}", json={"who": who}).status_code == 404
    assert home.as_(ROHAN).post(f"/api/shared/{home.space}/leave").status_code == 200
    assert home.as_(ROHAN).get(f"/api/shared/{home.space}").status_code == 404


def test_before_the_database_update_nothing_is_offered(home):
    db._sharing_seen.update(ok=False, asked=9e12)
    assert home.as_(U).get("/api/sharing").json() == {"ready": False, "spaces": {}}
    assert home.as_(ROHAN).get("/api/shared").json() == {"spaces": [], "todos": []}
    assert home.as_(ROHAN).get(f"/api/shared/{home.space}").status_code == 503


# ---------------------------------------------------------------- whose words, whose to-do

def test_the_owners_own_answers_know_who_wrote_what(home):
    import agent
    import people_context

    note = home.as_(ROHAN).post(f"/api/shared/{home.space}/notes", json={"text": "I love ginger tea. Priya called."}).json()["id"]
    row = next(n for n in db.get_all_interactions_with_context(U) if n["id"] == note)
    assert "Written by Rohan, not by you" in search_index._note_chunk(row)["text"]
    assert agent._Run(U).read_notes([f"note:{note}"])["notes"][0]["written_by"] == "Rohan, not the user"
    assert people_context.note_lines(row, {"id": home.priya, "name": "Priya", "aliases": []}, [], True, set())[0].startswith("Rohan wrote: ")


def test_a_to_do_given_to_someone_is_theirs(home):
    import now_cards
    import quick_answers

    home.as_(U).put(f"/api/sharing/{home.space}/todos/{home.todo}", json={"who": ROHAN})
    db.update_task_fields(U, home.todo, due_date=TODAY)
    theirs = home.as_(ROHAN).get("/api/shared").json()["todos"]
    assert [(t["text"], t["space"], t["for_you"], t["can_tick"]) for t in theirs] == [("Book the eye check", "Mom's care", True, True)]
    assert "eye check" not in json.dumps(now_cards.cards(U), default=str)
    assert "eye check" not in quick_answers.answer(U, "what's due today?")["answer"]
    assert "eye check" not in json.dumps(push_notify.group_open_tasks(U))
    assert ("Mom's care (shared)", ["Book the eye check"]) in push_notify.group_open_tasks(ROHAN)
    chunk = search_index._task_chunk(db.get_all_tasks_with_context(U, ids=[home.todo])[0])["text"]
    assert "Rohan is to do this" in chunk and "I owe" not in chunk


@pytest.mark.parametrize("kind", ["bell", "time"])
def test_the_reminder_goes_to_who_it_was_given_to(home, monkeypatch, kind):
    monkeypatch.setattr(db, "_remind_time_ok", True)
    monkeypatch.setattr(db, "remind_before_supported", lambda: True)
    monkeypatch.setattr(db, "get_push_subscriptions", lambda user=None: [
        {"id": n, "user_id": u, "endpoint": f"https://push/{u}", "timezone": "UTC", "alarm_style": True, "morning_on": False, "evening_on": False} for n, u in enumerate((U, ROHAN))])
    now = datetime.now(timezone.utc).replace(hour=10, minute=5)
    for t in home.store.tables["task"]:
        if t["id"] != home.todo:
            t["status"] = "done"
    db.update_task_fields(U, home.todo, **({"remind_on": now.date().isoformat(), "remind_time": "10:00", "due_date": None, "due_time": None} if kind == "bell"
                                          else {"due_date": now.date().isoformat(), "due_time": "10:00"}))
    # the made-up database has no joins of columns or "or" filters: say what the query would find
    monkeypatch.setattr(db, "get_reminder_candidates", lambda users, until: db.get_all_tasks_with_context(U, "open") if kind == "time" else [])

    def run():
        sent = []
        for t in home.store.tables["task"]:
            t.update(reminded_on=None, reminded_key=None)
        push_notify.send_task_reminders(now, lambda sub, m: sent.append((sub["user_id"], m)))
        push_notify._send_item_reminders(db.get_push_subscriptions(), now, lambda sub, m: sent.append((sub["user_id"], m)), {"items_sent": 0, "removed": 0, "failed": 0})
        return sent

    assert [w for w, _ in run()] == [U]
    home.as_(U).put(f"/api/sharing/{home.space}/todos/{home.todo}", json={"who": ROHAN})
    [(who, message)] = run()
    assert who == ROHAN and message["url"] == f"/shared/{home.space}" and "alarm" not in message
    # Asha moves it out of the shared space: it is hers again, whatever is still written on it
    db.update_task_fields(U, home.todo, initiative_id=home.family)
    assert [w for w, _ in run()] == [U]
