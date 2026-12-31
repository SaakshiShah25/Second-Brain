"""Questions answered with no AI, the family words behind them, and the one-call way for the rest."""
import json
from datetime import date, timedelta

import pytest

import agent
import db
import kinship
import people
import quick_answers
import search_index
import wording
from test_people import U, _Reply, capture, fact, person, world  # noqa: F401 - `world` is a fixture


def family(*rows, facts=()):
    known = [{"id": i, "name": n, "relation": r, "aliases": a} for i, (n, r, a) in enumerate(rows, 1)]
    return kinship.Family(known, [{"person_id": pid, "subject": "self", "subject_name": None, "value": v} for pid, v in facts])


FOLK = [("Sunita Shah", "Mother", ["Mom"]), ("Rekha", "Mom's sister", []), ("Anya", "Rekha's daughter", []), ("Vikram", "Brother", []),
        ("Ajay", "Dad", []), ("Bina", "Ajay's sister", []), ("Ravi", "Friend", [])]


@pytest.mark.parametrize("asked, name", [
    ("my maasi's birthday", "Rekha"), ("mummy ki behen", "Rekha"), ("mom's sister", "Rekha"), ("my aunt on mom's side... my mausi", "Rekha"),
    ("mom's sister's daughter", "Anya"), ("maasi ki beti", "Anya"), ("cousin", "Anya"), ("my bua", "Bina"), ("बुआ", "Bina"), ("papa ki behen", "Bina"),
    ("my brother's mother", "Sunita Shah"), ("my dad's wife", "Sunita Shah"), ("Anya's mother", "Rekha"), ("mothers sister", "Rekha")])
def test_family_words_are_paths(asked, name):
    assert name in [h["name"] for h in family(*FOLK).find(asked)]


def test_someone_without_a_page_is_found_on_a_relatives():
    f = family(*FOLK, facts=[(4, "His wife is Kavita")])
    for asked in ("my bhabhi", "Vikram's wife", "my brother's wife", "भाभी"):
        (hit,) = f.find(asked)
        assert hit["name"] == "Kavita" and hit["via"]["name"] == "Vikram"
    assert f.find("Ravi's wife") == [] and f.find("my nani") == []


def test_a_polite_word_after_a_name_is_not_a_relation():
    assert family(*FOLK).find("call Ravi bhai") == []


def test_two_notes_make_the_answer(world):                                          # noqa: F811
    capture(world, "Rekha is my mom's sister", [person("Rekha", "about", relation="Mom's sister")], summary="- Rekha is mom's sister")
    capture(world, "Rekha's birthday is 4 March", [{**person("Rekha", "about"), "birthday": {"day": 4, "month": 3}}], summary="- Rekha's birthday")
    out = quick_answers.answer(U, "When is my maasi's birthday?")
    assert "Rekha" in out["answer"] and "4 March" in out["answer"]
    assert out["why"]["steps"] == ["maasi", "Rekha"] and out["why"]["note_id"]


@pytest.mark.parametrize("text", [
    "Mom's birthday party is at 7", "When is Mom's birthday party?", "Mom's birthday is 21 June", "Rohan works at Acme", "buy milk today",
    "What gift should I get for Mom's birthday?", "Where did Rohan work before?", "What do I have to do for Rohan this week?",
    "when is her birthday?", "I need to do the taxes today", "add milk to groceries", "Rohan loves golf", "call Mom today"])
def test_it_stays_quiet_when_it_is_not_sure(world, text):                           # noqa: F811
    capture(world, "Met Rohan", [person("Rohan", facts=[fact("Acme", "company")])], summary="- Met Rohan")
    p = people.add_person(U, "Sunita", "Mother")
    db.add_fact(U, p["id"], "birthday", "21 June")
    db.create_list(U, "Groceries")
    assert quick_answers.answer(U, text) is None


def test_a_slip_in_a_name_is_understood_but_a_different_name_is_not(world):         # noqa: F811
    p = people.add_person(U, "Vikram", "Brother")
    db.add_fact(U, p["id"], "role", "Pilot")
    assert "pilot" in quick_answers.answer(U, "vikrm job")["answer"]
    assert quick_answers.answer(U, "Rohit job") is None


def test_todos_and_lists(world):                                                    # noqa: F811
    movies = db.create_list(U, "Movies")["id"]
    db.create_task(U, None, "Dune", list_id=movies)
    db.create_task(U, None, "Send the deck", due_date=(date.today() - timedelta(days=1)).isoformat())
    db.create_task(U, None, "Pay rent", due_date=date.today().isoformat())
    assert "Send the deck" in quick_answers.answer(U, "what's overdue?")["answer"]
    today = quick_answers.answer(U, "aaj kya karna hai?")["answer"]
    assert "Pay rent" in today and "Send the deck" in today and "Dune" not in today
    assert "Dune" in quick_answers.answer(U, "what movies do I want to watch")["answer"]
    assert quick_answers.answer(U, "anything due tomorrow?")["answer"] == "Nothing is due tomorrow."


def test_search_by_words_forgives_slips_and_other_words():
    rows = [{"id": 1, "text": "home wifi password is mango"}, {"id": 2, "text": "the geyser repair cost 2400 rupees"}, {"id": 3, "text": "evening walk"}]
    top = lambda q: max(search_index._bm25(q, rows).items(), key=lambda kv: kv[1])[0]        # noqa: E731
    assert top("wfi pasword") == 1 and top("geyser ke kitne paise") == 2 and top("वाईफाई पासवर्ड") == 1
    assert wording.latin("रोहन") == "rohan" and wording.slip("teh", "the") and not wording.slip("riya", "neha")


# ---------------------------------------------------------------- one call, and the planner only when it is needed

def _writer(monkeypatch, *replies):
    asked, replies = [], list(replies)

    def complete(task, _rungs, messages, **_k):
        asked.append(task)
        return _Reply(replies.pop(0) if task == "answer" else '{"use": ["search"]}' if task == "pick" else "READY")

    monkeypatch.setattr(agent.llm_chain, "complete", complete)
    monkeypatch.setattr(agent.llm_chain, "available", lambda r: True)
    agent._answers.clear(), agent.picker._picked.clear()
    return asked


def test_one_pick_and_one_answer_when_that_is_enough_and_none_the_second_time(world, monkeypatch):   # noqa: F811
    capture(world, "The geyser repair cost 2400", [], summary="- Geyser repair cost 2400")
    note = f"note:{db.get_all_interactions(U)[0]['id']}"
    asked = _writer(monkeypatch, json.dumps({"answered": True, "answer": "It cost 2,400.", "sources": [note]}))
    for _ in range(2):
        assert agent.run(U, "How much was the geyser repair?", [])["answer"] == "It cost 2,400." and asked == ["pick", "answer"]


def test_the_planner_is_asked_only_when_that_did_not_answer(world, monkeypatch):    # noqa: F811
    monkeypatch.setenv("ANSWER_FLOW", "off")       # the older way; the newer one looks again by itself (test_lookups.py)
    capture(world, "The geyser repair cost 2400", [], summary="- Geyser repair cost 2400")
    asked = _writer(monkeypatch, json.dumps({"answered": False, "answer": "", "sources": []}))
    out = agent.run(U, "Who repaired the geyser?", [])
    assert out["answer"] == agent.NOT_FOUND and asked == ["answer", "planner"]      # nothing new found: not written twice


def test_a_comparison_is_planned_first(world, monkeypatch):                         # noqa: F811
    monkeypatch.setenv("ANSWER_FLOW", "off")
    capture(world, "Vendor A is slow", [], summary="- Vendor A is slow")
    asked = _writer(monkeypatch, json.dumps({"answered": True, "answer": "A is slow.", "sources": ["note:1"]}))
    agent.run(U, "Compare my last three vendors", [])
    assert asked[0] == "planner"
