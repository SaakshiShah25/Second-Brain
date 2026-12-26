"""Free seats and the waitlist: the first SEAT_CAP new people get in, everyone already in (and our test accounts) never
take a seat, the rest are put on the waitlist, and a seat is never lost or double-counted.
Run: python -m pytest tests/test_seats.py -q"""

import os
import sys
import types

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import api.auth as auth  # noqa: E402
import seats  # noqa: E402


class FakeSeats:
    """The seat tables, with claim_seat behaving like the SQL function (migration 53): one row per person, 'new' rows capped."""

    def __init__(self, existing=()):
        self.claims = {u: {"user_id": u, "email": e, "kind": "existing", "claimed_at": "2026-12-01T00:00:00+00:00"} for u, e in existing}
        self.waitlist = []
        self.admitted = set()
        self.broken = False

    def claim_seat(self, user_id, email, kind, cap):
        if self.broken:
            raise RuntimeError('relation "seat_claim" does not exist')
        used = sum(1 for c in self.claims.values() if c["kind"] == "new")
        if user_id in self.claims:
            return {"ok": True, "kind": self.claims[user_id]["kind"], "used": used, "new": False}
        if kind == "new" and used >= cap:
            return {"ok": False, "used": used}
        self.claims[user_id] = {"user_id": user_id, "email": email, "kind": kind, "claimed_at": "2026-12-17T09:00:00+00:00"}
        return {"ok": True, "kind": kind, "used": used + (kind == "new"), "new": True}

    def count_new_seats(self):
        if self.broken:
            raise RuntimeError("no table")
        return sum(1 for c in self.claims.values() if c["kind"] == "new")

    def get_seat_claim(self, user_id):
        if self.broken:
            raise RuntimeError("no table")
        return self.claims.get(user_id, {}).get("kind")

    def is_waitlist_admitted(self, email):
        return email.lower() in self.admitted

    def add_waitlist(self, email, source):
        if any(w[0] == email.lower() for w in self.waitlist):
            return False
        self.waitlist.append((email.lower(), source))
        return True


@pytest.fixture
def fake(monkeypatch):
    f = FakeSeats()
    monkeypatch.setenv("SEAT_CAP", "25")
    monkeypatch.delenv("ALLOWED_EMAILS", raising=False)
    monkeypatch.delenv("ADMIN_HIDE_EMAILS", raising=False)
    monkeypatch.setattr(seats, "db", f)
    monkeypatch.setattr(auth, "db", types.SimpleNamespace(get_seat_claim=f.get_seat_claim))
    monkeypatch.setattr(auth, "_admitted", set())
    monkeypatch.setattr(auth, "_turned_away", {})
    monkeypatch.setattr(seats, "_announce_seat", lambda *a, **k: None)
    seats.forget_status()
    return f


def _let_in(uid, email):
    auth._let_in(uid, email)


def test_the_first_25_new_people_get_a_seat_and_the_26th_goes_on_the_waitlist(fake):
    for i in range(25):
        _let_in(f"u{i}", f"person{i}@gmail.com")
    assert seats.status(fresh=True) == {"configured": True, "cap": 25, "used": 25, "left": 0, "open": False}
    with pytest.raises(HTTPException) as e:
        _let_in("late", "late@gmail.com")
    assert e.value.status_code == 403 and e.value.detail == "waitlist"
    assert ("late@gmail.com", "signed_in") in fake.waitlist          # not lost: their email is saved
    assert fake.claims.get("late") is None                           # and they did not take a seat


def test_people_who_already_had_an_account_never_take_a_seat(fake):
    fake.claims["old"] = {"user_id": "old", "email": "old@gmail.com", "kind": "existing", "claimed_at": "x"}
    _let_in("old", "old@gmail.com")
    assert seats.status(fresh=True)["used"] == 0


def test_a_seat_holder_is_never_locked_out_when_the_seats_run_out(fake):
    _let_in("first", "first@gmail.com")
    for i in range(24):
        _let_in(f"u{i}", f"p{i}@gmail.com")
    auth._admitted.clear()                                           # as after a server restart
    _let_in("first", "first@gmail.com")                              # still in
    assert fake.claims["first"]["kind"] == "new"


def test_the_invite_list_and_test_accounts_do_not_take_seats(fake, monkeypatch):
    monkeypatch.setenv("ALLOWED_EMAILS", "friend@gmail.com, @acme.com")
    _let_in("a", "friend@gmail.com")
    _let_in("b", "boss@acme.com")
    _let_in("c", "load3@myconfia.local")
    assert [fake.claims[u]["kind"] for u in "abc"] == ["invited", "invited", "test"]
    assert seats.status(fresh=True)["used"] == 0
    _let_in("d", "stranger@gmail.com")                                # not listed: takes a seat, no longer shut out
    assert fake.claims["d"]["kind"] == "new"


def test_when_the_seat_tables_are_missing_the_old_invite_rule_still_applies(fake, monkeypatch):
    fake.broken = True
    monkeypatch.setenv("ALLOWED_EMAILS", "friend@gmail.com")
    _let_in("a", "friend@gmail.com")
    with pytest.raises(HTTPException) as e:
        _let_in("b", "stranger@gmail.com")
    assert e.value.detail == "invite_only"
    monkeypatch.delenv("ALLOWED_EMAILS")
    _let_in("c", "anyone@gmail.com")                                  # no list: open, as before
    assert seats.status(fresh=True)["configured"] is False            # and the landing page shows no counter


def test_with_the_cap_off_nothing_changes(fake, monkeypatch):
    monkeypatch.setenv("SEAT_CAP", "0")
    seats.forget_status()
    _let_in("a", "anyone@gmail.com")
    assert fake.claims == {} and seats.status(fresh=True)["configured"] is False


def test_a_person_turned_away_is_remembered_briefly_not_asked_about_every_request(fake):
    for i in range(25):
        _let_in(f"u{i}", f"p{i}@gmail.com")
    calls = []
    real = fake.claim_seat
    fake.claim_seat = lambda *a: calls.append(a) or real(*a)
    for _ in range(3):
        with pytest.raises(HTTPException):
            _let_in("late", "late@gmail.com")
    assert len(calls) == 1


def test_allowed_now_does_not_take_a_seat(fake):
    assert auth.allowed_now("x", "x@gmail.com") is False
    assert fake.claims == {}
    fake.claims["x"] = {"user_id": "x", "email": "x@gmail.com", "kind": "new", "claimed_at": "x"}
    assert auth.allowed_now("x", "x@gmail.com") is True


def test_waitlist_endpoint_saves_once_rejects_bad_addresses_and_ignores_bots(fake):
    from fastapi.testclient import TestClient

    from api.main import app

    c = TestClient(app)
    assert c.post("/api/launch/waitlist", json={"email": "Hello@Example.com"}).json() == {"ok": True}
    assert c.post("/api/launch/waitlist", json={"email": "hello@example.com"}).json() == {"ok": True}   # again: still ok, not duplicated
    assert fake.waitlist == [("hello@example.com", "landing")]
    assert c.post("/api/launch/waitlist", json={"email": "not an email"}).status_code == 422
    assert c.post("/api/launch/waitlist", json={"email": "bot@x.com", "website": "http://spam"}).json() == {"ok": True}
    assert len(fake.waitlist) == 1
    assert c.get("/api/launch/seats").json()["cap"] == 25


def test_seats_status_is_just_numbers(fake):
    out = seats.status(fresh=True)
    assert set(out) == {"configured", "cap", "used", "left", "open"}


def test_someone_let_in_from_the_admin_page_gets_in_when_full_without_using_a_counted_seat(fake):
    for i in range(25):
        _let_in(f"u{i}", f"p{i}@gmail.com")
    fake.admitted.add("vip@gmail.com")
    _let_in("vip", "VIP@gmail.com")                                  # let in
    assert fake.claims["vip"]["kind"] == "invited" and seats.status(fresh=True)["used"] == 25
    with pytest.raises(HTTPException):
        _let_in("other", "other@gmail.com")                          # everyone else still waits
