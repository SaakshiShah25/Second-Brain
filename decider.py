"""
decider.py - A small AI that only picks from options it is given (Perplexity's decider, on NVIDIA's free endpoint).

It can't write or pull out a name or a date. It answers "is this a note, a question or unsafe?", "is this sentence a to-do?" with
one of the options and how sure it is. One call holds any number of questions, but the message is counted once for EVERY question,
so a long note gets exactly one (gate.py).

Shares NVIDIA's key, on/off switch, requests-a-minute limit and cooldown with nvidia_client.py.
"""

import os
import time
from typing import NamedTuple, Optional

import requests

import access
import names_hidden
import nvidia_client
import observability

URL = "https://integrate.api.nvidia.com/v1/systemone"
MODEL = "perplexity-ai/pplx-decider-v1.3"
TIMEOUT_SECONDS = 6


class Pick(NamedTuple):
    choice: str
    confidence: float


def question(instructions: str, options: dict) -> dict:
    return {"type": "choice", "instructions": instructions, "criteria": options}


def ready() -> bool:
    return nvidia_client.ready(MODEL)


def ask(text: str, questions: dict) -> Optional[dict]:
    """{question id: Pick}, or None when there is no usable answer to every question (the caller then does without). A blip is tried
    once more; a refusal (429, 401...) or a timeout is not."""
    access.sending_to_ai()
    hidden = names_hidden.Hidden()
    body = {"model": MODEL, "state": hidden.hide(text), "questions": hidden.hide(questions)}
    for attempt in (0, 1):
        if not ready():
            return None
        started = time.time()
        nvidia_client.count_request()
        try:
            resp = requests.post(URL, headers={"Authorization": f"Bearer {os.environ.get('NVIDIA_API_KEY')}"}, json=body, timeout=TIMEOUT_SECONDS)
            resp.raise_for_status()
            data = resp.json()
            picks = {}
            for name, asked in questions.items():
                answer = data["answers"][name]
                if answer["choice"] not in asked["criteria"]:
                    raise ValueError("not one of the options")
                picks[name] = Pick(answer["choice"], float(answer.get("confidence") or 0))
        except (requests.RequestException, KeyError, TypeError, ValueError) as e:
            status = getattr(getattr(e, "response", None), "status_code", None)
            observability.record("limit", "nvidia_fallback_failed", model=MODEL, status=status, detail={"feature": "decider", "error": type(e).__name__})
            slow = isinstance(e, requests.Timeout)
            if attempt or slow or (status is not None and status < 500):
                nvidia_client.cool(MODEL, "timeout" if slow else status if status is not None else "other")
                return None
            continue
        usage = data.get("usage") or {}
        read, wrote = usage.get("input_tokens") or 0, usage.get("output_tokens") or 0      # it writes one token for each question
        observability.record("llm", "decider", model=MODEL, tokens=read + wrote, duration_ms=(time.time() - started) * 1000,
                             detail={"prompt": read, "completion": wrote})
        return picks
    return None
