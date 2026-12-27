"""extract_info and the model chain (llm_chain.py): Groq first, then NVIDIA, a second Groq budget, ...

The real Groq/NVIDIA calls are replaced; what is checked is WHEN each one is used.
"""
import json
from datetime import date
from types import SimpleNamespace

import pytest
from groq import APIConnectionError, RateLimitError

import date_utils
import extraction
import llm_chain

LONG = "A long note about the week. " * 10     # short ones take the short way first (see the end)
GOOD = json.dumps({"keep_note": True, "groups": []})


def _rate_limit():
    return RateLimitError("rate limited", response=SimpleNamespace(status_code=429, headers={}, request=None), body=None)


def _reply(content):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content, tool_calls=None))])


@pytest.fixture
def chain(monkeypatch):
    """Every rung is up; `calls` records which models were asked; `plan[model]` is what each does ('ok', 'limit', 'down', 'junk')."""
    state = SimpleNamespace(calls=[], plan={}, up=lambda rung: True)

    def fake_call(rung, messages, **kw):
        state.calls.append(rung.model)
        how = state.plan.get(rung.model, "ok")
        if how == "limit":
            raise _rate_limit()
        if how == "down":
            raise APIConnectionError(request=SimpleNamespace())
        return _reply("not json" if how == "junk" else json.dumps({"keep_note": True, "groups": [], "from": rung.model}))

    monkeypatch.setattr(llm_chain, "call", fake_call)
    monkeypatch.setattr(llm_chain, "available", lambda rung: state.up(rung))
    monkeypatch.setattr(extraction.gemini_client, "available", lambda: False)
    return state


def test_the_biggest_groq_model_reads_the_note_when_it_can(chain):
    out = extraction.extract_info(LONG)
    assert out["from"] == llm_chain.MODEL_NAME and chain.calls == [llm_chain.MODEL_NAME]


def test_second_person_in_the_same_minute_goes_to_the_next_model_not_to_an_error(chain):
    chain.plan[llm_chain.MODEL_NAME] = "limit"      # Groq refuses (tokens a minute)
    out = extraction.extract_info(LONG)
    assert out["from"] == llm_chain.QWEN_NVIDIA and chain.calls == [llm_chain.MODEL_NAME, llm_chain.QWEN_NVIDIA]


def test_a_model_known_to_be_out_of_budget_is_not_even_asked(chain):
    chain.up = lambda rung: rung.model != llm_chain.MODEL_NAME
    assert extraction.extract_info(LONG)["from"] == llm_chain.QWEN_NVIDIA
    assert llm_chain.MODEL_NAME not in chain.calls


def test_groq_being_down_hands_over_too(chain):
    chain.plan[llm_chain.MODEL_NAME] = "down"
    assert extraction.extract_info(LONG)["from"] == llm_chain.QWEN_NVIDIA


def test_output_that_is_not_json_moves_on_to_the_next_model(chain):
    chain.plan[llm_chain.MODEL_NAME] = chain.plan[llm_chain.QWEN_NVIDIA] = "junk"
    assert extraction.extract_info(LONG)["from"] == llm_chain.QWEN_GROQ


def test_every_model_failing_ends_in_the_usual_usage_limit_error(chain):
    chain.up = lambda rung: False
    with pytest.raises(RateLimitError):     # callers turn this into the "usage limit" message
        extraction.extract_info(LONG)
    assert chain.calls == []


def test_kimi_is_the_last_resort_for_notes_only(chain):
    for rung in llm_chain.EXTRACTION[:-1]:
        chain.plan[rung.model] = "limit"
    assert extraction.extract_info(LONG)["from"] == llm_chain.KIMI_NVIDIA
    assert llm_chain.KIMI_NVIDIA not in [r.model for r in llm_chain.ANSWER + llm_chain.CHECK + llm_chain.INTENT]


def test_gemini_still_catches_a_note_when_everything_else_fails_but_only_if_enabled(chain, monkeypatch):
    chain.up = lambda rung: False
    monkeypatch.setattr(extraction.gemini_client, "available", lambda: True)
    monkeypatch.setattr(extraction.gemini_client, "generate_json", lambda *_a, **_k: GOOD)
    assert extraction.extract_info(LONG) == json.loads(GOOD)


def test_nvidia_client_is_on_with_a_key_and_can_be_switched_off(monkeypatch):
    import nvidia_client
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    assert not nvidia_client.available()
    monkeypatch.setenv("NVIDIA_API_KEY", "x")
    assert nvidia_client.available()
    monkeypatch.setenv("NVIDIA_FALLBACK", "off")
    assert not nvidia_client.available()


def test_nvidia_client_skips_a_model_that_fails_and_rejects_non_json(monkeypatch):
    import nvidia_client
    monkeypatch.setenv("NVIDIA_API_KEY", "x")
    monkeypatch.setenv("NVIDIA_MODELS", "m1,m2,m3")
    seen = []

    class Resp:
        def __init__(self, content=None, status=200):
            self.content, self.status = content, status

        def raise_for_status(self):
            if self.status >= 400:
                raise nvidia_client.requests.HTTPError("boom")

        def json(self):
            return {"choices": [{"message": {"content": self.content}}], "usage": {"total_tokens": 5300}}

    replies = {"m1": Resp(status=404), "m2": Resp(content="not json"), "m3": Resp(content=GOOD)}

    def fake_post(url, headers, json, timeout):
        seen.append((json["model"], json["chat_template_kwargs"]))
        return replies[json["model"]]

    monkeypatch.setattr(nvidia_client.requests, "post", fake_post)
    assert nvidia_client.generate_json("sys", "user") == GOOD
    assert [m for m, _ in seen] == ["m1", "m2", "m3"]
    assert all(k == {"enable_thinking": False} for _, k in seen)  # thinking off: seconds, not a minute
    replies["m3"] = Resp(status=500)
    with pytest.raises(RuntimeError):
        nvidia_client.generate_json("sys", "user")


# ---------------------------------------------------------------- a short message is read with the short prompt

def _answers(monkeypatch, *replies):
    seen, replies = [], list(replies)

    def complete(task, rungs, messages, **_k):
        seen.append((rungs, messages[0]["content"]))
        return _reply(json.dumps(replies.pop(0)))

    monkeypatch.setattr(extraction.llm_chain, "complete", complete)
    return seen


def test_a_short_message_costs_one_short_prompt(monkeypatch):
    seen = _answers(monkeypatch, {"keep_note": False, "initiative": "Home", "follow_ups": [{"description": "Call the plumber", "due_date": "tomorrow"}]})
    out = extraction.extract_info("call the plumber tomorrow", None, ["Home"], ["Movies"])
    assert out["groups"][0]["follow_ups"][0]["description"] == "Call the plumber" and out["groups"][0]["initiative"] == "Home"
    assert len(seen) == 1 and seen[0][0] is llm_chain.SHORT_NOTE and len(seen[0][1]) < 5000


def test_one_it_is_not_sure_about_is_read_in_full(monkeypatch):
    seen = _answers(monkeypatch, {"unsure": True}, {"keep_note": True, "groups": [{"summary": "- x"}]})
    assert extraction.extract_info("that thing from before, and the other one")["groups"][0]["summary"] == "- x"
    assert [r for r, _p in seen] == [llm_chain.SHORT_NOTE, llm_chain.EXTRACTION]


def test_a_chosen_space_always_wins(monkeypatch):
    _answers(monkeypatch, {"initiative": "Travel", "follow_ups": [{"description": "Book the cab"}]})
    group = extraction.extract_info("book the cab", None, None, None, "Work")["groups"][0]
    assert group["initiative"] == "Work" and group["suggested_initiative"] is None


def test_long_or_many_part_notes_are_not_short():
    assert extraction._is_short("Call the bank tomorrow at 4pm about the loan")
    assert not extraction._is_short("One. Two. Three. Four.") and not extraction._is_short("a\nb") and not extraction._is_short("x" * 200)


def test_a_dropped_date_or_number_means_reading_it_in_full(monkeypatch):
    full = {"keep_note": False, "groups": [{"summary": "- full"}]}
    for text, short in [("Renew car insurance before 18 May", {"follow_ups": [{"description": "Renew car insurance"}]}),
                        ("Plumber charged 1,800 for the sink", {"keep_note": True, "summary": "- Plumber fixed the sink"})]:
        seen = _answers(monkeypatch, short, full)
        assert extraction.extract_info(text)["groups"][0]["summary"] == "- full" and len(seen) == 2


def test_a_date_as_written_or_with_a_guessed_year_is_the_next_one(monkeypatch):
    day = date(2026, 12, 27)
    for due in ("18 May", "2026-05-18"):
        seen = _answers(monkeypatch, {"follow_ups": [{"description": "Renew car insurance", "due_date": due}]})
        item = extraction.extract_info("Renew car insurance before 18 May", day)["groups"][0]["follow_ups"][0]
        assert date_utils.resolve_relative_phrase(item["due_date"], day) == "2027-05-18" and len(seen) == 1


def test_a_point_that_repeats_the_todo_does_not_keep_a_note(monkeypatch):
    _answers(monkeypatch, {"keep_note": True, "summary": "- Call the bank about the loan",
                           "follow_ups": [{"description": "Call the bank about the loan", "due_date": "tomorrow", "due_time": "16:00"}]})
    out = extraction.extract_info("Call the bank tomorrow at 4pm about the loan")
    assert out["keep_note"] is False and out["groups"][0]["summary"] == ""


def test_calendar_dates():
    day = date(2026, 12, 27)
    assert date_utils.calendar_dates("from 14 February to March 3rd, 2028", day) == ["2027-02-14", "2028-03-03"]
    assert date_utils.calendar_dates("29 Feb", day) == ["2028-02-29"] and date_utils.calendar_dates("31 June, may 200 people come", day) == []


def test_a_birthday_always_has_its_day_and_comes_back_every_year(monkeypatch):
    _answers(monkeypatch, {"follow_ups": [{"description": "Rahul's birthday", "list": "Birthdays", "detail": "9 August"}]})
    item = extraction.extract_info("Rahul's birthday is 9 August", date(2026, 12, 27))["groups"][0]["follow_ups"][0]
    assert (item["due_date"], item["repeat"]) == ("2027-08-09", "yearly")
