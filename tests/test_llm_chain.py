"""llm_chain: every AI step has backups, and one model running dry never stops the others."""
import json
import time
from types import SimpleNamespace

import pytest
from groq import RateLimitError

import intent
import llm_budget
import llm_chain
import moderation
import nvidia_client


def _limit():
    return RateLimitError("limit", response=SimpleNamespace(status_code=429, headers={}, request=None), body=None)


def _reply(text="{}"):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text, tool_calls=None))])


@pytest.fixture
def calls(monkeypatch):
    log = []
    monkeypatch.setattr(llm_chain, "available", lambda rung: True)

    def fake(rung, messages, **kw):
        log.append(rung.model)
        return _reply('{"intent": "ask"}')
    monkeypatch.setattr(llm_chain, "call", fake)
    return log


def test_every_step_has_a_backup_on_another_model():
    for name in ("EXTRACTION", "ANSWER", "CHECK", "INTENT"):
        rungs = getattr(llm_chain, name)
        assert len({r.model for r in rungs}) >= 3, name
        assert any(r.provider == "nvidia" for r in rungs), f"{name} has no NVIDIA backup"
        assert len({r.model for r in rungs if r.provider == "groq"}) >= 2, f"{name} depends on one Groq model"


def test_the_safety_check_has_backups_beyond_the_safeguard_model():
    models = [r.model for r in moderation._CLASSIFIERS]
    assert models[0] == moderation.MODEL_NAME
    assert llm_chain.QWEN_NVIDIA in models and llm_chain.FAST_MODEL_NAME in models


def test_the_safety_check_still_fails_closed_when_nothing_answers(monkeypatch):
    monkeypatch.setattr(llm_chain, "available", lambda rung: False)
    assert moderation.check("please remind me to buy milk") == {"safe": False, "unavailable": True}


def test_the_safety_check_uses_a_backup_when_groq_is_limited(monkeypatch):
    monkeypatch.setattr(moderation, "_cooldown_until", {})
    asked = []

    def fake(rung, messages, **kw):
        asked.append(rung.model)
        if rung.provider == "groq":
            raise _limit()
        return _reply('{"violation": 0}')
    monkeypatch.setattr(llm_chain, "available", lambda rung: True)
    monkeypatch.setattr(llm_chain, "call", fake)
    assert moderation.check("Dentist on Friday at 3") == {"safe": True}
    assert asked[-1] == llm_chain.QWEN_NVIDIA


def test_intent_falls_back_then_defaults_to_a_note_when_nothing_answers(monkeypatch, calls):
    assert intent.classify("something the rules do not recognise, long enough to need a model") in ("ask", "capture")
    monkeypatch.setattr(llm_chain, "available", lambda rung: False)
    assert intent.classify("something the rules do not recognise, long enough to need a model") == "capture"


def test_a_failing_rung_hands_over_and_the_last_error_is_a_usage_limit(monkeypatch):
    monkeypatch.setattr(llm_chain, "available", lambda rung: True)
    seen = []

    def fake(rung, messages, **kw):
        seen.append(rung.model)
        raise nvidia_client.NvidiaError("down") if rung.provider == "nvidia" else _limit()
    monkeypatch.setattr(llm_chain, "call", fake)
    with pytest.raises(RateLimitError):
        llm_chain.complete("t", llm_chain.ANSWER, [])
    assert seen == [r.model for r in llm_chain.ANSWER]   # every rung got its turn


def test_tool_calling_steps_only_use_groq(monkeypatch, calls):
    llm_chain.complete("planner", llm_chain.ANSWER, [], tools=[{"type": "function"}])
    assert all(m in (llm_chain.MODEL_NAME, llm_chain.FAST_MODEL_NAME, llm_chain.QWEN_GROQ) for m in calls)


def test_a_short_per_minute_wait_is_waited_out_instead_of_refusing(monkeypatch):
    state = {"up": False}
    monkeypatch.setattr(llm_chain, "available", lambda rung: state["up"])
    monkeypatch.setattr(llm_budget, "wait_hint", lambda model, tokens: 0.2)
    monkeypatch.setattr(llm_chain, "call", lambda rung, messages, **kw: _reply("ok"))
    slept = []
    monkeypatch.setattr(time, "sleep", lambda s: (slept.append(s), state.update(up=True)))
    assert llm_chain.complete("t", llm_chain.EXTRACTION, [], max_wait=5).choices[0].message.content == "ok"
    assert slept
    # a daily limit is not waited for
    state["up"] = False
    monkeypatch.setattr(llm_budget, "wait_hint", lambda model, tokens: 1e9)
    with pytest.raises(RateLimitError):
        llm_chain.complete("t", llm_chain.EXTRACTION, [], max_wait=5)


def test_budget_keeps_part_of_the_big_models_day_for_answers(monkeypatch):
    llm_budget._state.clear()
    s = llm_budget._model_state("m")
    s["used_today"] = 130_000
    assert llm_budget.can_spend("m", 6000, 1.0)
    assert not llm_budget.can_spend("m", 6000, 0.6)      # notes stop at 60% of the day...
    assert llm_budget.can_spend("m", 3500, 1.0)          # ...answers can still use the rest


def test_the_days_request_allowance_counts_too(monkeypatch):
    llm_budget._state.clear()
    s = llm_budget._model_state("m")
    s.update(req_left=0, req_reset_at=time.time() + 600)
    assert not llm_budget.can_spend("m", 10)
    assert llm_budget.wait_hint("m", 10) > 1e6


def test_nvidia_backup_keeps_under_its_own_rate_limit_and_skips_a_failed_model(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "x")
    monkeypatch.setattr(nvidia_client, "_recent", nvidia_client.deque())
    monkeypatch.setattr(nvidia_client, "_cooling", {})
    assert nvidia_client.ready("m")
    nvidia_client._cool("m", 503)
    assert not nvidia_client.ready("m") and nvidia_client.ready("other")
    nvidia_client._cooling.clear()
    monkeypatch.setattr(nvidia_client, "MAX_REQUESTS_PER_MINUTE", 2)
    nvidia_client._recent.extend([time.monotonic()] * 2)
    assert not nvidia_client.ready("m")


def test_nvidia_chat_returns_a_groq_shaped_reply_and_rejects_non_json(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "x")
    monkeypatch.setattr(nvidia_client, "_cooling", {})
    sent = {}

    class Resp:
        def __init__(self, content): self.content = content
        def raise_for_status(self): pass
        def json(self): return {"choices": [{"message": {"content": self.content}}], "usage": {"total_tokens": 9, "prompt_tokens": 7, "completion_tokens": 2}}

    def fake_post(url, headers, json, timeout):
        sent.update(json=json, timeout=timeout)
        return Resp(sent.get("reply", '{"a": 1}'))
    monkeypatch.setattr(nvidia_client.requests, "post", fake_post)
    out = nvidia_client.chat("qwen/x", [{"role": "user", "content": "hi"}], json_mode=True, timeout=7)
    assert json.loads(out.choices[0].message.content) == {"a": 1} and out.usage.prompt_tokens == 7
    assert sent["json"]["chat_template_kwargs"] == {"enable_thinking": False} and sent["timeout"] == 7
    sent["reply"] = "not json"
    with pytest.raises(nvidia_client.NvidiaError):
        nvidia_client.chat("qwen/y", [], json_mode=True)
    assert not nvidia_client.ready("qwen/y")     # a model that just failed is left alone for a while


def test_voice_falls_back_to_the_second_whisper_model(monkeypatch):
    import voice
    tried = []

    class Audio:
        class transcriptions:
            @staticmethod
            def create(**kw):
                tried.append(kw["model"])
                if kw["model"] == voice.WHISPER_MODEL_NAME:
                    raise _limit()
                return SimpleNamespace(text="call the bank tomorrow", segments=[])

    monkeypatch.setattr(voice, "get_client", lambda: SimpleNamespace(audio=Audio))
    monkeypatch.setattr(voice, "_speech_only", lambda t: t.text)
    assert "bank" in voice.transcribe_audio(b"x")
    assert tried == [voice.WHISPER_MODEL_NAME, voice.WHISPER_BACKUP_MODEL_NAME]
    Audio.transcriptions.create = staticmethod(lambda **kw: (_ for _ in ()).throw(_limit()))
    with pytest.raises(RateLimitError):
        voice.transcribe_audio(b"x")


def test_a_daily_limit_lasts_as_long_as_groq_says_not_until_midnight(monkeypatch):
    import httpx

    def refuse(retry_after):
        headers = {"retry-after": retry_after} if retry_after else {}
        resp = httpx.Response(429, request=httpx.Request("POST", "https://api.groq.com/x"), headers=headers)
        return RateLimitError("Rate limit reached on requests per day (RPD): Limit 100", response=resp, body=None)

    class Client:
        def __init__(self, err): self.err = err
        def with_options(self, **kw): return self
        @property
        def chat(self): return self
        @property
        def completions(self): return self
        @property
        def with_raw_response(self): return self
        def create(self, **kw): raise self.err

    for retry_after, pinned in (("864", False), (None, True)):
        llm_budget._state.clear()
        monkeypatch.setattr(llm_budget, "get_client", lambda e=refuse(retry_after): Client(e))
        with pytest.raises(RateLimitError):
            llm_budget.chat("m", messages=[])
        assert not llm_budget.can_spend("m", 10)                       # blocked right now either way
        assert (llm_budget._model_state("m")["used_today"] == llm_budget.DAILY_TOKEN_LIMIT) is pinned
    llm_budget._state.clear()
    llm_budget._model_state("m")["blocked_until"] = time.time() - 1       # Groq's time has passed
    assert llm_budget.can_spend("m", 10)
