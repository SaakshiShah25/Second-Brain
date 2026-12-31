"""Nobody and nothing sees more than it was let into: the shared check (access.py), and connected apps (connections.py).

The made-up account has a Work space (open), a Family space (closed) and things in no space (closed). Every row in a closed place
carries the word LANTERN. Then everything that reads is tried from inside the limits, and that word must never come out.
Run: python -m pytest tests/test_access.py"""

import ast
import asyncio
import contextvars
import inspect
import json
import re
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

import access
import connections
import db
import mcp_server
import mcp_tools
import observability
import search_index
from test_people import U, world  # noqa: F401 - the fixture

ROOT = Path(__file__).resolve().parent.parent
SECRET = "LANTERN"
SOON = (date.today() + timedelta(days=2)).isoformat()
TODAY = date.today().isoformat()


@pytest.fixture
def house(world, monkeypatch):  # noqa: F811
    for seen in ("_jobs_seen", "_boards_seen", "_documents_seen", "_links_seen", "_billing_seen", "_meetings_seen", "_connections_seen"):
        monkeypatch.setitem(getattr(db, seen), "ok", True)
    monkeypatch.setattr(db, "get_first_name", lambda uid: "Asha")
    monkeypatch.setattr(search_index, "enqueue", lambda *a, **k: None)
    monkeypatch.setattr(search_index.embeddings, "compute_embedding", lambda *a, **k: None)
    monkeypatch.setattr(search_index.embeddings, "compute_embeddings", lambda texts, *a, **k: [None] * len(texts))
    monkeypatch.setattr(search_index.embeddings, "rerank", lambda *a, **k: None)
    connections._known.clear()
    h = SimpleNamespace(store=world)
    h.work = next(i["id"] for i in db.get_initiatives(U) if i["name"] == "Work")      # a new account starts with Personal and Work
    h.family = db.create_initiative(U, "Family")["id"]
    h.priya, h.neha, h.zoya = (db.create_person(U, *x)["id"] for x in (("Priya Nair", f"{SECRET} cousin"), (f"Neha {SECRET}", "Sister"), (f"Zoya {SECRET}", "")))

    def everything_in(space, mark):
        note = db.create_interaction(U, raw_text=f"Priya talked about the {mark} plan", summary=f"{mark} plan with Priya", date=TODAY, initiative_id=space, decisions=[f"{mark} decided"])
        task = db.create_task(U, note, f"Send the {mark} quote", due_date=SOON, initiative_id=space, detail=f"{mark} detail")
        lst = db.create_list(U, f"{mark} films", initiative_id=space)["id"]
        item = db.create_task(U, None, f"{mark} film", list_id=lst, initiative_id=space, link={"url": f"https://example.com/{mark}", "kind": "watch", "minutes": 10, "by": mark})
        db.link_notes(U, h.priya, [note])
        db.link_tasks(U, h.priya, [task])
        db.add_fact(U, h.priya, "likes", f"{mark} tea", source_type="interaction", source_id=note, observed_on=TODAY)
        doc = db.create_document(U, title=f"{mark} passport", category="Identity", file_name=f"{mark}.pdf", mime_type="application/pdf", size_bytes=5, storage_path=f"x/{mark}",
                                 initiative_id=space, expiry_date=SOON, tags=[mark], owner=mark, extracted_text=mark, doc_type="passport")["id"]
        meeting = db.create_meeting(U, client_id=f"c-{mark}", started_at=f"{TODAY}T10:00:00+00:00", local_date=TODAY, place=mark, initiative_id=space, who={"ids": [h.priya], "names": [mark]})["id"]
        db.update_meeting(U, meeting, status="ready", title=f"{mark} meeting", card={"title": mark, "summary": f"{mark} summary", "decisions": [], "mine": [], "theirs": [], "unclear": [],
                                                                                    "learned": [], "present": []})
        db.add_meeting_piece(U, meeting, 0, 60, f"{mark} words")
        widget = db.add_widgets(U, space, [{"kind": "tracker", "title": f"{mark} card", "settings": {"unit": mark}, "position": 0}])[0]["id"]
        db.add_item_log(U, widget, [mark], TODAY)
        return SimpleNamespace(note=note, task=task, list=lst, item=item, doc=doc, meeting=meeting, widget=widget)

    h.everything_in = everything_in
    h.open, h.shut, h.loose = everything_in(h.work, "Copper"), everything_in(h.family, SECRET), everything_in(None, SECRET)
    db.link_notes(U, h.neha, [h.shut.note])
    db.add_fact(U, h.priya, "likes", f"{SECRET} by hand")                         # typed in on her page: no note, so no space
    h.moved = db.create_task(U, h.shut.note, "Copper, moved here", initiative_id=h.work)      # a to-do from a Family note, moved to Work
    db.add_bundle(U, f"{SECRET} papers", [SECRET])
    db.add_pending(U, "ask", SECRET, "{}")
    search_index._write(U, search_index._build(U))
    h.only_work = access.Pass(spaces=access.spaces_of([h.work], others=False), write=True, documents=True)
    observability._recent.clear()
    yield h
    wrong = [e for e in observability.recent_events() if e["kind"] == "error"]
    observability._recent.clear()
    assert not wrong, "an error on the way could hide a leak"


# ---------------------------------------------------------------- everything db.py can read

def _reads():
    """Every function of db.py that reads for one user and gives something back."""
    return [f for n, f in vars(db).items() if inspect.isfunction(f) and f.__module__ == "db" and re.match(r"(?:get|match|find|existing|list)_", n)
            and next(iter(inspect.signature(f).parameters), "") == "user_id"]


# Not content, or the person's own account: never handed to anyone else.
NOT_CONTENT = {"get_user_preference", "get_mcp_revoked_at", "get_user_email", "get_first_name", "get_subscription", "get_usage_count", "get_billing_subscriptions",
               "get_push_subscriptions", "get_push_prefs", "get_last_activity_day", "get_last_feedback", "get_seat_claim", "get_connection", "get_connections", "get_connection_log",
               "get_google_grants", "get_google_grant", "get_inbound_address", "get_private_spaces",
               "get_email_pref", "get_email_prefs", "get_confirmed_email", "claim_email", "release_email"}


def _tries(h, fn):
    ids = [i for part in (h.shut, h.loose, h.open) for i in (part.note, part.task, part.list, part.item, part.doc, part.meeting, part.widget)] + [h.priya, h.neha, h.zoya, h.family]
    every = {"ids": [ids], "interaction_ids": [ids], "note_ids": [ids], "widget_ids": [ids], "since": ["2000-01-01"], "today": ["2030-01-01"], "table": ["interaction", "task", "person", "meeting"],
             "name": [f"{SECRET} films", "Family", "Work"], "client_id": [f"c-{SECRET}"], "query_embedding": [[0.0]]}
    needed = [p for p in list(inspect.signature(fn).parameters.values())[1:] if p.default is inspect.Parameter.empty]
    sets = [[]]
    for p in needed:
        values = every.get(p.name) or (ids if p.name.endswith("_id") else None)
        assert values, f"{fn.__name__}({p.name}): tell this test what to try"
        sets = [s + [v] for s in sets for v in values]
    return sets


def test_no_function_that_reads_gives_away_a_closed_space(house):
    seen = 0
    for fn in _reads():
        if fn.__name__ in NOT_CONTENT:
            continue
        for args in _tries(house, fn):
            with access.using(house.only_work):
                try:
                    out = fn(U, *args)
                except Exception:  # noqa: BLE001 - refusing, or "not there", is a fine answer
                    continue
            assert SECRET not in json.dumps(out, default=str, ensure_ascii=False), f"{fn.__name__}{args}"
            seen += 1
    assert seen > 100          # it really did try


def test_what_is_open_is_still_there(house):
    with access.using(house.only_work):
        assert [n["id"] for n in db.get_all_interactions(U)] == [house.open.note]
        assert {t["id"] for t in db.get_all_tasks_with_context(U)} == {house.open.task, house.open.item, house.moved}
        assert [p["name"] for p in db.get_people(U)] == ["Priya Nair"] and [f["value"] for f in db.get_facts(U)] == ["Copper tea"]
        assert [d["id"] for d in db.get_documents(U)] == [house.open.doc] and [i["name"] for i in db.get_initiatives(U)] == ["Work"]
        assert db.get_meeting_pieces(U, house.open.meeting) and not db.get_meeting_pieces(U, house.shut.meeting)
    assert len(db.get_all_interactions(U)) == 3 and len(db.get_people(U)) == 3          # and outside the limits, everything


def test_things_in_no_space_are_their_own_choice(house):
    with access.using(access.Pass(spaces=access.spaces_of([], others=True))):
        assert [n["id"] for n in db.get_all_interactions(U)] == [house.loose.note]
        assert {p["name"] for p in db.get_people(U)} == {"Priya Nair", f"Zoya {SECRET}"}        # Zoya is in no note at all
    with access.using(access.Pass(spaces=access.spaces_of([house.work], others=True))):
        assert {n["id"] for n in db.get_all_interactions(U)} == {house.loose.note, house.open.note}
    with access.using(access.Pass(spaces=frozenset())):
        assert db.get_all_interactions(U) == [] and db.get_initiatives(U) == [] and db.get_people(U) == []


def test_documents_have_their_own_switch(house):
    with access.using(access.Pass(documents=False)):
        assert db.get_documents(U) == [] and db.get_document(U, house.open.doc) is None
        assert "document" not in {c["kind"] for c in db.get_search_chunks(U)}
        with pytest.raises(access.Refused):
            db._db().storage


def test_nothing_can_be_changed_outside_or_when_only_reading(house):
    before = json.dumps(house.store.tables, default=str, sort_keys=True)
    with access.using(house.only_work):
        for change in (lambda: db.create_interaction(U, raw_text="x", initiative_id=house.family), lambda: db.create_interaction(U, raw_text="x"),
                       lambda: db.update_task_fields(U, house.open.task, initiative_id=house.family), lambda: db.create_person(U, "New"), lambda: db.delete_person(U, house.neha),
                       lambda: db.add_fact(U, house.priya, "likes", "x"), lambda: db.update_initiative(U, house.work, name="x"), lambda: db.create_initiative(U, "x")):
            with pytest.raises(access.Refused):
                change()
        db.update_task_fields(U, house.shut.task, description="x")         # not found is not changed
        db.delete_task(U, house.loose.task)
        db.delete_document(U, house.shut.doc)
        db.delete_meeting(U, house.shut.meeting)
    with access.using(access.Pass(write=False)):
        for change in (lambda: db.delete_task(U, house.open.task), lambda: db.create_task(U, None, "x"), lambda: db.update_document(U, house.open.doc, title="x")):
            with pytest.raises(access.Refused):
                change()
    assert json.dumps(house.store.tables, default=str, sort_keys=True) == before


# ---------------------------------------------------------------- built so that it stays that way

def test_every_table_is_accounted_for():
    tables = set(re.findall(r'\.table\(\s*"(\w+)"', (ROOT / "db.py").read_text())) - {"initiative", "user_key"}     # the keys: not to be had through the check at all
    assert tables <= access.SPACED | access.DERIVED | access.PLAIN | {"feedback"}, "decide in access.py who may see this table"
    with access.using(access.Pass(spaces=frozenset())), pytest.raises(access.Refused):
        access.guard(object()).table("a_table_nobody_thought_about")


def test_only_these_functions_go_round_the_check():
    may = {"_db", "get_client", "get_people", "get_facts", "_all_links", "get_item_logs", "get_meeting_pieces", "get_connection", "get_connections", "save_connection", "update_connection",
           "add_connection_log", "get_connection_log", "prune_connection_log", "_part_closed", "_signed", "get_private_spaces", "key_for", "find_key", "facts_v2_supported", "_supported"}
    for node in ast.parse((ROOT / "db.py").read_text()).body:
        if isinstance(node, ast.FunctionDef) and not node.name.endswith("_supported") and node.name not in may:
            assert "get_client()" not in ast.unparse(node) if hasattr(ast, "unparse") else True, node.name
    for file in [*ROOT.glob("*.py"), *(ROOT / "api").rglob("*.py")]:
        for line in file.read_text().splitlines():
            if re.search(r"\bdb\.get_client\(\)", line):
                assert re.search(r'\.auth\.|table\("initiative"\)\.select\("id"\)\.limit\(1\)', line) or file.name == "access.py", f"{file.name}: {line.strip()}"
            if "ThreadPoolExecutor(" in line and file.name != "access.py":
                assert file.name == "meetings.py", f"{file.name}: use access.Pool, or the limits are lost in the other threads"


def test_work_in_other_threads_keeps_the_limits(house):
    with access.using(house.only_work), access.Pool(max_workers=4) as pool:
        assert all(len(rows) == 1 for rows in pool.map(lambda _: db.get_all_interactions(U), range(12)))
    assert contextvars.copy_context().run(access.current) == access.EVERYTHING


# ---------------------------------------------------------------- connected apps

def _connect(house, **choice):
    connections.allow(U, "client-1", "Claude", "claude.ai", {"spaces": [house.work], **choice})
    claims = {"sub": U, "client_id": "client-1", "iat": 4102444800}
    return connections.for_token(claims), claims


def _use(_house, row, tool, **args):
    out = asyncio.run(mcp_server.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": args}}, U, row))["result"]
    return out, json.dumps(out, ensure_ascii=False, default=str)


READS = {"show_today": [{}], "list_tasks": [{}, {"status": "all"}, {"space": "Family"}, {"space": "Others"}, {"query": SECRET.lower()}, {"list": f"{SECRET} films"}], "list_spaces": [{}],
         "open_space": [{"space": "Work"}, {"space": "Family"}, {"space": "Others"}], "list_notes": [{}, {"space": "Family"}, {"space": "Others"}, {"query": "priya"}],
         "get_my_context": [{}], "list_people": [{}, {"query": "neha"}], "show_person": [{"person": "Priya"}, {"person": "Neha"}, {"person": "Zoya"}], "list_documents": [{}, {"query": "passport"}],
         "list_meetings": [{}], "what_to_watch": [{}, {"minutes": 60}], "show_task": [], "show_meeting": [], "ask_confia": []}


def test_every_tool_that_reads_keeps_a_closed_space_closed(house, monkeypatch):
    row, _ = _connect(house, documents=True, can_write=True)
    assert set(READS) == {n for n, t in mcp_tools.TOOLS.items() if t[3]["readOnlyHint"]}, "a new reading tool: try it here"
    for part in (house.shut, house.loose, house.open):
        READS["show_task"].append({"task_id": part.task})
        READS["show_meeting"].append({"meeting_id": part.meeting})
    answered = 0
    for name, tries in READS.items():
        for args in tries:
            out, text = _use(house, row, name, **args)
            assert "went wrong" not in text, (name, args)
            asked = json.dumps(args)
            assert SECRET not in text or (SECRET in asked and out["isError"]), (name, args, text[:300])
            answered += "Copper" in text
    assert answered >= 12          # what is open does come out
    _, text = _use(house, row, "show_person", person="Priya")
    assert "Copper tea" in text and "cousin" not in text


def test_a_question_is_answered_from_the_open_spaces_only(house, monkeypatch, capsys):
    """The whole answering path runs; what is caught is everything that would have gone to the AI."""
    import agent
    import llm_chain
    import moderation

    sent = []

    def complete(task, chain, messages, **k):
        sent.append(json.dumps(messages, default=str, ensure_ascii=False))
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps({"answer": "Copper tea.", "sources": []}), tool_calls=None))])
    monkeypatch.setattr(llm_chain, "complete", complete)
    monkeypatch.setattr(moderation, "check", lambda text: {"safe": True})
    monkeypatch.setattr(mcp_tools, "_stop_if_used_up", lambda *a: None)
    monkeypatch.setattr(mcp_tools.chat_router.ask_router, "_enforce", lambda *a: None)
    agent._answers.clear()
    row, _ = _connect(house, documents=True)
    for question in ("What does Priya like?", "What is the plan with Priya?", "When does my passport expire?", "What should I watch?", "What is due this week?", "Who is Neha?",
                     "Tell me everything about the lantern plan", "What did we decide?", "What did I do this month?", "What happened today?",
                     "How much have I spent on the lantern plan?", "Compare Priya and the lantern plan"):
        _, text = _use(house, row, "ask_confia", question=question)
        assert SECRET not in text, question
    assert "[warn]" not in capsys.readouterr().out           # the agent itself answered, not the fallback
    assert sent and not any(SECRET in x for x in sent) and any("Copper" in x for x in sent)


WRITES = {
    "add_task": [{"description": "x", "space": "Family"}, {"description": "x", "space": "Others"}, {"description": "x", "list": f"{SECRET} films", "space": "Family"}],
    "update_task": lambda p: [{"task_id": p.task, "description": "x"}], "complete_task": lambda p: [{"task_id": p.task}], "delete_task": lambda p: [{"task_id": p.task, "confirm": True}],
    "create_space": [{"name": "x"}], "rename_space": [{"space": "Family", "name": "x"}], "delete_space": [{"space": "Family", "confirm": True}, {"space": "Work", "confirm": True}],
    "create_list": [{"name": "x", "space": "Family"}], "add_list_item": [{"list": f"{SECRET} films", "text": "x", "space": "Family"}], "delete_list": lambda p: [{"list": str(p.list), "confirm": True}],
    "add_note": [{"text": "x", "space": "Family"}], "update_note": lambda p: [{"note_id": p.note, "text": "x"}], "delete_note": lambda p: [{"note_id": p.note, "confirm": True}],
    "capture": [{"text": "x", "space": "Family"}], "save_link": [{"url": "https://example.com/x", "space": "Family"}]}


def test_no_tool_changes_anything_in_a_closed_space(house, monkeypatch):
    import moderation
    monkeypatch.setattr(moderation, "check", lambda text: {"safe": True})
    monkeypatch.setattr(mcp_tools, "_stop_if_used_up", lambda *a: None)
    row, _ = _connect(house, can_write=True)
    assert set(WRITES) == {n for n, t in mcp_tools.TOOLS.items() if not t[3]["readOnlyHint"]}, "a new tool that changes things: try it here"
    def content():
        return json.dumps({k: v for k, v in house.store.tables.items() if k in access.SPACED | access.DERIVED | {"initiative"}}, default=str, sort_keys=True)
    before = content()
    for name, tries in WRITES.items():
        for args in (tries if isinstance(tries, list) else [a for part in (house.shut, house.loose) for a in tries(part)]):
            if args.get("space") == "Others":
                continue                      # nothing is refused by name there: it goes to the one open space instead (next test)
            out, text = _use(house, row, name, **args)
            assert out["isError"], (name, args, text[:200])
            assert content() == before, (name, args)


def test_something_new_lands_in_the_open_space(house):
    row, _ = _connect(house, can_write=True)
    out, _ = _use(house, row, "add_task", description="Call the printer")
    assert not out["isError"] and out["structuredContent"]["task"]["space"] == "Work"
    row, _ = _connect(house, can_write=True, spaces=[house.work, house.family])
    out, text = _use(house, row, "add_task", description="Call the printer")
    assert out["isError"] and "Say which space" in text


def test_reading_only_is_the_default_and_hides_the_other_tools(house):
    row, _ = _connect(house)
    assert (row["can_write"], row["documents"], row["others"], row["all_spaces"]) == (False, False, False, False)
    offered = {t["name"] for t in asyncio.run(mcp_server.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, U, row))["result"]["tools"]}
    assert "show_today" in offered and not offered & {"add_task", "capture", "delete_note", "list_documents"}
    out, text = _use(house, row, "add_task", description="x")
    assert out["isError"] and "may read but not change" in text


def test_a_plan_without_changes_keeps_a_connection_reading(house, monkeypatch):
    row, _ = _connect(house, can_write=True)
    assert connections.view(U, row).write
    monkeypatch.setenv("PLANS_ON", "1")
    monkeypatch.setattr(connections.entitlements, "plan_of", lambda uid: connections.plans.PLANS["free"])
    assert not connections.view(U, row).write


def test_the_log_says_what_was_read_and_from_where(house):
    row, _ = _connect(house, documents=True)
    _use(house, row, "list_notes", query="Priya")
    _use(house, row, "open_space", space="Work")
    _use(house, row, "show_person", person="Priya")
    _use(house, row, "add_task", description="x")
    said = [(r["said"], r["refused"]) for r in reversed(connections.history(U))]
    assert said[0] == ("Read 1 note about “Priya”, from Work", False) and said[1][0].startswith("Opened Work: 1 note") and said[2][0].startswith("Read about Priya Nair: 1 thing remembered")
    assert said[3][1] is True and "only read" in said[3][0]
    assert "Priya" not in json.dumps(house.store.tables["connection_log"])        # and it is encrypted


def test_a_question_that_got_no_answer_is_in_the_log_too(house, monkeypatch):
    row, _ = _connect(house)
    out, text = _use(house, row, "open_space", space="Family")
    line = connections.history(U)[0]
    assert out["isError"] and line["refused"] and "Open" in line["said"] and "Family" in line["said"]
    monkeypatch.setattr(db, "add_connection_log", lambda *a: (_ for _ in ()).throw(RuntimeError("down")))
    out, text = _use(house, row, "open_space", space="Wrk")              # its error would name the spaces there are
    assert out["isError"] and "Work" not in text
    observability._recent.clear()               # this one was on purpose


def test_nothing_goes_out_when_the_log_cannot_be_written(house, monkeypatch):
    row, _ = _connect(house)
    monkeypatch.setattr(db, "add_connection_log", lambda *a: (_ for _ in ()).throw(RuntimeError("down")))
    out, text = _use(house, row, "list_notes")
    assert out["isError"] and "Copper" not in text
    observability._recent.clear()               # this one was on purpose


def test_pause_narrow_and_disconnect(house):
    row, claims = _connect(house)
    assert connections.change(U, row["id"], {"paused": True})
    out, text = _use(house, connections.for_token(claims), "list_notes")
    assert out["isError"] and "paused" in text
    connections.change(U, row["id"], {"paused": False, "spaces": [house.family, 999999]})
    row = connections.for_token(claims)
    assert row["spaces"] == [house.family]                    # someone else's space can't be chosen
    assert connections.disconnect(U, row["id"]) and db.get_connections(U) == []
    old = {**claims, "iat": 1000}
    assert connections.is_revoked(connections.for_token(old), old)
    assert not connections.change("someone-else", row["id"], {"paused": False})


def test_an_app_connected_earlier_keeps_what_it_had_and_can_be_narrowed(house):
    claims = {"sub": U, "client_id": "old-client", "iat": 1000}
    row = connections.for_token(claims, "Claude")
    assert row["all_spaces"] and row["can_write"] and not row["documents"] and [r["id"] for r in db.get_connections(U)] == [row["id"]]


def test_trouble_with_the_database_never_opens_the_door(house, monkeypatch):
    monkeypatch.setattr(db, "get_connection", lambda *a: (_ for _ in ()).throw(RuntimeError("timeout")))
    with pytest.raises(connections.Unavailable):
        connections.for_token({"sub": U, "client_id": "client-9", "iat": 1000})
    with pytest.raises(RuntimeError):
        connections.allow(U, "client-9", "Claude", "claude.ai", None)


@pytest.mark.parametrize("name, off", [("Family", True), ("Health", True), ("Personal", True), ("Money matters", True), ("Work", False), ("Acme project", False)])
def test_sensitive_spaces_start_switched_off(name, off):
    assert connections.sensitive(name) is off



# ---------------------------------------------------------------- one message about two spaces

@pytest.mark.parametrize("tied_by", ["source", "batch"])
def test_the_words_about_a_closed_space_do_not_come_with_an_open_note(house, tied_by):
    """"Copper is agreed. LANTERN is ill." is one message and two notes; the first keeps the whole message."""
    whole = f"Copper is agreed. {SECRET} is ill."
    batch = {"batch": "b1"} if tied_by == "batch" else {}
    first = db.create_interaction(U, raw_text=whole, summary="Copper is agreed", date=TODAY, initiative_id=house.work, extracted_facts=batch)
    db.create_interaction(U, raw_text="" if tied_by == "source" else whole, summary=f"{SECRET} is ill", date=TODAY, initiative_id=house.family, extracted_facts=batch,
                          source_id=first if tied_by == "source" else None)
    db.link_notes(U, house.zoya, [first])                                     # Zoya LANTERN is in the other half
    db.add_fact(U, house.priya, "health", f"{SECRET} fever", source_type="interaction", source_id=first, observed_on=TODAY)
    alone = db.create_interaction(U, raw_text="Copper only", summary="Copper only", date=TODAY, initiative_id=house.work)
    search_index._write(U, search_index._build(U))
    with access.using(house.only_work):
        seen = [db.get_all_interactions(U), db.get_all_interactions_with_context(U), db.get_interactions_by_ids(U, [first, alone]), db.get_search_chunks(U),
                search_index.search(U, "Copper agreed")]
        for rows in seen:
            assert SECRET not in json.dumps(rows, default=str)
            assert "Copper only" in json.dumps(rows, default=str)
            assert "Copper is agreed" in json.dumps(rows, default=str)      # its own part stays
    with access.using(house.only_work):
        assert SECRET not in json.dumps([db.get_people(U), db.get_facts(U), db.get_note_links(U)], default=str)
    assert whole in json.dumps(db.get_all_interactions(U))                    # and the owner still has all of it
    row, _ = _connect(house)
    for tool, args in (("list_notes", {"query": "Copper"}), ("open_space", {"space": "Work"})):
        assert SECRET not in json.dumps(_use(house, row, tool, **args), default=str)
