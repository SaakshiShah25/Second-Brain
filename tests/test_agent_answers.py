"""An answer must read like a person wrote it: no database numbers, refs or null values."""
import json

import agent


def test_spoken_database_numbers_are_dropped():
    out = agent._strip_refs("The note about leave is note 3231 dated 2026-11-16. See task #17 and the note 12.")
    assert "3231" not in out and "#17" not in out and "12" not in out
    assert "the note dated 2026-11-16" in out


def test_internal_refs_and_null_values_are_dropped():
    out = agent._strip_refs("It is in Work (note:3231). It has no location (location is null).")
    assert "note:" not in out and "null" not in out and "3231" not in out
    assert out.startswith("It is in Work.")


def test_ordinary_numbers_stay():
    text = "You have 3 tasks due on 12 November and a 2026 plan."
    assert agent._strip_refs(text) == text


# ---------------------------------------------------------------- answers must come from the user's own data
# "Who is the Prime Minister of India?" was answered with "...add a note like 'Prime Minister of India is <name>'".

LEAK = "I don't have a record of that. You could add a note like \u201cPrime Minister of India is Someone\u201d."


class _Reply:
    def __init__(self, content):
        message = type("M", (), {"content": content, "tool_calls": None})()
        self.choices = [type("C", (), {"message": message})()]


def _ask(monkeypatch, written: dict, question="Who is the Prime Minister of India?"):
    """Runs the agent with a pretend model that writes `written`; the search finds one unrelated note."""
    monkeypatch.setattr(agent.db, "get_user_preference", lambda _u: {})
    monkeypatch.setattr(agent.db, "get_initiative_by_name", lambda *_a: None)
    monkeypatch.setattr(agent.search_index, "search", lambda *_a, **_k: [
        {"kind": "note", "entity_id": 7, "title": "Trip to Delhi", "item_date": "2026-11-01", "text": "Booked the Delhi trip", "initiative_id": None}])

    def tasks(self, **_k):
        return {"tasks": [], "count": 0}
    monkeypatch.setattr(agent._Run, "list_tasks", tasks)
    monkeypatch.setattr(agent.llm_chain, "available", lambda rung: rung not in agent.llm_chain.PLANNER)  # no planning round
    monkeypatch.setattr(agent.llm_chain, "complete", lambda *_a, **_k: _Reply(json.dumps(written)))
    return agent.run("user-1", question, [])


def test_when_the_data_has_no_answer_the_models_words_are_not_shown(monkeypatch):
    out = _ask(monkeypatch, {"answered": False, "answer": LEAK, "sources": []})
    assert out == {"status": "answered", "answer": agent.NOT_FOUND, "sources": []}


def test_an_answer_that_relied_on_nothing_saved_is_not_shown(monkeypatch):
    for claimed in (True, None):   # even when the model claims it answered, or forgets to say
        out = _ask(monkeypatch, {"answered": claimed, "answer": "It is Someone.", "sources": []})
        assert out["answer"] == agent.NOT_FOUND
    made_up = _ask(monkeypatch, {"answered": True, "answer": "It is Someone.", "sources": ["note:999"]})
    assert made_up["answer"] == agent.NOT_FOUND


def test_an_answer_from_a_saved_note_is_shown_with_its_source(monkeypatch):
    out = _ask(monkeypatch, {"answered": True, "answer": "You booked the Delhi trip.", "sources": ["note:7"]},
               "What did I note about Delhi?")
    assert out["answer"] == "You booked the Delhi trip." and [s["ref"] for s in out["sources"]] == ["note:7"]


def test_nothing_overdue_is_a_real_answer(monkeypatch):
    out = _ask(monkeypatch, {"answered": True, "answer": "Nothing is overdue.", "sources": []}, "What tasks are overdue?")
    assert out["answer"] == "Nothing is overdue."

