"""
llm_chain.py - Every AI step has a list of models to try, best first, so one
model running out of budget (or being down) never stops a note or an answer.

Each step (reading a note, writing an answer, the safety check, deciding note
vs question, planning a search) has its own list of "rungs". complete() walks
the list: a rung is skipped when its model is known to be out of budget (Groq:
llm_budget.py) or cooling down after a failure (NVIDIA: nvidia_client.py), and
a rung that fails hands over to the next. Only when every rung is used up does
the caller see the usual "usage limit" error (LLMUnavailable is a RateLimitError,
so every existing `except RateLimitError` keeps working).

Models (all free tiers; each Groq model has its OWN daily/minute budget):
  Groq    openai/gpt-oss-120b      best quality; notes may use 60% of it, answers the rest
          openai/gpt-oss-20b       small and quick; also serves the safety check and intent
          qwen/qwen3.8-27b         a third, separate Groq budget (reasoning off)
  NVIDIA  qwen/qwen4-35b-a3b       1-4 s a note, valid JSON and correct reminders in every test; 8/8 on the safety cases
          nvidia/nemotron-3.5-lightning-30b-a3b   2-6 s a note; missed 1 of 7 safety cases, so NOT used for the safety check
          minimaxai/minimax-m3.1-flash   2-10 s; 7/7 on the safety cases; failed one note call
          nvidia/nemotron-3.5-super-vl-120b-a12b   first choice for reading notes since 2026-12-29 (note_reader.py): 1-3 s a short note,
                                   5-18 s a long one; kept 140 of 144 details in six long notes
          moonshotai/kimi-k3.1-pro (Kimi)   33 s a note, "overloaded" (503) in 3 of 5 calls: last resort for notes only

Tested 2026-12-15 with the app's real note prompt (see docs/TEST_PACK.md).
NVIDIA's free endpoint publishes no limits (forum reports: ~40 requests a minute),
so nvidia_client.py keeps itself under 30 a minute and skips a model that just failed.
"""

import time
from concurrent.futures import FIRST_COMPLETED, wait
from types import SimpleNamespace
from typing import NamedTuple, Optional

from groq import RateLimitError

import access
import llm_budget
import nvidia_client
from llm_client import MODEL_NAME, FAST_MODEL_NAME

QWEN_GROQ = "qwen/qwen3.8-27b"
QWEN_NVIDIA = "qwen/qwen4-35b-a3b"
MINIMAX_NVIDIA = "minimaxai/minimax-m3.1-flash"
LIGHTNING_NVIDIA = "nvidia/nemotron-3.5-lightning-30b-a3b"
KIMI_NVIDIA = "moonshotai/kimi-k3.1-pro"
SUPER_NVIDIA = "nvidia/nemotron-3.5-super-vl-120b-a12b"

# A Groq model that errors for a reason other than a rate limit (retired, renamed, not on this account) is
# left alone for a while instead of failing every message first.
_BROKEN_SECONDS = 600
_broken: dict = {}


class Rung(NamedTuple):
    provider: str                 # "groq" or "nvidia"
    model: str
    tokens: int = 0               # what a call needs (Groq budget check)
    fraction: float = 1.0         # share of the model's daily budget this step may use
    params: dict = {}             # extra Groq arguments, e.g. reasoning_effort
    timeout: Optional[float] = None


def _g(model, tokens, fraction=1.0, timeout=None, **params):
    return Rung("groq", model, tokens, fraction, params, timeout=timeout)


def _n(model, timeout=None, **params):
    return Rung("nvidia", model, timeout=timeout, params=params)


NOTE_TOKENS = 6000       # system prompt ~5K + the note + the JSON answer
ANSWER_TOKENS = 3500
CHECK_TOKENS = 1500
INTENT_TOKENS = 1200

# Reading a note. Groq's biggest model first, but only up to 60% of its day, so answering questions keeps the rest.
EXTRACTION = (
    _g(MODEL_NAME, NOTE_TOKENS, 0.6),
    _n(QWEN_NVIDIA),
    _g(QWEN_GROQ, NOTE_TOKENS, reasoning_effort="none"),
    _n(LIGHTNING_NVIDIA),
    _g(FAST_MODEL_NAME, NOTE_TOKENS, reasoning_effort="low"),
    _n(MINIMAX_NVIDIA),
    _n(KIMI_NVIDIA, timeout=50),
)
# A message of a sentence or two, read with a short prompt (extraction._SHORT_RULES): the small model first.
SHORT_NOTE = (
    _g(FAST_MODEL_NAME, 1800, reasoning_effort="low"),
    _g(MODEL_NAME, 1800, 0.6, reasoning_effort="low"),
    _n(QWEN_NVIDIA, timeout=12),
)
# The newer way of reading a note (note_reader.py): Nemotron Super first, with a prompt a fifth as long, then Nemotron Lightning, then the same models as before.
READ_NOTE_TOKENS = 3500
READ_NOTE = (
    _n(SUPER_NVIDIA, timeout=45, backup=False),
    _n(LIGHTNING_NVIDIA, timeout=30, backup=False),     # Super is refused in bursts even at a gentle pace; this one kept 71 of 72 details (2026-12-29)
    _g(MODEL_NAME, READ_NOTE_TOKENS, 0.6),
    _n(QWEN_NVIDIA),
    _g(QWEN_GROQ, READ_NOTE_TOKENS, reasoning_effort="none"),
    _g(FAST_MODEL_NAME, READ_NOTE_TOKENS, reasoning_effort="low"),
    _n(MINIMAX_NVIDIA),
    _n(KIMI_NVIDIA, timeout=50),
)
READ_SHORT = (_n(SUPER_NVIDIA, timeout=15, backup=False), _n(LIGHTNING_NVIDIA, timeout=12, backup=False), *SHORT_NOTE,
              _g(QWEN_GROQ, 1800, reasoning_effort="none"), _n(MINIMAX_NVIDIA, timeout=12))
# Writing an answer from what the search found (also the fixed pipeline's answer step).
ANSWER = (
    _g(MODEL_NAME, ANSWER_TOKENS, reasoning_effort="low"),
    _g(FAST_MODEL_NAME, ANSWER_TOKENS, reasoning_effort="low"),
    _n(QWEN_NVIDIA),
    _g(QWEN_GROQ, ANSWER_TOKENS, reasoning_effort="none"),
    _n(LIGHTNING_NVIDIA),
    _n(MINIMAX_NVIDIA),
)
# The same, with whole chunks (agent.py, lookups.py): Nemotron Super first, then the models above. Not Lightning
# second, as for notes: there code checks what it says, here it added a start date nobody had written (2026-12-29).
ANSWER_WHOLE = (_n(SUPER_NVIDIA, timeout=25, backup=False), *ANSWER)
# A recap of one person (people_brief.py): somebody is looking at the screen, and it is short (about 400 tokens in, 100 out). So whoever hasn't
# answered in a few seconds is left behind, and NVIDIA's Qwen is not asked: it took over 25 seconds twice (2026-12-31).
RECAP = (
    _n(SUPER_NVIDIA, timeout=8, backup=False),
    _g(MODEL_NAME, ANSWER_TOKENS, timeout=10, reasoning_effort="low"),
    _g(FAST_MODEL_NAME, ANSWER_TOKENS, timeout=10, reasoning_effort="low"),
    _g(QWEN_GROQ, ANSWER_TOKENS, timeout=10, reasoning_effort="none"),
    _n(LIGHTNING_NVIDIA, timeout=10),
)
# Which tools will find the answer (picker.py): about 280 tokens. No backup model: Lightning picked wrongly ("Is Rohan vegetarian?": the grocery
# list, 2026-12-30), and Groq's few requests a day are kept for the answers. When Super can't be asked, code rules pick.
PICK = (_n(SUPER_NVIDIA, timeout=8, backup=False),)
# The safety check (moderation.py adds its own purpose-built safeguard model in front of these).
CHECK = (
    _g(FAST_MODEL_NAME, CHECK_TOKENS, reasoning_effort="medium"),
    _n(QWEN_NVIDIA, timeout=12),
    _g(QWEN_GROQ, CHECK_TOKENS, reasoning_effort="none"),
    _n(MINIMAX_NVIDIA, timeout=12),
)
# Note or question?
INTENT = (
    _g(FAST_MODEL_NAME, INTENT_TOKENS, reasoning_effort="low"),
    _n(QWEN_NVIDIA, timeout=10),
    _g(QWEN_GROQ, INTENT_TOKENS, reasoning_effort="none"),
)
# Planning which searches to run (needs tool calling, so Groq only; without a planner the question is
# still answered from the first search).
PLANNER = (
    _g(FAST_MODEL_NAME, 2500, reasoning_effort="low"),
    _g(QWEN_GROQ, 2500, reasoning_effort="none"),
)


class LLMUnavailable(RateLimitError):
    """Every model for this step is out of budget or failing. A RateLimitError so callers show the
    existing "usage limit, try again in a little while" message."""

    def __init__(self, task: str = ""):
        super().__init__(f"No AI model is available for '{task}' right now.",
                         response=SimpleNamespace(status_code=429, headers={}, request=None), body=None)


def available(rung: Rung) -> bool:
    if rung.provider == "nvidia":
        return nvidia_client.ready(rung.model)
    if _broken.get(rung.model, 0) > time.monotonic():
        return False
    return llm_budget.can_spend(rung.model, rung.tokens, rung.fraction)


def call(rung: Rung, messages: list, *, temperature: float = 0.2, json_mode: bool = False, timeout: float = 30,
         max_tokens: Optional[int] = None, tools=None, tool_choice=None):
    """One call to one rung. Raises whatever the provider raises."""
    timeout = rung.timeout or timeout
    if rung.provider == "nvidia":
        return nvidia_client.chat(rung.model, messages, temperature=temperature, json_mode=json_mode,
                                  max_tokens=max_tokens or 4000, timeout=timeout, **rung.params)
    kwargs = dict(messages=messages, temperature=temperature, timeout=timeout, **rung.params)
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    if max_tokens:
        kwargs["max_completion_tokens"] = max_tokens
    if tools:
        kwargs.update(tools=tools, tool_choice=tool_choice or "auto")
    try:
        return llm_budget.chat(rung.model, retries=0, **kwargs)
    except RateLimitError:
        raise
    except Exception as e:  # noqa: BLE001
        # A model Groq no longer offers (404) is skipped for a while; a timeout or a blip is not held against it.
        if "404" in str(e) or "not found" in str(e).lower() or "decommission" in str(e).lower():
            _broken[rung.model] = time.monotonic() + _BROKEN_SECONDS
        raise


def quickest(task: str, rungs, messages: list, *, head_start: float = 2.5, **options):
    """For an answer somebody is watching the screen for. The first rung is asked; when it has failed, or hasn't answered after `head_start`
    seconds, the next one is asked as well, and the first good answer wins. A free model that is busy then costs seconds, not its whole timeout."""
    pool, waiting, left, last = access.Pool(max_workers=len(rungs)), set(), list(rungs), None
    try:
        while left or waiting:
            rung = next((r for r in left if available(r)), None)
            if rung:
                left = left[left.index(rung) + 1:]
                waiting.add(pool.submit(call, rung, messages, **options))
            else:
                left = []
            done, waiting = wait(waiting, timeout=head_start if left else None, return_when=FIRST_COMPLETED)
            for got in done:
                try:
                    return got.result()
                except Exception as e:  # noqa: BLE001 - any failure hands over to the next model
                    last = e
                    print(f"[warn] {task}: a model failed ({type(e).__name__}) - trying the next one.")
    finally:
        pool.shutdown(wait=False)
    if isinstance(last, RateLimitError):
        raise last
    raise LLMUnavailable(task)


def complete(task: str, rungs, messages: list, *, temperature: float = 0.2, json_mode: bool = False,
             timeout: float = 30, max_tokens: Optional[int] = None, max_wait: float = 0,
             tools=None, tool_choice=None, validate=None):
    """The first rung's answer that works. `max_wait` (seconds): when every Groq model is only waiting on its
    per-minute window, wait up to this long and try the list once more instead of refusing - that is what
    turns two people logging a note in the same minute from an error into a short pause. `validate(response)`
    may return False to treat an answer as unusable (the next rung then gets a turn)."""
    last: Optional[Exception] = None
    for attempt in (0, 1):
        for rung in rungs:
            if tools and rung.provider != "groq":
                continue
            if not available(rung):
                continue
            try:
                resp = call(rung, messages, temperature=temperature, json_mode=json_mode, timeout=timeout,
                            max_tokens=max_tokens, tools=tools, tool_choice=tool_choice)
            except Exception as e:  # noqa: BLE001 - any failure hands over to the next model
                last = e
                print(f"[warn] {task}: {rung.model} failed ({type(e).__name__}) - trying the next model.")
                continue
            if validate and not validate(resp):
                print(f"[warn] {task}: {rung.model} gave an unusable answer - trying the next model.")
                continue
            return resp
        if attempt == 0 and max_wait > 0:
            waits = [llm_budget.wait_hint(r.model, r.tokens) for r in rungs if r.provider == "groq"]
            wait = min(waits, default=1e9)
            if 0 < wait <= max_wait:
                time.sleep(wait + 0.3)
                continue
        break
    if isinstance(last, RateLimitError):
        raise last
    raise LLMUnavailable(task)
