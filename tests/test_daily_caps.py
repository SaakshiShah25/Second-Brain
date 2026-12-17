"""Free accounts have a daily allowance for the actions that call an AI model; adding a to-do by hand is never limited."""
import pytest

import db
import entitlements


@pytest.fixture
def counters(monkeypatch):
    store = {}
    monkeypatch.setattr(db, "get_subscription", lambda uid: {})
    monkeypatch.setattr(db, "get_usage_count", lambda uid, res, period: store.get((uid, res, period), 0))

    def bump(uid, res, period):
        store[(uid, res, period)] = store.get((uid, res, period), 0) + 1
        return store[(uid, res, period)]

    monkeypatch.setattr(db, "increment_usage", bump)
    for var in ("DAILY_CAP_NOTES", "DAILY_CAP_QUESTIONS", "DAILY_CAP_VOICE"):
        monkeypatch.delenv(var, raising=False)
    return store


def test_the_eleventh_note_of_the_day_is_turned_away_and_the_tenth_is_not(counters):
    for _ in range(10):
        entitlements.check_and_increment("u1", "interactions_logged")
    with pytest.raises(entitlements.LimitExceeded) as e:
        entitlements.check_and_increment("u1", "interactions_logged")
    assert e.value.window == "day" and e.value.limit == 10


def test_each_person_has_their_own_allowance(counters):
    for _ in range(10):
        entitlements.check_and_increment("u1", "interactions_logged")
    entitlements.check_and_increment("u2", "interactions_logged")   # not affected by u1


def test_questions_and_notes_are_counted_separately(counters):
    for _ in range(3):
        entitlements.check_and_increment("u1", "ai_questions_asked")
    with pytest.raises(entitlements.LimitExceeded):
        entitlements.check_and_increment("u1", "ai_questions_asked")
    entitlements.check_and_increment("u1", "interactions_logged")


def test_a_resource_with_no_cap_is_never_limited(counters):
    for _ in range(50):
        entitlements.check_and_increment("u1", "something_else")


def test_the_cap_can_be_raised_or_removed_from_the_environment(counters, monkeypatch):
    monkeypatch.setenv("DAILY_CAP_NOTES", "7")
    for _ in range(7):
        entitlements.check_and_increment("u1", "interactions_logged")
    with pytest.raises(entitlements.LimitExceeded):
        entitlements.check_and_increment("u1", "interactions_logged")
    monkeypatch.setenv("DAILY_CAP_NOTES", "off")
    for _ in range(20):
        entitlements.check_and_increment("u2", "interactions_logged")


def test_premium_accounts_are_never_limited(counters, monkeypatch):
    monkeypatch.setattr(db, "get_subscription", lambda uid: {"tier": "premium", "current_period_end": None})
    for _ in range(30):
        entitlements.check_and_increment("u1", "interactions_logged")


def test_a_database_hiccup_lets_the_action_through(monkeypatch):
    monkeypatch.setattr(db, "get_subscription", lambda uid: {})
    monkeypatch.setattr(db, "get_usage_count", lambda *a: (_ for _ in ()).throw(RuntimeError("down")))
    entitlements.check_and_increment("u1", "interactions_logged")
