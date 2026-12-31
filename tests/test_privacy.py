"""Private spaces (privacy.py): nothing in one is ever sent to an AI.

Asha has a Private space, "Diary". Every row in it carries the word OPAL. Everything that leaves for an AI - each request to Groq,
NVIDIA, Cohere and Gemini, and each recording - is written down at the last point before the network, while every route of the app is
used. That word must never be in it.
Run: python -m pytest tests/test_privacy.py"""

import ast
import asyncio
import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import access
import connections
import db
import documents
import embeddings
import llm_budget
import mcp_tools
import observability
import people
import people_brief
import privacy
import requests
import search_index
import voice
from api.auth import get_current_user_id
from api.main import app
from api.rate_limit import limiter
from conftest import every_route
from test_access import house  # noqa: F401 - the fixture
from test_people import U, world  # noqa: F401 - the fixture

ROOT = Path(__file__).resolve().parent.parent
MARK = "OPAL"
REAL = {n: getattr(embeddings, n) for n in ("compute_embedding", "compute_embeddings", "rerank")}
# One answer that passes for whatever was asked: the safety check, note-or-question, extraction, an answer, a summary, a card, a person.
SAYS = {"violation": 0, "safe": True, "intent": "ask", "answer": "It is saved [n1].", "sources": ["n1"], "found": True, "summary": "x", "points": ["x"], "people": [], "kind": "habit",
        "title": "x", "groups": [{"summary": "- x", "follow_ups": []}], "items": [], "facts": []}


@pytest.fixture
def sent(house, monkeypatch):  # noqa: F811
    """`sent.log`: every body that left for an AI. `sent.diary`: the private space, with one of everything in it."""
    log = []

    def write_down(where, body):
        log.append((where, json.dumps(body, default=str, ensure_ascii=False)))

    class Groq:
        def with_options(self, **_):
            return self

        @property
        def chat(self):
            def create(**k):
                write_down("groq", k)
                message = SimpleNamespace(content=json.dumps(SAYS), tool_calls=None)
                resp = SimpleNamespace(choices=[SimpleNamespace(message=message, finish_reason="stop")], usage=None)
                return SimpleNamespace(parse=lambda: resp, headers={})
            return SimpleNamespace(completions=SimpleNamespace(with_raw_response=SimpleNamespace(create=create), create=create))

        @property
        def audio(self):
            def create(**k):
                write_down("groq voice", k)
                return SimpleNamespace(text="call the bank", segments=[])
            return SimpleNamespace(transcriptions=SimpleNamespace(create=create))

    def post(url, json=None, **k):  # noqa: A002
        write_down(url, json)
        n = len((json or {}).get("texts") or [])
        body = {"embeddings": {"float": [[0.1, 0.2]] * n}} if "embed" in url else {"results": [{"index": 0, "relevance_score": 0.9}]} if "rerank" in url else {}
        return SimpleNamespace(status_code=200, headers={}, raise_for_status=lambda: None, json=lambda: body, text="")

    monkeypatch.setattr(llm_budget, "get_client", Groq)
    monkeypatch.setattr(voice, "get_client", Groq)
    monkeypatch.setattr(requests, "post", post)
    for name, fn in REAL.items():
        monkeypatch.setattr(embeddings, name, fn)
    for key in ("GROQ_API_KEY", "COHERE_API_KEY", "NVIDIA_API_KEY", "GEMINI_API_KEY", "DOCUMENT_AI_KEY"):
        monkeypatch.setenv(key, "test")
    monkeypatch.setenv("COHERE_RERANK_DAILY_CAP", "100000")
    for cap in ("DAILY_CAP_QUESTIONS", "DAILY_CAP_NOTES", "DAILY_CAP_VOICE"):
        monkeypatch.setenv(cap, "0")
    monkeypatch.setattr(limiter, "enabled", False)
    db._sharing_seen["ok"] = True
    monkeypatch.setattr(db, "get_user_email", lambda uid: "asha@example.test")
    people_brief._cache.clear()
    stored = {}
    monkeypatch.setattr(documents, "_put", lambda user, path, data: stored.update({path: data}))
    monkeypatch.setattr(documents, "_ensure_bucket", lambda: None)
    monkeypatch.setattr(documents, "bytes_of", lambda doc: b"x")
    monkeypatch.setattr(documents, "remove_objects", lambda paths: None)
    # what the background would do, done at once: that is where text is embedded
    monkeypatch.setattr(search_index, "enqueue", lambda user, kind, ids, prune_after=False: search_index._write(user, search_index._build(user, {kind: {ids} if isinstance(ids, int) else {i for i in ids if i}})) if ids else None)

    h = house
    h.diary = db.create_initiative(U, f"{MARK} diary")["id"]
    db.update_initiative(U, h.diary, privacy="private")
    h.own = h.everything_in(h.diary, MARK)
    h.moved_out = db.create_task(U, h.own.note, "Copper, moved out of it", initiative_id=h.work)       # a to-do that came from a private note
    db.link_tasks(U, h.priya, [h.moved_out])
    db.create_list(U, "Groceries", initiative_id=h.diary)
    search_index._write(U, search_index._build(U))
    h.log = log
    app.dependency_overrides[get_current_user_id] = lambda: U
    h.app = TestClient(app, raise_server_exceptions=False)
    yield h
    app.dependency_overrides.clear()
    # Made-up numbers and a made-up database fail in these ways; anything else could hide a leak and is left for `house` to complain about.
    known = ("no single row", "has no attribute 'auth'", "'str' object has no attribute 'get'")
    for e in [e for e in observability._recent if any(k in json.dumps(e, default=str) for k in known)]:
        observability._recent.remove(e)


def leaks(h):
    return [(where, body[max(0, body.index(MARK) - 120):body.index(MARK) + 60]) for where, body in h.log if MARK in body]


def chunks(h, space):
    return [c for c in h.store.tables["search_chunk"] if c.get("initiative_id") == space]


# ---------------------------------------------------------------- the proof

def test_nothing_from_a_private_space_leaves_for_an_ai_whatever_is_done_in_the_app(sent):
    h, tried = sent, 0
    assert h.log and not leaks(h)                                    # the index of everything was built: the open spaces were sent, this was not
    numbers = sorted({r["id"] for t in access.SPACED | access.DERIVED | {"initiative", "person"} for r in h.store.tables.get(t, []) if isinstance(r.get("id"), int)})
    skip = ("/api/admin", "/api/billing", "/api/account", "/api/push", "/api/google", "/api/inbound", "/api/whatsapp", "/api/launch")
    for method, path in every_route(app):
        if method == "DELETE" or path.startswith(skip):                                                          # (deleting has its own test)
            continue
        slots = [p for p in path.split("/") if p.startswith("{")]
        for n in numbers if slots else [0]:
            url = path
            for slot in slots:
                url = url.replace(slot, str(h.diary if slot == "{space_id}" and len(slots) > 1 else n), 1)
            body = {"text": "What did Priya say about the plan?", "query": "What did Priya say about the plan?", "question": "What did Priya say about the plan?", "name": "x", "description": "call mom",
                    "initiative_id": h.diary, "space_id": h.diary, "raw_text": "Priya likes tea", "summary": "Priya likes tea", "ids": numbers[:30], "value": "Likes tea", "title": "x"}
            if path == "/api/initiatives/{initiative_id}":
                body.pop("name")
            h.app.request(method, url, **({} if method == "GET" else {"json": body}))
            tried += 1
    assert tried > 500 and not leaks(h)


@pytest.mark.parametrize("url", ["/api/chat", "/api/chat/stream"])
def test_questions_and_notes_on_home_never_bring_it_along(sent, url):
    h = sent
    for text in ("What did Priya say about the plan?", "Tell me about Priya", "What do I need to do this week?", "Summarise everything", "Which spaces do I have?", "Compare all my plans and quotes",
                 "Met Priya, she wants the plan by Friday", "Watch Dune and buy milk, and note that the plan is late"):
        before = len(h.log)
        assert h.app.post(url, json={"text": text, "history": []}).status_code == 200
        assert len(h.log) > before or "week" in text, text           # the AI really was asked
    for path, body in ((f"/api/people/{h.priya}/brief", {}), (f"/api/people/{h.priya}/ask", {"question": "What did we plan?"}), ("/api/ask", {"query": "What is the plan?"}), ("/api/capture", {"raw_text": "The plan is late"})):
        before = len(h.log)
        assert h.app.post(path, json=body).status_code == 200 and len(h.log) > before, path
    assert not leaks(h)


def test_no_kind_of_question_and_no_second_look_brings_it_along(sent, monkeypatch, capsys):
    """Answering the newer way (lookups.py): a whole period, a comparison, a total, a follow-up; and a writer that asks for the private word."""
    h = sent
    monkeypatch.setitem(SAYS, "answered", False)
    monkeypatch.setitem(SAYS, "missing", "diary plan quote")
    before = [{"role": "user", "content": "Tell me about Priya"}, {"role": "assistant", "content": "She likes tea."}]
    for space in (None, h.work):
        for text in ("What did I do this month?", "What happened today?", "Compare the plan and the quote", "How much have I spent on the plan?", "When did I last meet Priya?", "Catch me up on the plan",
                     "And what did she say about the plan?", "how much was it?"):
            asked = len(h.log)
            assert h.app.post("/api/chat", json={"text": text, "history": before, "initiative_id": space}).status_code == 200
            assert len(h.log) > asked, text
    assert not leaks(h) and "using fixed pipeline" not in capsys.readouterr().out


def test_a_question_whose_words_are_in_a_private_space_says_so_without_the_ai_knowing(sent):
    out = sent.app.post("/api/chat", json={"text": "What did we decide about the plan with Priya?", "history": []}).json()
    assert MARK in json.dumps(out["private_matches"]) and MARK not in out["answer"] and not leaks(sent)
    assert all(x["space_id"] == sent.diary for x in out["private_matches"])


# ---------------------------------------------------------------- adding and asking in one

def test_what_is_added_to_it_is_sorted_by_rules_alone(sent):
    h = sent
    h.log.clear()
    out = h.app.post("/api/chat", json={"text": f"{MARK} felt low today\nCall Dr Rao tomorrow at 5pm\nadd milk to my groceries", "history": [], "initiative_id": h.diary}).json()
    part = out["parts"][0]
    assert out["intent"] == "capture" and out["private"] and part["initiative_id"] == h.diary and part["interaction_id"]
    todo, milk = part["tasks_created"]
    assert (todo["description"], todo["due_time"], todo["list_name"]) == ("Call Dr Rao", "17:00", None) and todo["due_date"]
    assert (milk["description"], milk["list_name"]) == ("Milk", "Groceries")
    assert h.log == []                                                # not even the safety check: no AI at all


@pytest.mark.parametrize("text", [f"@{MARK} diary slept badly", f"{MARK} diary: slept badly", f"add this to my {MARK} diary: slept badly", "add milk to my groceries"])
def test_a_message_on_home_addressed_to_it_goes_there_before_any_ai_sees_it(sent, text):
    sent.log.clear()
    out = sent.app.post("/api/chat", json={"text": text, "history": []}).json()
    assert out["private"] and out["parts"][0]["initiative_id"] == sent.diary and sent.log == []


def test_only_a_message_addressed_to_it_counts(sent):
    db.update_initiative(U, sent.diary, name="Health")
    for text, there in (("Paid for health insurance", False), ("Health insurance is due", False), ("Health: BP was fine", True), ("note this in Health", True), ("Put it under my health space", True),
                        ("health is wealth", False)):
        assert (privacy.space_for(U, text, None) == sent.diary) is there, text
    assert privacy.space_for(U, "Health: BP was fine", sent.work) is None        # another space was picked by hand


def test_asking_in_it_finds_by_words(sent):
    sent.log.clear()
    out = sent.app.post("/api/chat", json={"text": "What did we decide about the plan?", "history": [], "space_id": sent.diary}).json()
    assert MARK in out["answer"] and "no AI reads it" in out["answer"] and out["private"] and sent.log == []
    nothing = sent.app.post("/api/chat", json={"text": "Where is the umbrella?", "history": [], "space_id": sent.diary}).json()
    assert "found nothing" in nothing["answer"] and sent.log == []


def test_an_answer_that_shows_something_private_is_marked_so_the_app_never_sends_it_back(sent):
    """The conversation so far goes to the AI with the next question."""
    def ask(text):
        return sent.app.post("/api/chat", json={"text": text, "history": []}).json()
    week = ask("What do I need to do this week?")
    assert MARK in week["answer"] and week["private"] is True
    db.update_initiative(U, sent.diary, privacy="smart")
    assert "private" not in ask("What do I need to do this week?")


# ---------------------------------------------------------------- the rest of the app

def test_connected_apps_never_see_it_not_even_one_that_sees_everything(sent):
    h = sent
    rows = [None, {"id": "c", "all_spaces": True, "others": True, "can_write": True, "documents": True, "spaces": []}, {"id": "c", "all_spaces": False, "others": True, "can_write": True, "documents": True, "spaces": [h.work, h.diary]}]
    for row in rows:
        seen = connections.view(U, row)
        assert not seen.allows(h.diary) and seen.allows(h.work)
        for tool, args in (("list_spaces", {}), ("list_tasks", {}), ("list_notes", {"query": "plan"}), ("show_today", {}), ("ask_confia", {"question": "What is the plan?"}), ("open_space", {"space": f"{MARK} diary"})):
            with access.using(seen):
                try:
                    out = asyncio.run(mcp_tools.run(tool, U, args, None))
                except mcp_tools.ToolError as e:
                    out = str(e).replace(args.get("space", "-"), "")
            assert MARK not in json.dumps(out, default=str), tool
    assert all(MARK not in s["name"] for s in connections.options(U)["spaces"]) and not leaks(h)


def test_files_meetings_and_edits_in_it_are_not_read(sent):
    h = sent
    h.log.clear()
    doc = documents.add(U, f"{MARK} results".encode(), "text/plain", f"{MARK}.txt", "", locked=False, space_id=h.diary)
    assert doc["initiative_id"] == h.diary
    h.app.patch(f"/api/notes/{h.own.note}", json={"raw_text": f"Priya loves {MARK} tea and moved to Pune"})
    assert h.app.post("/api/boards/describe", json={"text": f"something about {MARK}", "space_id": h.diary}).status_code == 422
    assert not leaks(h)
    import meetings
    assert meetings.begin(U, "0" * 36, meetings.started(""), "2026-12-28", "", [], [], h.diary)["initiative_id"] is None


def test_no_recording_for_it_is_listened_to(sent):
    sent.log.clear()
    said = {"file": ("r.webm", b"sound", "audio/webm")}
    assert sent.app.post("/api/transcribe", files=said, data={"space_id": str(sent.diary)}).status_code == 400 and sent.log == []
    assert sent.app.post("/api/transcribe", files=said, data={"space_id": str(sent.work)}).status_code == 200 and sent.log


def test_making_a_space_private_drops_what_an_ai_made_of_it(sent):
    h = sent
    assert all(c["embedding"] for c in chunks(h, h.work)) and chunks(h, h.diary) and not any(c["embedding"] for c in chunks(h, h.diary))
    h.log.clear()
    assert h.app.patch(f"/api/initiatives/{h.work}", json={"privacy": "private"}).json()["privacy"] == "private"
    assert chunks(h, h.work) and not any(c["embedding"] for c in chunks(h, h.work))
    assert not any("Copper" in body for _w, body in h.log)
    h.app.patch(f"/api/initiatives/{h.work}", json={"privacy": "smart"})
    assert all(c["embedding"] for c in chunks(h, h.work))


def test_deleting_one_asks_what_happens_to_what_is_in_it(sent):
    h = sent
    h.log.clear()
    assert h.app.delete(f"/api/initiatives/{h.diary}").status_code == 409 and db.get_initiative(U, h.diary)
    assert "Spaces page" in h.app.post("/api/chat", json={"text": f"delete the space {MARK} diary", "history": [], "space_id": h.diary}).json()["answer"]
    assert h.app.delete(f"/api/initiatives/{h.diary}?contents=delete").status_code == 200
    left = [r for t in access.SPACED | {"initiative"} for r in h.store.tables.get(t, []) if t != "search_chunk" and (r.get("initiative_id") == h.diary or r["id"] == h.diary)]
    assert left == [] and not leaks(h)
    assert db.get_interactions_by_ids(U, [h.open.note])                # nothing else went


# ---------------------------------------------------------------- the second lock

def test_every_function_that_talks_to_an_ai_has_the_lock():
    """Found by what it does, so a new one can't be forgotten."""
    talks = re.compile(r"chat\.completions|audio\.transcriptions|requests\.post\((?:\s*)(?:EMBED_URL|RERANK_URL|GEMINI_URL|gemini_client\.GEMINI_URL|URL\b)")
    found = []
    for file in ROOT.glob("*.py"):
        source = file.read_text()
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, ast.FunctionDef):
                body = ast.get_source_segment(source, node)
                doc = ast.get_docstring(node, clean=False) or ""
                if talks.search(body.replace(doc, "")):
                    found.append(f"{file.name}:{node.name}")
                    assert "access.sending_to_ai()" in body or "access.ai_closed()" in body, f"{file.name}: {node.name}"
    assert len(found) >= 8, found


def test_the_lock_holds(sent):
    sent.log.clear()
    with access.no_ai():
        for attempt in (lambda: llm_budget.chat("m", messages=[]), lambda: voice.transcribe_audio(b"x"), lambda: people._read("Priya") and None or llm_budget.chat("m")):
            with pytest.raises(access.Refused):
                attempt()
        assert embeddings.compute_embedding("x") is None and embeddings.compute_embeddings(["x"]) == [None] and embeddings.rerank("x", ["a"] * 5, 3) == []
    assert sent.log == []


def test_when_the_database_cannot_say_nothing_is_assumed_open(sent, monkeypatch):
    class Down:
        def table(self, *_):
            raise ConnectionError("no answer")
    monkeypatch.setattr(db, "get_client", lambda: Down())
    with pytest.raises(ConnectionError):
        privacy.view(U)
