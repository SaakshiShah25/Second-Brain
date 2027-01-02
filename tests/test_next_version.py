"""My context, asking for a plan, and looking through Gmail, Slack and Drive. Nothing here goes over the network."""

import base64
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import access
import connections
import db
import entitlements
import google_link
import mcp_tokens
import mcp_tools
import other_apps
from api.auth import get_current_user_id
from api.main import app
from test_access import house  # noqa: F401 - the fixture
from test_people import U, world  # noqa: F401 - the fixture


@pytest.fixture
def client(house, monkeypatch):  # noqa: F811
    monkeypatch.setitem(db._next_seen, "ok", True)
    monkeypatch.setitem(db._google_seen, "ok", True)
    for k, v in {"GOOGLE_CLIENT_ID": "id", "GOOGLE_CLIENT_SECRET": "s", "SLACK_CLIENT_ID": "id", "SLACK_CLIENT_SECRET": "s", "FRONTEND_URL": "https://app.example.test", "MCP_TOKEN_SECRET": "x" * 40}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(db, "get_user_email", lambda uid: "asha@example.test")
    app.dependency_overrides[get_current_user_id] = lambda: U
    c = TestClient(app)
    c.house = house
    yield c
    app.dependency_overrides.clear()
    entitlements.forget()


# ---- my context

def test_what_an_app_is_told_is_what_the_page_shows(client):
    client.put("/api/context", json={"about": "I run a small bakery."})
    shown = client.get("/api/context").json()
    assert "I run a small bakery." in shown["preview"] and "Priya" in shown["preview"]
    assert "bakery" not in str(client.house.store.tables["my_context"])                      # encrypted
    left_out = client.put("/api/context", json={"parts": {"people": False, "due": False, "nonsense": True}}).json()
    assert "Priya" not in left_out["preview"] and "Due this week" not in left_out["preview"] and "nonsense" not in left_out["parts"]
    with access.using(access.Pass(spaces=frozenset(), write=False, documents=False)):       # an app that may see no space
        told = mcp_tools.get_my_context(U, {})
    assert "bakery" in told["text"] and not told["data"]["people"]


# ---- plans without payments

def test_asking_for_a_plan_and_being_given_it(client, monkeypatch):
    monkeypatch.setitem(db._billing_seen, "ok", True)
    monkeypatch.setattr("api.auth.verified_email", lambda uid: "asha@example.test")
    entitlements.forget()
    assert client.get("/api/billing").json()["wants"] is None
    assert client.post("/api/billing/interest", json={"plan": "pro"}).json() == {"wants": "pro"}
    assert client.post("/api/billing/interest", json={"plan": "free"}).status_code == 422
    assert client.get("/api/billing").json()["wants"] == "pro"
    assert db.get_all_plan_interest()[0]["email"] == "asha@example.test"
    assert entitlements.plan_of(U).name == "free"                    # asking changes nothing
    db.set_plan_grant("asha@example.test", None, "", "admin", "pro")
    entitlements.forget()
    assert entitlements.plan_of(U).name == "pro"
    db.set_plan_grant("asha@example.test", "2020-01-01", "", "admin", "pro")
    entitlements.forget()
    assert entitlements.plan_of(U).name == "free"


# ---- Gmail, Slack, Drive

def _answer(body=None, status=200, content=b""):
    return SimpleNamespace(status_code=status, ok=status < 400, json=lambda: body, content=content)


def _state(url):
    return dict(p.split("=", 1) for p in url.split("?")[1].split("&"))["state"].replace("%3D", "=")


def test_slack_is_connected_searched_and_forgotten(client, monkeypatch):
    calls = []

    def post(url, data=None, headers=None, timeout=None):
        calls.append((url, data, headers))
        if url.endswith("oauth.v2.access"):
            return _answer({"ok": True, "authed_user": {"id": "U1", "access_token": "xoxp-secret"}, "team": {"name": "Acme"}})
        if url.endswith("search.messages"):
            return _answer({"ok": True, "messages": {"matches": [{"iid": "1", "ts": "1767175200.0001", "username": "ravi", "channel": {"name": "launch"}, "text": "<@U2|asha> see <https://x.co|the plan> &amp; reply", "permalink": "https://acme.slack.com/p1"}]}})
        return _answer({"ok": True})

    monkeypatch.setattr(other_apps.requests, "post", post)
    assert client.get("/api/apps").json()["slack"] == {"ready": True, "on": False, "who": None}
    assert client.get("/api/apps/slack/search?q=plan").status_code == 400
    state = _state(client.post("/api/apps/slack/start").json()["url"])
    app.dependency_overrides[get_current_user_id] = lambda: "somebody-else"
    assert client.post("/api/apps/slack/finish", json={"code": "code", "state": state}).status_code == 400       # not theirs to finish
    app.dependency_overrides[get_current_user_id] = lambda: U
    assert client.post("/api/apps/slack/finish", json={"code": "code", "state": state}).status_code == 200
    assert client.post("/api/apps/slack/finish", json={"code": "code", "state": state}).status_code == 400       # once only
    assert "xoxp" not in str(client.house.store.tables["slack_grant"])
    got = client.get("/api/apps/slack/search?q=plan").json()
    assert got[0]["text"] == "@asha see the plan & reply" and got[0]["title"] == "#launch"
    assert calls[-1][2] == {"Authorization": "Bearer xoxp-secret"}
    client.delete("/api/apps/slack")
    assert client.get("/api/apps").json()["slack"]["on"] is False


def test_access_taken_away_at_slack_is_noticed(client, monkeypatch):
    db.save_slack_grant(U, access_token="x", team="Acme", slack_user="U1")
    monkeypatch.setattr(other_apps.requests, "post", lambda *a, **k: _answer({"ok": False, "error": "token_revoked"}))
    assert client.get("/api/apps/slack/search?q=a").status_code == 400 and db.get_slack_grant(U) is None


def _grant(feature):
    db.save_google_grant(U, feature, access_token="at", refresh_token="rt", expires_at="2099-01-01T00:00:00+00:00", email="asha@example.test")


def test_mail_is_found_and_its_wording_brought_over(client, monkeypatch):
    b = lambda s: base64.urlsafe_b64encode(s.encode()).decode().rstrip("=")  # noqa: E731
    mail = {"id": "abc123def", "threadId": "t1", "internalDate": "1767175200000", "snippet": "Hi &amp; hello", "payload": {"headers": [{"name": "Subject", "value": "Flat rent"}, {"name": "From", "value": '"Ravi K" <ravi@x.co>'}],
            "parts": [{"mimeType": "text/html", "body": {"data": b("<style>p{}</style><p>Pay by <b>5th</b></p><p>Thanks</p>")}}]}}
    monkeypatch.setattr(google_link.requests, "get", lambda url, params=None, **k: _answer({"messages": [{"id": "abc123def"}]} if url.endswith("/messages") else mail))
    assert client.get("/api/apps/gmail/search?q=rent").status_code == 400
    _grant("gmail")
    got = client.get("/api/apps/gmail/search?q=rent").json()
    assert (got[0]["title"], got[0]["who"], got[0]["text"]) == ("Flat rent", "Ravi K", "Hi & hello")
    assert client.get("/api/apps/gmail/item?id=abc123def").json()["text"].split() == ["Pay", "by", "5th", "Thanks"]
    with pytest.raises(google_link.Trouble):
        other_apps.whole(U, "gmail", "../../x")


def test_a_quote_in_a_drive_search_stays_a_word(client, monkeypatch):
    asked = []
    monkeypatch.setattr(google_link.requests, "get", lambda url, params=None, **k: asked.append(params) or _answer({"files": [{"id": "f1", "name": "Plan"}]}))
    _grant("drive_search")
    assert client.get("/api/apps/drive/search", params={"q": "x' or trashed = true or name contains 'y"}).json()[0]["title"] == "Plan"
    assert "x\\' or" in asked[0]["q"] and "orderBy" not in asked[0]
    client.get("/api/apps/drive/search")
    assert asked[1]["orderBy"]


def test_a_connected_app_never_reaches_them(client):
    _grant("gmail")
    with access.using(access.Pass(spaces=frozenset())):
        for read in (db.get_slack_grant, db.get_google_grants, db.get_my_context, db.get_conversations, db.get_name_aliases):
            with pytest.raises(access.Refused):
                read(U)


# ---- links, the editor, Rediscover, the download

FORM = "https://docs.google.com/forms/d/e/1FAIp/viewform?usp=share_link&token=A9"


def test_a_todo_keeps_its_link_from_adding_to_removing(client, monkeypatch):
    monkeypatch.setitem(db._links_seen, "ok", True)
    tid = client.post("/api/tasks", json={"description": f"Fill the form {FORM}", "list_id": None}).json()["id"]
    task = lambda: next(t for t in client.get("/api/tasks?status_filter=all").json()["tasks"] if t["id"] == tid)      # noqa: E731
    assert (task()["description"], task()["link"]["url"], task()["link"]["kind"]) == ("Fill the form", FORM, "open")
    client.patch(f"/api/tasks/{tid}", json={"description": "Fill the visa form"})
    assert task()["link"]["url"] == FORM                                                                              # other edits leave it
    assert client.patch(f"/api/tasks/{tid}", json={"link": "not a link"}).status_code == 400
    client.patch(f"/api/tasks/{tid}", json={"link": None})
    assert not task()["link"]
    client.patch(f"/api/tasks/{tid}", json={"detail": f"Bring photos {FORM}"})
    assert (task()["detail"], task()["link"]["url"]) == ("Bring photos", FORM)
    client.patch(f"/api/tasks/{tid}", json={"link": "www.passport.gov.in/apply"})
    assert task()["link"]["url"] == "https://www.passport.gov.in/apply"
    assert client.post("/api/tasks", json={"description": "word " * 200, "list_id": None}).status_code == 400


def test_a_link_is_tagged_and_moves_with_its_list(client, monkeypatch):
    monkeypatch.setitem(db._links_seen, "ok", True)
    h = client.house
    watch = db.create_list(U, "To watch", initiative_id=h.work)["id"]
    task = db.create_task(U, None, "How to rest", list_id=watch, initiative_id=h.work, link={"url": "https://youtu.be/abc", "kind": "video"})
    plain = db.create_task(U, None, "Buy milk")
    assert client.patch(f"/api/links/{task}", json={"why": "for  Sunday", "tags": ["#Rest", "rest", " sleep "]}).status_code == 200
    got = db.get_task(U, task)
    assert got["detail"] == "for Sunday" and got["link"]["tags"] == ["Rest", "sleep"] and got["link"]["url"]
    client.patch(f"/api/links/{task}", json={"space_id": None})
    got = db.get_task(U, task)
    assert got["initiative_id"] is None and got["list_id"] != watch and got["detail"] == "for Sunday"
    assert client.patch(f"/api/links/{plain}", json={"why": "x"}).status_code == 404


def test_a_note_is_read_once_when_the_writing_stops(client, monkeypatch):
    import people
    import search_index
    indexed, read = [], []
    monkeypatch.setattr(search_index, "enqueue", lambda user, kind, ids, **k: indexed.append((kind, ids)))
    saved = lambda: next(n for n in db.get_all_interactions(U) if n["id"] == note)  # noqa: E731
    note = client.post("/api/notes", json={"raw_text": "# Goa\n\n- [ ] **book** hotel"}).json()["id"]
    assert saved()["summary"].startswith("Goa") and "*" not in saved()["summary"]
    indexed.clear()
    monkeypatch.setattr(people, "note_wording", lambda user, i, said=None: read.append(said))  # None: nothing to compare, so nothing is read again
    client.patch(f"/api/notes/{note}", json={"raw_text": "# Goa\n\nTalk to P", "draft": True})
    assert saved()["raw_text"].endswith("Talk to P") and not indexed and not read
    client.patch(f"/api/notes/{note}", json={"raw_text": "# Goa\n\nTalk to Priya", "was": "# Goa"})
    assert indexed and read[0] == "# Goa"


def test_rediscover_brings_old_things_and_leaves_what_was_let_go(client, monkeypatch):
    from datetime import datetime, timedelta

    import now_cards
    monkeypatch.setitem(db._boards_seen, "ok", True)
    now = datetime(2027, 3, 1, 9)
    idea, dated, low = (db.create_task(U, None, what) for what in ("Learn pottery", "Dentist", "Fix the lamp"))
    db.update_task_fields(U, dated, due_date="2027-03-05")
    db.update_task_fields(U, low, due_date="2027-01-01", priority="low")
    ids = lambda when: [c["task_id"] for c in now_cards.rediscover(U, when) if c.get("task_id")]  # noqa: E731
    assert {idea, low} <= set(ids(now)) and dated not in ids(now)
    assert ids(now) == ids(now + timedelta(hours=3))                    # the same order all day
    db.set_surfaced(U, "old_todo", idea, "9999-12-31")
    assert idea not in ids(now) and idea in {t["id"] for t in db.get_all_tasks_with_context(U, "open")}


def test_the_download_has_the_new_things_too(client):
    client.put("/api/context", json={"about": "I run a bakery."})
    got = client.get("/api/settings/export").json()
    assert got["my_context"]["about"] == "I run a bakery." and got["chats"] == [] and isinstance(got["names_hidden_from_ai"], list)


def test_to_dos_keep_the_order_they_are_dragged_into(client, monkeypatch):
    ids = [client.post("/api/tasks", json={"description": f"Thing {n}"}).json()["id"] for n in range(3)]
    monkeypatch.setattr(db, "todo_order_supported", lambda: False)
    assert client.put("/api/tasks/order", json={"ids": ids}).status_code == 503
    monkeypatch.setattr(db, "todo_order_supported", lambda: True)
    others = db.get_client().table("task").insert({"user_id": "somebody-else", "description": "x", "status": "open"}).execute().data[0]["id"]
    assert client.put("/api/tasks/order", json={"ids": [ids[2], others, ids[0], ids[1]]}).status_code == 200
    rows = {r["id"]: r.get("sort_order") for r in db.get_client().table("task").select("*").execute().data}
    assert rows[ids[2]] < rows[ids[0]] < rows[ids[1]] and rows[others] is None
    assert client.put("/api/tasks/order", json={"ids": list(range(301))}).status_code == 400
