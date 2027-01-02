"""What became of a message whose answer got lost on the way.

A phone loses its connection while a note is being read and saved. The server finishes the work all the same, but the phone only
knows that the line went dead: it used to say "network error" about a note that was in fact saved. So every message sent from the
chat or the to-do box carries an id made on the phone, its answer is kept here for a few minutes under that id, and the phone asks
for it as soon as it is back (GET /api/chat/sent/{id}, or the queue of offline changes in api/routers/sync.py).

Kept in memory only: it is somebody's own words, wanted for a few minutes, by one server. After a restart the answer is simply not
known any more, and the phone says so."""

import asyncio
import time
from typing import Optional

KEEP_SECONDS = 10 * 60
MOST = 400                 # answers kept at once, oldest dropped first

_sent: dict = {}           # (user_id, id) -> {"at", "reply": None | ("result" | "error", what was answered), "task"}


def _tidy() -> None:
    now = time.monotonic()
    for key in [k for k, e in _sent.items() if now - e["at"] > KEEP_SECONDS]:
        _sent.pop(key, None)
    while len(_sent) >= MOST:
        _sent.pop(next(iter(_sent)))


def begin(user_id: str, message_id: str) -> dict:
    _tidy()
    entry = _sent[(user_id, message_id)] = {"at": time.monotonic(), "reply": None, "task": None}
    return entry


def stop(user_id: str, message_id: str) -> None:
    """The person pressed Stop: nothing more is done about it, and there is nothing to ask about."""
    entry = _sent.pop((user_id, message_id), None)
    if entry and entry["task"] and not entry["task"].done():
        entry["task"].cancel()


async def reply(user_id: str, message_id: str, wait: float = 0) -> Optional[dict]:
    """{"state": "working"} or {"state": "done", "result"} or {"state": "failed", "detail"}; None when nothing is known of it."""
    until = time.monotonic() + wait
    while True:
        entry = _sent.get((user_id, message_id))
        if not entry:
            return None
        if entry["reply"]:
            kind, what = entry["reply"]
            return {"state": "done", "result": what} if kind == "result" else {"state": "failed", "detail": what.get("detail")}
        if entry["task"] and entry["task"].done():        # it ended without an answer: nothing can be said about it
            return None
        if time.monotonic() >= until:
            return {"state": "working"}
        await asyncio.sleep(0.25)
