"""Google Calendar, files picked from Drive, and mail forwarded to be filed. Nothing here goes over the network.
Run: python -m pytest tests/test_google_email.py"""

import base64
import hashlib
import hmac
import json
import time
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

import crypto_utils
import db
import documents
import entitlements
import google_link
import inbound_email
import mcp_tokens
import now_cards
import search_index
from test_people import U, world  # noqa: F401 - the fixture

KEY = base64.b64encode(b"k" * 24).decode()
ADDRESS = "asha@example.test"


@pytest.fixture
def on(world, monkeypatch):  # noqa: F811
    for seen in ("_boards_seen", "_documents_seen", "_links_seen", "_meetings_seen", "_google_seen"):
        monkeypatch.setitem(getattr(db, seen), "ok", True)
    for k, v in {"GOOGLE_CLIENT_ID": "id", "GOOGLE_CLIENT_SECRET": "secret", "FRONTEND_URL": "https://app.example.test", "MCP_TOKEN_SECRET": "x" * 40,
                 "INBOUND_EMAIL_DOMAIN": "in.example.test", "INBOUND_WEBHOOK_SECRET": f"whsec_{KEY}", "RESEND_API_KEY": "re_test"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(db, "get_user_email", lambda uid: ADDRESS)
    monkeypatch.setattr(search_index, "enqueue", lambda *a, **k: None)
    google_link._events.clear()
    stored = {}
    monkeypatch.setattr(documents, "_ensure_bucket", lambda: None)
    monkeypatch.setattr(documents, "_put", lambda user, path, data: stored.__setitem__(path, data))
    return SimpleNamespace(store=world, stored=stored)


def _answer(body=None, status=200, content=b""):
    return SimpleNamespace(status_code=status, ok=status < 400, json=lambda: body, content=content)


def _google(monkeypatch, token=None, get=None):
    asked = []

    def post(url, data=None, timeout=None, **_):
        asked.append((url, data))
        return _answer(token or {"access_token": "at", "refresh_token": "rt", "expires_in": 3600, "scope": f"openid {data.get('_scope', '')} "
                                 "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/drive.file"})
    monkeypatch.setattr(google_link.requests, "post", post)
    monkeypatch.setattr(google_link.requests, "get", get or (lambda url, **k: _answer({"items": []})))
    return asked


def _connect(feature, picked=""):
    state = parse_qs(urlparse(google_link.start(U, feature)).query)["state"][0]
    return google_link.finish(U, "code", state, picked)


# ---------------------------------------------------------------- connecting

def test_each_permission_is_asked_for_alone_and_as_little_as_possible(on):
    calendar, drive = (parse_qs(urlparse(google_link.start(U, f)).query) for f in ("calendar", "drive"))
    assert calendar["scope"] == ["openid email https://www.googleapis.com/auth/calendar.events.readonly"]
    assert drive["scope"] == ["https://www.googleapis.com/auth/drive.file"] and drive["trigger_onepick"] == ["true"] and "allow_folder_selection" not in drive
    assert calendar["redirect_uri"] == ["https://app.example.test/google-connected"]


def test_a_sign_in_belongs_to_the_person_who_started_it_and_works_once(on, monkeypatch):
    _google(monkeypatch)
    state = parse_qs(urlparse(google_link.start("someone-else", "calendar")).query)["state"][0]
    with pytest.raises(google_link.Trouble):
        google_link.finish(U, "code", state)
    state = parse_qs(urlparse(google_link.start(U, "calendar")).query)["state"][0]
    google_link.finish(U, "code", state)
    with pytest.raises(google_link.Trouble):
        google_link.finish(U, "code", state)
    assert google_link.status(U)["calendar"] and not google_link.status(U)["drive"]


def test_a_permission_that_was_unticked_connects_nothing(on, monkeypatch):
    _google(monkeypatch, token={"access_token": "at", "refresh_token": "rt", "expires_in": 3600, "scope": "openid email"})
    with pytest.raises(google_link.Trouble):
        _connect("calendar")
    assert not on.store.tables.get("google_grant")


def test_keys_are_stored_encrypted_and_never_shown(on, monkeypatch):
    _google(monkeypatch)
    _connect("calendar")
    row = on.store.tables["google_grant"][0]
    assert "rt" != row["refresh_token"] and crypto_utils.decrypt(row["refresh_token"], db.find_key) == "rt"
    assert "at" not in google_link.status(U).values()


def test_an_old_key_is_renewed_and_one_taken_away_at_google_is_forgotten(on, monkeypatch):
    asked = _google(monkeypatch)
    _connect("calendar")
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    on.store.tables["google_grant"][0]["expires_at"] = past
    assert google_link._access(U, "calendar") == "at" and asked[-1][1]["grant_type"] == "refresh_token"
    on.store.tables["google_grant"][0]["expires_at"] = past
    monkeypatch.setattr(google_link.requests, "post", lambda *a, **k: _answer({"error": "invalid_grant"}, 400))
    with pytest.raises(google_link.NotConnected):
        google_link._access(U, "calendar")
    assert not google_link.status(U)["calendar"]


def test_disconnecting_tells_google_and_forgets_even_if_google_is_down(on, monkeypatch):
    asked = _google(monkeypatch)
    _connect("calendar")
    google_link.disconnect(U, "calendar")
    assert asked[-1] == (google_link.REVOKE_URL, {"token": "rt"}) and not google_link.status(U)["calendar"]
    _connect("calendar")

    def down(*a, **k):
        raise google_link.requests.ConnectionError
    monkeypatch.setattr(google_link.requests, "post", down)
    google_link.disconnect(U, "calendar")
    assert not google_link.status(U)["calendar"]


# ---------------------------------------------------------------- calendar

def _item(**k):
    return {"id": "e1", "summary": "Contract review", "start": {"dateTime": "2026-07-10T15:00:00+05:30"}, "end": {"dateTime": "2026-07-10T15:30:00+05:30"}, **k}


def test_what_an_event_says():
    e = google_link._event(_item(attendees=[{"email": ADDRESS, "self": True, "responseStatus": "accepted"}, {"email": "neha.rao22@example.test"},
                                            {"displayName": "Priya Nair", "email": "p@example.test"}, {"email": "room@example.test", "resource": True}]))
    assert e["with"] == ["Neha Rao", "Priya Nair"] and e["start"] == datetime(2026, 7, 10, 15, 0) and "@" not in json.dumps(e, default=str)
    assert google_link._event(_item(status="cancelled")) is None
    assert google_link._event({"id": "d", "start": {"date": "2026-07-10"}, "end": {"date": "2026-07-11"}}) is None
    assert google_link._event(_item(attendees=[{"self": True, "responseStatus": "declined"}])) is None


def test_the_next_event_is_on_home_with_who_it_is_with(on, monkeypatch):
    priya = db.create_person(U, "Priya Nair", "")["id"]
    _google(monkeypatch, get=lambda url, **k: _answer({"items": [_item(attendees=[{"displayName": "Priya Nair", "email": "p@example.test"}, {"displayName": "Sam Lee"}])]}))
    _connect("calendar")
    card = next(c for c in now_cards.cards(U, datetime(2026, 7, 10, 14, 0)) if c["kind"] == "event")
    assert card["title"] == "Contract review" and card["why"].startswith("At 3:00 pm with Priya, Sam")
    assert card["event"]["people"] == [{"id": priya, "name": "Priya Nair"}, {"id": None, "name": "Sam Lee"}]
    assert not [c for c in now_cards.cards(U, datetime(2026, 7, 10, 16, 0)) if c["kind"] == "event"]          # over
    assert not on.store.tables.get("event")                                                                     # nowhere stored


def test_home_works_when_google_does_not(on, monkeypatch):
    _google(monkeypatch)
    _connect("calendar")
    monkeypatch.setattr(google_link.requests, "get", lambda *a, **k: _answer({}, 500))
    google_link._events.clear()
    assert google_link.coming_up(U) == [] and isinstance(now_cards.cards(U), list)


# ---------------------------------------------------------------- Drive

FILE = "1AbCdEfGhIjKlMn"


def _drive(monkeypatch, name="passport scan.pdf", mime="application/pdf"):
    calls = []

    def get(url, params=None, **k):
        calls.append((url, params))
        return _answer(content=b"%PDF real") if (params or {}).get("alt") or url.endswith("/export") else _answer({"id": FILE, "name": name, "mimeType": mime, "size": "1234"})
    _google(monkeypatch, get=get)
    return calls


def test_a_picked_file_stays_in_drive_and_opens_from_there(on, monkeypatch):
    calls = _drive(monkeypatch)
    assert _connect("drive", FILE) == {"feature": "drive", "added": 1}
    doc = db.get_documents(U)[0]
    assert documents.public(doc)["in_drive"] and not on.stored and "extracted_text" not in documents.public(doc)
    assert [p for _u, p in calls if (p or {}).get("alt")] == []                 # it was never read, only named
    assert documents.bytes_of(doc) == b"%PDF real"
    assert entitlements.storage_used(U) == 0
    assert _connect("drive", f"{FILE},{FILE}")["added"] == 0                     # picked again: not twice
    removed = []
    monkeypatch.setattr(documents, "_storage", lambda: removed.append("touched"))
    documents.remove(U, doc)
    assert not removed and not db.get_documents(U)


def test_a_google_doc_comes_as_a_pdf_and_a_folder_is_not_taken(on, monkeypatch):
    calls = _drive(monkeypatch, "Trip plan", "application/vnd.google-apps.document")
    _connect("drive", FILE)
    assert documents.bytes_of(db.get_documents(U)[0]) == b"%PDF real" and calls[-1][0].endswith("/export")
    _drive(monkeypatch, "Everything", "application/vnd.google-apps.folder")
    assert _connect("drive", "2AbCdEfGhIjKlMn")["added"] == 0


def test_a_strange_id_never_reaches_google(on, monkeypatch):
    calls = _drive(monkeypatch)
    assert _connect("drive", "../../calendar/v3,a b,x")["added"] == 0 and not calls


# ---------------------------------------------------------------- forwarded email

def _signed(body: bytes, stamp=None, key=b"k" * 24):
    stamp = str(int(stamp or time.time()))
    mac = base64.b64encode(hmac.new(key, f"msg_1.{stamp}.".encode() + body, hashlib.sha256).digest()).decode()
    return {"svix-id": "msg_1", "svix-timestamp": stamp, "svix-signature": f"v1,AAAA v1,{mac}"}


def test_only_a_signed_and_fresh_message_counts(on):
    body = b'{"type":"email.received"}'
    assert inbound_email.genuine(_signed(body), body)
    assert not inbound_email.genuine(_signed(body), body + b" ")
    assert not inbound_email.genuine(_signed(body, key=b"z" * 24), body)
    assert not inbound_email.genuine(_signed(body, stamp=time.time() - 3600), body)
    assert not inbound_email.genuine({}, body)


def test_without_a_secret_nothing_is_believed(on, monkeypatch):
    monkeypatch.setenv("INBOUND_WEBHOOK_SECRET", "")
    assert not inbound_email.genuine(_signed(b"{}", key=b""), b"{}") and not inbound_email.configured()


def _mail(subject="Fwd: Electricity bill July", text="Rs 2,140 due on the 14th", files=(), html=None):
    m = EmailMessage()
    m["Subject"], m["From"] = subject, ADDRESS
    m.set_content(text)
    if html:
        m = EmailMessage()
        m["Subject"] = subject
        m.set_content(html, subtype="html")
    for name, kind, data in files:
        m.add_attachment(data, maintype=kind.split("/")[0], subtype=kind.split("/")[1], filename=name)
    return m.as_bytes()


def _arrives(monkeypatch, raw, sender=ADDRESS, checks=None, to=None, email_id="email-0001"):
    monkeypatch.setattr(inbound_email, "_fetch", lambda i: ({"from": sender, "authentication": {"dkim": "pass", "dmarc": "pass"} if checks is None else checks}, raw))
    return inbound_email.receive({"type": "email.received", "data": {"email_id": email_id, "to": [to or inbound_email.address(U)]}})


def test_an_attached_bill_becomes_a_document_named_from_the_subject(on, monkeypatch):
    monkeypatch.setattr(documents, "_by_ai", lambda *a: pytest.fail("an email is not read by an AI when it arrives"))
    assert _arrives(monkeypatch, _mail(files=[("INV_99.pdf", "application/pdf", b"%PDF bill")])) == "documents"
    assert [d["file_name"] for d in db.get_documents(U)] == ["INV_99.pdf"] and not db.get_all_interactions(U)
    assert _arrives(monkeypatch, _mail()) == "seen before"


def test_an_email_without_files_becomes_a_note(on, monkeypatch):
    page = "<html><style>x{}</style><p>Your flight is at <b>6:40</b></p><script>bad()</script><p>Seat 12A</p></html>"
    assert _arrives(monkeypatch, _mail("Fwd: Re: PNR X1", html=page)) == "note"
    said = db.get_all_interactions(U)[0]["raw_text"]
    assert said.startswith("PNR X1") and "Your flight is at 6:40" in said and "bad()" not in said and "<" not in said


@pytest.mark.parametrize("sender, checks", [("stranger@example.test", None), (ADDRESS, {"dkim": "fail", "dmarc": "fail"}), (ADDRESS, {"spf": "pass", "dkim": "gray", "dmarc": "gray"}), (ADDRESS, {})])
def test_mail_that_is_not_provably_theirs_is_dropped(on, monkeypatch, sender, checks):
    assert _arrives(monkeypatch, _mail(), sender=sender, checks=checks) == "not theirs"
    assert not db.get_all_interactions(U) and not db.get_documents(U)


def test_a_new_address_ends_the_old_one(on, monkeypatch):
    old = inbound_email.address(U)
    assert inbound_email.address(U) == old and inbound_email.address(U, new=True) != old
    assert _arrives(monkeypatch, _mail(), to=old) == "nobody"


def test_if_it_fails_it_is_taken_the_next_time(on, monkeypatch):
    def down(i):
        raise inbound_email.TryAgain
    monkeypatch.setattr(inbound_email, "_fetch", down)
    with pytest.raises(inbound_email.TryAgain):
        inbound_email.receive({"type": "email.received", "data": {"email_id": "email-0002", "to": [inbound_email.address(U)]}})
    assert _arrives(monkeypatch, _mail(), email_id="email-0002") == "note"


def test_the_webhook_refuses_what_is_not_signed(on):
    from api.main import app

    client = TestClient(app)
    body = json.dumps({"type": "email.delivered"}).encode()
    assert client.post("/api/inbound/webhook", content=body).status_code == 401
    assert client.post("/api/inbound/webhook", content=body, headers=_signed(body)).json() == {"done": "ignored"}
    assert client.get("/api/google").status_code in (401, 403)          # everything else needs a sign-in


# ---- the calendar page

EVENTS = {"items": [
    {"id": "a", "summary": "Review", "start": {"dateTime": "2027-01-04T11:00:00+05:30"}, "end": {"dateTime": "2027-01-04T11:45:00+05:30"}, "attendees": [{"displayName": "Priya"}, {"self": True}]},
    {"id": "b", "summary": "Goa", "start": {"date": "2027-01-09"}, "end": {"date": "2027-01-12"}},
    {"id": "c", "summary": "Off", "status": "cancelled", "start": {"date": "2027-01-09"}, "end": {"date": "2027-01-10"}},
    {"id": "d", "summary": "Said no", "start": {"date": "2027-01-09"}, "end": {"date": "2027-01-10"}, "attendees": [{"self": True, "responseStatus": "declined"}]},
    {"id": "e", "summary": "Outside", "start": {"date": "2027-02-01"}, "end": {"date": "2027-02-02"}}]}


def test_the_calendar_page_gets_whole_days_and_times_by_the_persons_clock(on, monkeypatch):
    from datetime import date
    asked = []
    _google(monkeypatch, get=lambda url, **k: asked.append(k["params"]) or _answer(EVENTS))
    _connect("calendar")
    got = google_link.between(U, date(2027, 1, 1), date(2027, 1, 31), "Asia/Kolkata")
    assert [(e["title"], e["start"], e["end"], e["all_day"]) for e in got] == [("Review", "2027-01-04T11:00", "2027-01-04T11:45", False), ("Goa", "2027-01-09", "2027-01-11", True)]
    assert got[0]["with"] == ["Priya"] and asked[0]["timeZone"] == "Asia/Kolkata"
    google_link.between(U, date(2027, 1, 1), date(2027, 1, 31), "Asia/Kolkata")
    assert len(asked) == 1                                      # asked once, then remembered for a few minutes
    google_link.disconnect(U, "calendar")
    with pytest.raises(google_link.NotConnected):
        google_link.between(U, date(2027, 1, 1), date(2027, 1, 31), "Asia/Kolkata")


def test_the_calendar_route_says_what_is_wrong_and_never_fails(on, monkeypatch):
    from fastapi.testclient import TestClient

    from api.auth import get_current_user_id
    from api.main import app
    app.dependency_overrides[get_current_user_id] = lambda: U
    try:
        c = TestClient(app)
        ask = lambda q="from=2027-01-01&to=2027-01-31&zone=Asia/Kolkata": c.get(f"/api/google/calendar?{q}")  # noqa: E731
        _google(monkeypatch)
        assert ask().json() == {"ready": True, "connected": False, "events": [], "trouble": None}
        _connect("calendar")
        assert ask().json()["connected"] is True
        google_link.forget_events(U)
        monkeypatch.setattr(google_link.requests, "get", lambda url, **k: _answer({}, 500))
        assert ask().json()["connected"] and ask().json()["trouble"]
        assert ask("from=2027-01-01&to=2028-01-01").status_code == 400 and ask("from=x&to=y").status_code == 422
        monkeypatch.delenv("GOOGLE_CLIENT_ID")
        assert ask().json()["ready"] is False
    finally:
        app.dependency_overrides.clear()
