"""
nvidia_client.py — Second provider for every AI step (llm_chain.py), used when
Groq's free-tier budget for a model is used up or Groq is down. chat() is the
general call (any step: safety check, intent, notes, answers); generate_json()
is the older note-only helper kept for extraction's last resort.

Why NVIDIA: build.nvidia.com hosts models behind an OpenAI-compatible
endpoint with a free developer key and far more room than Groq's 200K
tokens/day for one model. Measured with this app's real extraction prompt
(2026-11): nvidia/nemotron-3-ultra-550b-a55b returns valid JSON in ~5 s
(~5,300 tokens per note) and nvidia/nemotron-3.5-lightning-30b-a3b in ~8 s.
Both are "thinking" models: left alone they reason for 60-75 s first, so
`enable_thinking` is switched off - extraction only needs the JSON.
(gpt-oss-20b, DeepSeek and Mistral Large were queued for 45 s+ on the free
endpoint, and nemotron-3-super-120b is listed but not callable on a free
account, so they are not used.)

Off unless NVIDIA_API_KEY is set; NVIDIA_FALLBACK=off turns it off even
with a key. NVIDIA_MODELS (comma-separated) overrides the models tried, in
order. Plain REST, like gemini_client.py - no extra dependency.

Get a key at https://build.nvidia.com (NVIDIA Developer Program, free).
"""

import json
import os
import threading
import time
from collections import deque
from types import SimpleNamespace

import requests

import access
import names_hidden
import observability

URL = "https://integrate.api.nvidia.com/v1/chat/completions"
DEFAULT_MODELS = ["nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-lightning-30b-a3b"]
# NVIDIA publishes no limit for the free endpoint; forum reports say ~40 requests a minute. Stay under it
# ourselves so a burst of users does not turn into a wall of 429s.
MAX_REQUESTS_PER_MINUTE = int(os.environ.get("NVIDIA_MAX_RPM", "30"))
# A model that just failed (overloaded, timed out, rate limited) is skipped for a while, so one sick model
# costs one slow call, not one per message.
_COOLDOWN_SECONDS = {429: 60, "busy": 20, 503: 30, "timeout": 120, "other": 60}
_lock = threading.Lock()
_recent: deque = deque()          # when the last requests were sent (this process)
_cooling: dict = {}               # model -> monotonic time it may be tried again
# The free endpoint is shared and sometimes queues; past this a user is better
# off being told to retry than waiting.
TIMEOUT_SECONDS = 45


def available() -> bool:
    return bool(os.environ.get("NVIDIA_API_KEY")) and os.environ.get("NVIDIA_FALLBACK", "on").lower() != "off"


def models() -> list:
    configured = [m.strip() for m in os.environ.get("NVIDIA_MODELS", "").split(",") if m.strip()]
    return configured or DEFAULT_MODELS


def generate_json(system_prompt: str, user_content: str, temperature: float = 0.2) -> str:
    """The model's raw JSON text. Tries each model in turn; a model that times
    out, errors or returns something that is not JSON is skipped. Raises
    RuntimeError if none of them produced JSON."""
    access.sending_to_ai()
    api_key = os.environ.get("NVIDIA_API_KEY")
    feature = observability.current_feature() or "extraction"
    hidden = names_hidden.Hidden()
    system_prompt, user_content = hidden.hide(system_prompt), hidden.hide(user_content)
    last = "no model tried"
    for model in models():
        started = time.time()
        try:
            resp = requests.post(
                URL,
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": model,
                    "temperature": temperature,
                    "max_tokens": 4000,
                    "response_format": {"type": "json_object"},
                    "chat_template_kwargs": {"enable_thinking": False},
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_content},
                    ],
                },
                timeout=TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            body = resp.json()
            content = body["choices"][0]["message"]["content"] or ""
            json.loads(content)  # reject non-JSON here so the next model gets a turn
        except (requests.RequestException, KeyError, IndexError, ValueError) as e:
            last = f"{model}: {type(e).__name__}"
            response = getattr(e, "response", None)
            # Which model, what went wrong (a timeout, 401 = bad key, 404 = model not available to the key, 429, not JSON...).
            observability.record(
                "limit", "nvidia_fallback_failed", model=model,
                status=getattr(response, "status_code", None),
                detail={"feature": feature, "error": type(e).__name__, "message": str(e)[:160]},
            )
            continue
        usage = body.get("usage") or {}
        observability.record("llm", feature, model=model, tokens=usage.get("total_tokens"), duration_ms=(time.time() - started) * 1000,
                             detail={"prompt": usage.get("prompt_tokens"), "completion": usage.get("completion_tokens"), "fallback": True})
        # Tell the admin once a day that notes are going through the backup (the admin page has the running count).
        observability.alert(
            f"nvidia_used:{time.strftime('%Y-%m-%d', time.gmtime())}",
            "Notes are going through the NVIDIA backup",
            f"Groq could not take a note, so {model} did (about {usage.get('total_tokens') or '?'} tokens). "
            "The admin page's 'Backup AI' card shows how many notes so far today.",
        )
        return hidden.show(content)
    raise RuntimeError(f"NVIDIA fallback failed ({last})")


# ---- the general call: any step of the app, any model NVIDIA hosts ----

class NvidiaError(RuntimeError):
    """A call that did not produce a usable answer (the next backup gets a turn)."""


def ready(model: str) -> bool:
    """Whether a call to `model` makes sense right now: a key, not switched off, the model is not cooling
    down after a failure, and we are under our own requests-a-minute limit."""
    if not available():
        return False
    now = time.monotonic()
    with _lock:
        if _cooling.get(model, 0) > now:
            return False
        while _recent and now - _recent[0] > 60:
            _recent.popleft()
        return len(_recent) < MAX_REQUESTS_PER_MINUTE


def cool(model: str, kind) -> None:
    with _lock:
        _cooling[model] = time.monotonic() + _COOLDOWN_SECONDS.get(kind, _COOLDOWN_SECONDS["other"])


_cool = cool      # the old name


def count_request() -> None:
    """One more request in this minute (decider.py calls another address with the same key)."""
    with _lock:
        _recent.append(time.monotonic())


def chat(model: str, messages: list, temperature: float = 0.2, json_mode: bool = False,
         max_tokens: int = 4000, timeout: float = TIMEOUT_SECONDS, backup: bool = True):
    """One completion from `model`, shaped like Groq's reply (.choices[0].message.content, .usage). Thinking is
    switched off (these models otherwise reason for a minute before answering). `backup` False: this step's first choice, so nothing took
    over from Groq and nobody needs telling. Raises NvidiaError on any failure."""
    access.sending_to_ai()
    feature = observability.current_feature() or "chat"
    hidden = names_hidden.Hidden()
    messages = hidden.messages(messages)
    body = {"model": model, "temperature": temperature, "max_tokens": max_tokens, "messages": messages,
            "chat_template_kwargs": {"enable_thinking": False}}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    started = time.time()

    def send():
        access.sending_to_ai()
        count_request()
        return requests.post(URL, headers={"Authorization": f"Bearer {os.environ.get('NVIDIA_API_KEY')}"}, json=body, timeout=timeout)
    try:
        resp = send()
        if not backup and resp.status_code == 429:     # a busy moment is refused at once and often over a second later (seen 2026-12-29)
            time.sleep(1)
            resp = send()
        resp.raise_for_status()
        data = resp.json()
        content = data["choices"][0]["message"]["content"] or ""
        if not content.strip():
            raise ValueError("empty answer")
        if json_mode:
            json.loads(content)  # not JSON counts as a failure, so the next backup gets a turn
    except (requests.RequestException, KeyError, IndexError, ValueError) as e:
        response = getattr(e, "response", None)
        status = getattr(response, "status_code", None)
        kind = "timeout" if isinstance(e, requests.Timeout) else (status if status in _COOLDOWN_SECONDS else "other")
        cool(model, "busy" if kind == 429 and not backup else kind)
        observability.record("limit", "nvidia_fallback_failed", model=model, status=status,
                             detail={"feature": feature, "error": type(e).__name__, "message": str(e)[:160]})
        raise NvidiaError(f"{model}: {type(e).__name__}") from e
    usage = data.get("usage") or {}
    observability.record("llm", feature, model=model, tokens=usage.get("total_tokens"), duration_ms=(time.time() - started) * 1000,
                         detail={"prompt": usage.get("prompt_tokens"), "completion": usage.get("completion_tokens"), "fallback": backup})
    if backup:
        observability.alert(
            f"nvidia_used:{time.strftime('%Y-%m-%d', time.gmtime())}",
            "The backup AI (NVIDIA) is taking over some work",
            f"Groq could not handle a '{feature}' step, so {model} did. The admin page's 'Backup AI' card shows what has gone through it today.",
        )
    message = SimpleNamespace(content=hidden.show(content), tool_calls=None)
    return SimpleNamespace(choices=[SimpleNamespace(message=message)], usage=SimpleNamespace(**{
        "prompt_tokens": usage.get("prompt_tokens") or 0, "completion_tokens": usage.get("completion_tokens") or 0}))
