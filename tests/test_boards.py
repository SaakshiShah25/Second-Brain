"""Spaces as boards of cards (boards.py), the cards on Home (now_cards.py), and a question asked inside a space."""
import json
from datetime import date, datetime, timedelta

import pytest
from fastapi import HTTPException

import agent
import boards
import db
import now_cards
import people
import quick_answers
from api.routers import boards as router
from api.routers import chat
from api.schemas import ChatRequest
from test_people import U, _Reply, capture, fact, person, world  # noqa: F401 - `world` is a fixture

TODAY = date.today()


def space(name):
    db.get_initiatives(U)            # the starting set, made on the first read
    return (db.get_initiative_by_name(U, name) or db.create_initiative(U, name))["id"]


def day(n):
    return (TODAY + timedelta(days=n)).isoformat()


@pytest.fixture
def ready(world, monkeypatch):                                                       # noqa: F811
    monkeypatch.setitem(db._boards_seen, "ok", True)
    return world


@pytest.mark.parametrize("text, kind, title, settings", [
    ("a tracker for Dad's BP readings", "tracker", "Dad's BP", {"fields": ["Upper", "Lower"], "unit": "mmHg"}),
    ("track my weight", "tracker", "Weight", {"fields": ["Weight"], "unit": "kg"}),
    ("count 8 glasses of water a day", "counter", "Water", {"goal": 8, "unit": "glasses"}),
    ("meditate every day", "habit", "Meditate", {"days": "daily"})])
def test_common_cards_are_understood_without_ai(text, kind, title, settings):
    card = boards.describe(text, on_ai=lambda: pytest.fail("no AI is needed for this"))
    assert (card["kind"], card["title"], card["settings"]) == (kind, title, settings)


def test_countdown_has_its_date():
    card = boards.from_rules("countdown to the Goa trip on 14 February", date(2026, 12, 27))
    assert card["kind"] == "countdown" and card["settings"] == {"date": "2027-02-14"} and "Goa trip" in card["title"]


def test_what_the_ai_returns_can_only_be_a_known_card(monkeypatch):
    said = {}
    monkeypatch.setattr(boards.llm_chain, "complete", lambda *a, **k: _Reply(json.dumps(said)))
    said.update(kind="html", title="<script>", settings={})
    assert boards.describe("something odd") is None
    said.update(kind="tracker", title="Mood " * 30, settings={"fields": ["a", "b", "c", "d", {}], "unit": "x" * 99, "code": "rm -rf"})
    card = boards.describe("something odd")
    assert set(card) == {"kind", "title", "settings", "size"} and set(card["settings"]) == {"fields", "unit"}
    assert len(card["title"]) <= 40 and len(card["settings"]["fields"]) == 3 and len(card["settings"]["unit"]) == 16


BP = {"id": 1, **boards.from_rules("a tracker for Dad's BP readings")}
WATER = {"id": 2, **boards.clean(boards._WATER)}
YOGA = {"id": 3, **boards.clean({"kind": "habit", "title": "Yoga"})}


@pytest.mark.parametrize("text, card, values", [
    ("Dad's BP 130/85", 1, [130, 85]), ("log dads bp 130 over 85", 1, [130, 85]), ("Dad's BP is 130/85 today", 1, [130, 85]),
    ("drank 2 glasses of water", 2, [2]), ("log water", 2, [1]), ("did yoga", 3, [1])])
def test_a_reading_said_aloud_finds_its_card(text, card, values):
    hit = boards.read_log(text, [BP, WATER, YOGA])
    assert hit and hit[0]["id"] == card and hit[1] == values


@pytest.mark.parametrize("text", ["Dad's BP is high", "Dad's BP 130", "Mom's BP 130/85", "What was Dad's BP 130/85?", "Buy 2 glasses", "yoga",
                                  "yoga class with Priya at 7", "water the plants", "Dad's BP 130/85, call Dr Rao tomorrow", "did yoga with Rohan"])
def test_anything_else_stays_an_ordinary_message(text):
    assert boards.read_log(text, [BP, WATER, YOGA]) is None


def test_a_board_is_there_before_anyone_makes_one_and_is_kept_once_changed(ready):
    health = space("Health")
    first = router.get_board(health, None, U)
    assert not first["stored"] and [c["kind"] for c in first["cards"]] == ["todos", "counter", "tracker", "habit", "notes"]
    assert db.get_widgets(U, health) == []
    made = router.add_card(health, router.CardIn(**{k: BP[k] for k in ("kind", "title", "settings")}), U)
    after = router.get_board(health, None, U)
    assert after["stored"] and len(after["cards"]) == 6 and after["cards"][-1]["id"] == made["id"]
    assert boards.board("someone-else", health)["stored"] is False


def test_done_when_describe_say_a_reading_and_see_it(ready):
    """The roadmap's own check for this phase."""
    family = space("Family")
    card = router.add_card(family, router.CardIn(**boards.describe("a tracker for Dad's BP readings")), U)
    reply = chat._log_reply(U, ChatRequest(text="Dad's BP 130/85"))
    assert reply["answer"] == "Logged **Dad's BP**: 130/85 mmHg." and reply["space_id"] == family
    shown = next(c for c in router.get_board(family, None, U)["cards"] if c["id"] == card["id"])
    assert shown["log"]["last"][-1]["value"] == [130, 85]
    router.remove_log(reply["logged"]["log_id"], U)
    assert next(c for c in router.get_board(family, None, U)["cards"] if c["id"] == card["id"])["log"]["last"] == []


def test_words_on_a_card_are_encrypted(ready):
    router.add_card(0, router.CardIn(kind="tracker", title="Dad's BP", settings={"fields": ["Upper", "Lower"]}), U)
    row = next(r for r in ready.tables["widget"] if r["kind"] == "tracker")
    assert "Dad's" not in str(row["title"]) and "Upper" not in str(row["settings"])


def test_nobody_reaches_someone_elses_cards(ready):
    card = router.add_card(0, router.CardIn(kind="habit", title="Yoga"), U)
    for attempt in (lambda: router.edit_card(card["id"], router.CardEdit(title="x"), "other"), lambda: router.remove_card(card["id"], "other"),
                    lambda: router.log_on_card(card["id"], router.LogIn(), "other")):
        with pytest.raises(HTTPException) as e:
            attempt()
        assert e.value.status_code == 404
    log = router.log_on_card(card["id"], router.LogIn(), U)
    router.remove_log(log["id"], "other")
    assert len(ready.tables["item_log"]) == 1


def test_a_run_of_days_and_a_missed_one():
    logs = [{"id": n, "logged_on": day(-n), "value": [1]} for n in (1, 2, 3, 5)]
    out = boards._logs_summary(YOGA, logs, TODAY)
    assert out["streak"] == 3 and not out["done_today"] and [d["done"] for d in out["week"]] == [False, True, False, True, True, True, False]


# ---------------------------------------------------------------- Home

def at(h, m=0):
    return datetime(TODAY.year, TODAY.month, TODAY.day, h, m)


def test_home_shows_what_is_due_with_its_reason(ready):
    db.create_task(U, None, "Call the bank", due_date=day(0), due_time="11:00")
    db.create_task(U, None, "Evening walk", due_date=day(0), due_time="19:00")
    db.create_task(U, None, "Send the deck", due_date=day(-3))
    p = people.add_person(U, "Mom", "Mother")
    d = TODAY + timedelta(days=4)
    db.add_fact(U, p["id"], "birthday", f"{d.day} {d.strftime('%B')}")
    cards = now_cards.cards(U, at(10))
    assert [(c["title"], c["why"]) for c in cards] == [("Call the bank", "Due at 11:00 am"), ("Send the deck", "3 days overdue"), ("Mom's birthday", "In 4 days")]
    assert "Evening walk" in [c["title"] for c in now_cards.cards(U, at(18))]


def test_never_more_than_five(ready):
    for n in range(12):
        db.create_task(U, None, f"Thing {n}", due_date=day(-n))
    assert len(now_cards.cards(U, at(10))) <= 5


def _note(world, text, days_ago):                                                    # noqa: F811
    capture(world, text, [], summary=f"- {text}")
    world.tables["interaction"][-1]["date"] = day(-days_ago)
    return world.tables["interaction"][-1]["id"]


def test_a_forgotten_idea_returns_when_something_related_comes_up_and_can_be_stopped(ready):
    old = _note(ready, "Rohan says the beach shacks in Goa are best in the north", 90)
    _note(ready, "Fixed the kitchen tap", 80)
    assert not any(c.get("forgotten") and c["kind"] == "note" for c in now_cards.cards(U, at(10)))
    _note(ready, "Booked flights to Goa for February", 0)
    card = next(c for c in now_cards.cards(U, at(10)) if c["kind"] == "note")
    assert card["id"] == old and "Goa" in card["why"]
    router.put_away(router.PutAway(kind="note", id=old, action="stop"), U)
    assert not any(c["kind"] == "note" for c in now_cards.cards(U, at(10)))


def test_later_brings_it_back(ready):
    db.create_task(U, None, "Send the deck", due_date=day(-1))
    task = db.get_all_tasks_with_context(U)[0]["id"]
    now_cards.put_away(U, "todo", task, "later")
    assert now_cards.cards(U, at(10)) == []
    assert [c["id"] for c in now_cards.cards(U, at(10) + timedelta(days=1)) if c["kind"] == "todo"] == [task]


# ---------------------------------------------------------------- a space's own chat

def test_a_question_in_a_space_looks_there_first_and_says_when_it_looked_wider(ready, monkeypatch):
    work, family = space("Work"), space("Family")
    seen = []

    def search(_u, _q, initiative_id=None, **_k):
        seen.append(initiative_id)
        return [] if initiative_id == family else [{"kind": "note", "entity_id": 7, "title": "Note", "text": "Note\nThe quote is 18 lakh", "score": 1}]

    monkeypatch.setattr(agent.search_index, "search", search)
    monkeypatch.setattr(agent.llm_chain, "complete", lambda *a, **k: _Reply(json.dumps({"answered": True, "answer": "18 lakh.", "sources": ["note:7"]})))
    agent._answers.clear()
    assert agent.run(U, "How much was the quote?", [], space_id=work)["answer"] == "18 lakh." and seen == [work]
    out = agent.run(U, "How much was the quote?", [], space_id=family)
    assert out["answer"].startswith("_Not in Family, but elsewhere") and seen[1:] == [family, None]


def test_overdue_in_a_space_is_that_space(ready):
    work, family = space("Work"), space("Family")
    db.create_task(U, None, "Send the deck", due_date=day(-1), initiative_id=work)
    assert "Send the deck" in quick_answers.answer(U, "what's overdue?", space_id=work)["answer"]
    assert quick_answers.answer(U, "what's overdue?", space_id=family)["answer"] == "Nothing is overdue."


def test_everything_remembered_is_listed_by_person(world):
    import people

    asha = db.create_person(U, "Asha", "Friend")["id"]
    db.create_person(U, "Nobody known", "")
    db.add_fact(U, asha, "likes", "Mangoes")
    rows = people.memory(U)
    assert [(r["name"], [f["text"] for f in r["facts"]]) for r in rows] == [("Asha", ["Likes: Mangoes"])]
