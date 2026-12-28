"""A phone that lost its connection while a note was being saved is told what became of it (sent.py)."""

import asyncio
import json

import pytest

import sent
from api.routers import chat, sync as sync_route
from api.schemas import ChatRequest

U, ID = "asha", "0c9f3a52-1111-4222-8333-444455556666"
SAVED = {"intent": "capture", "status": "saved", "parts": []}


@pytest.fixture(autouse=True)
def nothing_kept():
    sent._sent.clear()
    yield
    sent._sent.clear()


class Phone:
    """Its connection is gone the moment it is looked at."""
    async def is_disconnected(self):
        return True


def pipeline(monkeypatch, work):
    async def run(body, request, user_id, queue):
        await work(body, request, queue)
    monkeypatch.setattr(chat, "_run_chat_pipeline", run)


async def _drop(body):
    """Reads the first line of the answer, then the connection is gone."""
    stream = chat._chat_stream_body(body, Phone(), U)
    first = await stream.__anext__()
    await stream.aclose()
    return first


def test_the_work_is_finished_and_the_answer_is_there_to_ask_for(monkeypatch):
    async def work(_body, request, queue):
        await queue.put(("stage", "extracting"))
        await asyncio.sleep(0.05)
        assert not await request.is_disconnected()          # a dropped line is not Stop
        await queue.put(("result", SAVED))
    pipeline(monkeypatch, work)

    async def go():
        assert "extracting" in await _drop(ChatRequest(text="Met Priya", id=ID))
        assert (await sent.reply(U, ID))["state"] == "working"
        return await chat.what_became_of_it(ID, user_id=U), await chat.what_became_of_it(ID, user_id="rohan")
    mine, theirs = asyncio.run(go())
    assert mine == {"state": "done", "result": SAVED} and theirs == {"state": "unknown"}


def test_stop_ends_it_and_so_does_leaving_without_an_id(monkeypatch):
    saved = []

    async def work(_body, _request, queue):
        await queue.put(("stage", "extracting"))
        await asyncio.sleep(0.05)
        saved.append(1)
    pipeline(monkeypatch, work)

    async def go():
        await _drop(ChatRequest(text="Met Priya", id=ID))
        await chat.stop_it(ID, user_id=U)
        await _drop(ChatRequest(text="Met Priya"))
        await asyncio.sleep(0.1)
        return await sent.reply(U, ID)
    assert asyncio.run(go()) is None and saved == []


def test_a_quiet_line_is_kept_open(monkeypatch):
    monkeypatch.setattr(chat, "QUIET_SECONDS", 0.02)

    async def work(_body, _request, queue):
        await asyncio.sleep(0.05)
        await queue.put(("result", SAVED))
    pipeline(monkeypatch, work)

    async def go():
        return [part async for part in chat._chat_stream_body(ChatRequest(text="x", id=ID), Phone(), U)]
    parts = asyncio.run(go())
    assert parts[0].startswith(":") and json.loads(parts[-1].split("data: ")[1]) == SAVED


def test_sent_again_from_the_phones_queue_it_is_not_saved_twice(monkeypatch):
    claims, done = [], []
    monkeypatch.setattr(sync_route.db, "offline_supported", lambda: True)
    monkeypatch.setattr(sync_route.sync, "claim", lambda *a: claims.append(a) or {"state": "new"})
    monkeypatch.setattr(sync_route.db, "finish_sync_op", lambda *a: done.append(a))

    async def never(*_a, **_k):
        raise AssertionError("it was already saved")
    monkeypatch.setattr(sync_route.chat, "chat", never)
    sent.begin(U, ID)["reply"] = ("result", SAVED)
    out = asyncio.run(sync_route.send_message(sync_route.Message(id=ID, message=ChatRequest(text="Met Priya")), None, user_id=U))
    assert out == {"status": "done", "result": SAVED} and claims and done


def test_what_failed_the_first_time_is_tried_again(monkeypatch):
    monkeypatch.setattr(sync_route.db, "offline_supported", lambda: True)
    monkeypatch.setattr(sync_route.sync, "claim", lambda *a: {"state": "new"})
    monkeypatch.setattr(sync_route.db, "finish_sync_op", lambda *a: None)

    async def works(*_a, **_k):
        return SAVED
    monkeypatch.setattr(sync_route.chat, "chat", works)
    sent.begin(U, ID)["reply"] = ("error", {"detail": "x"})
    out = asyncio.run(sync_route.send_message(sync_route.Message(id=ID, message=ChatRequest(text="Met Priya")), None, user_id=U))
    assert out == {"status": "done", "result": SAVED}


def test_answers_are_forgotten_after_a_while(monkeypatch):
    sent.begin(U, ID)["at"] -= sent.KEEP_SECONDS + 1
    sent.begin(U, "0c9f3a52-1111-4222-8333-444455557777")
    assert (U, ID) not in sent._sent
    monkeypatch.setattr(sent, "MOST", 3)
    for n in range(6):
        sent.begin(U, f"0c9f3a52-1111-4222-8333-44445555000{n}")
    assert len(sent._sent) <= 3


def test_no_route_answers_with_a_developers_note():
    """Somebody using the app reads these: no script names, no field names."""
    import re
    from pathlib import Path
    for path in Path("api/routers").glob("*.py"):
        if path.name in ("admin.py", "mcp_oauth.py", "whatsapp.py", "billing.py", "google.py"):      # read by whoever runs it, or by other programs
            continue
        for text in re.findall(r'HTTPException\(\d+,\s*f?"([^"]+)"', path.read_text()):
            assert not re.search(r"\.sql|scripts/|Supabase|SQL", text), (path.name, text)
