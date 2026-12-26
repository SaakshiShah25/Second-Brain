"""extract_info and the model chain (llm_chain.py): Groq first, then NVIDIA, a second Groq budget, ...

The real Groq/NVIDIA calls are replaced; what is checked is WHEN each one is used.
"""
import json
from types import SimpleNamespace

import pytest
from groq import APIConnectionError, RateLimitError

import extraction
import llm_chain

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
    out = extraction.extract_info("a note")
    assert out["from"] == llm_chain.MODEL_NAME and chain.calls == [llm_chain.MODEL_NAME]


def test_second_person_in_the_same_minute_goes_to_the_next_model_not_to_an_error(chain):
    chain.plan[llm_chain.MODEL_NAME] = "limit"      # Groq refuses (tokens a minute)
    out = extraction.extract_info("a note")
    assert out["from"] == llm_chain.QWEN_NVIDIA and chain.calls == [llm_chain.MODEL_NAME, llm_chain.QWEN_NVIDIA]


def test_a_model_known_to_be_out_of_budget_is_not_even_asked(chain):
    chain.up = lambda rung: rung.model != llm_chain.MODEL_NAME
    assert extraction.extract_info("a note")["from"] == llm_chain.QWEN_NVIDIA
    assert llm_chain.MODEL_NAME not in chain.calls


def test_groq_being_down_hands_over_too(chain):
    chain.plan[llm_chain.MODEL_NAME] = "down"
    assert extraction.extract_info("a note")["from"] == llm_chain.QWEN_NVIDIA


def test_output_that_is_not_json_moves_on_to_the_next_model(chain):
    chain.plan[llm_chain.MODEL_NAME] = chain.plan[llm_chain.QWEN_NVIDIA] = "junk"
    assert extraction.extract_info("a note")["from"] == llm_chain.QWEN_GROQ


def test_every_model_failing_ends_in_the_usual_usage_limit_error(chain):
    chain.up = lambda rung: False
    with pytest.raises(RateLimitError):     # callers turn this into the "usage limit" message
        extraction.extract_info("a note")
    assert chain.calls == []


def test_kimi_is_the_last_resort_for_notes_only(chain):
    for rung in llm_chain.EXTRACTION[:-1]:
        chain.plan[rung.model] = "limit"
    assert extraction.extract_info("a note")["from"] == llm_chain.KIMI_NVIDIA
    assert llm_chain.KIMI_NVIDIA not in [r.model for r in llm_chain.ANSWER + llm_chain.CHECK + llm_chain.INTENT]


def test_gemini_still_catches_a_note_when_everything_else_fails_but_only_if_enabled(chain, monkeypatch):
    chain.up = lambda rung: False
    monkeypatch.setattr(extraction.gemini_client, "available", lambda: True)
    monkeypatch.setattr(extraction.gemini_client, "generate_json", lambda *_a, **_k: GOOD)
    assert extraction.extract_info("a note") == json.loads(GOOD)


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
