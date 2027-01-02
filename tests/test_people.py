"""People: who a note involves (people.py), how it is saved, answered and tidied up. db.py runs for real against an
in-memory database (fake_supabase.py); only the AI models and the embedding service are pretend."""
import json
import time

import pytest
from cryptography.fernet import Fernet

import agent
import crypto_utils
import db
import embeddings
import people
import search_index
from fake_supabase import FakeSupabase

U = "user-1"
TODAY = "2026-12-09"


@pytest.fixture
def world(monkeypatch):
    """An empty account. `world.model` is what the small model will "read" from the next note."""
    import api.routers.capture as cap

    store = FakeSupabase()
    store.model, store.model_calls = [], []
    monkeypatch.setenv("ENCRYPTION_KEY", Fernet.generate_key().decode())
    crypto_utils._fernet.cache_clear()
    monkeypatch.setattr(db, "get_client", lambda: store)
    for flag in ("_people_ok", "_source_links_ok", "_task_extras_ok", "_remind_time_ok", "_facts_v2_ok"):
        monkeypatch.setattr(db, flag, True)
    monkeypatch.setattr(embeddings, "compute_embedding", lambda *a, **k: [0.1])
    monkeypatch.setattr(embeddings, "compute_embeddings", lambda texts, **k: [[0.1] for _ in texts])
    monkeypatch.setattr(embeddings, "rerank", lambda *a, **k: None)
    # index at once instead of on the background thread
    monkeypatch.setattr(search_index, "enqueue", lambda user, kind, ids, prune_after=False: (
        search_index._write(user, search_index._build(user, {kind: set([ids] if isinstance(ids, int) else ids)})) if ids else None,
        search_index.prune(user) if prune_after else None))
    # other tests swap these on the capture module and don't put them back
    monkeypatch.setattr(cap, "db", db)
    monkeypatch.setattr(cap, "search_index", search_index)

    def read(text):
        store.model_calls.append(text)
        return store.model

    monkeypatch.setattr(people, "_read", read)
    yield store
    crypto_utils._fernet.cache_clear()


def capture(world, text, model=(), **extracted):
    """What capture.py does with one note, with the two models' answers given."""
    import api.routers.capture as cap

    world.model = list(model)
    found = people.find(U, text)
    extracted.setdefault("keep_note", True)
    return cap._process_extracted(U, text, extracted, found_people=found)


def person(name, involvement="met", relation=None, facts=()):
    return {"name": name, "involvement": involvement, "relation": relation, "facts": list(facts)}


def fact(value, type_="other", about="self", about_name=None):
    return {"type": type_, "about": about, "about_name": about_name, "value": value}


def rows(world, table):
    return world.tables.get(table, [])


# ---------------------------------------------------------------- names

def P(i, name, **extra):
    return {"id": i, "name": name, "aliases": [], "relation": "", "role": "", "company": "", **extra}


def test_similar_spellings_are_never_the_same_person():
    assert people.match("Riya", [P(1, "Priya")]) == ("none", [])
    assert people.match("Rohan", [P(1, "Rohit Shah")]) == ("none", [])


def test_a_first_name_finds_the_one_person_and_asks_between_two():
    shah, mehta = P(1, "Priya Shah", company="Acme"), P(2, "Priya Mehta", relation="Cousin")
    assert people.match("Priya", [shah]) == ("one", [shah])
    assert people.match("Priya", [shah, mehta])[0] == "many"
    assert people.match("Priya", [shah, mehta], "Priya from Acme called") == ("one", [shah])
    assert people.match("Priya Mehta", [shah, mehta]) == ("one", [mehta])


def test_a_new_surname_asks_rather_than_assumes():
    assert people.match("Priya Mehta", [P(1, "Priya")]) == ("many", [P(1, "Priya")])
    assert people.match("Priya Mehta", [P(1, "Priya Shah")]) == ("none", [])


def test_respect_words_are_not_part_of_the_name():
    assert people.match("Pratik Bhai", [P(1, "Pratik")])[0] == "one"
    assert people.match("Pratik", [P(1, "Pratik Bhai")])[0] == "one"
    assert people.clean_name("my mom") == "Mom"
    for nobody in ("the team", "my boss", "someone", "HR", "he", "Client 4"):
        assert people.clean_name(nobody) is None, nobody


def test_ordinary_words_are_not_mistaken_for_names():
    known = [P(1, "Mark"), P(2, "May")]
    assert people.known_in_text("Mark the invoice as paid, it may be late", known) == []
    assert people.known_in_text("Had lunch with Mark and May", known) == ["Mark", "May"]


# ---------------------------------------------------------------- when to look at all

def test_notes_with_nobody_in_them_cost_no_model_call():
    for text in ("Buy milk and eggs", "Finish the UAT testing EOD", "Renew the car insurance next Monday",
                 "startup idea: an app for recipes", "Submit the report by Friday"):
        assert not people.might_mention_people(text, []), text
    for text in ("Met Priya today", "call mom tonight", "Rohan will send the sheet", "spoke to arjun about pricing"):
        assert people.might_mention_people(text, []), text


def test_found_with_the_real_model_and_fixed():
    # lower-case voice text with only a pronoun still gets read
    assert people.might_mention_people("rohan from acme was unsure, need to send him a comparison", [])
    text = "Had lunch with my sister Neha. She works at Infosys. Her son Aarav started school. She was excited about our app."
    out = people.clean([
        person("Neha", relation="Sister", facts=[fact("works at Infosys", "role"), fact("excited about our app", "likes")]),
        person("Aarav", "about", facts=[fact("started school")]),
    ], text)
    assert [p["name"] for p in out] == ["Neha"]
    assert [people.fact_text(f) for f in out[0]["facts"]] == ["Works at Infosys", "Child (Aarav): Started school"]


def test_what_the_note_does_not_say_is_dropped():
    text = "Met Priya today. She has two children and works at Acme. She had surgery last month."
    out = people.clean([
        person("Priya Sharma", facts=[fact("Has two children", "family"), fact("Works at Acme", "company"),
                                      fact("Loves golf", "likes"), fact("Had surgery", "other"),
                                      fact("Birthday 3 May", "other")]),
        person("Elon Musk"),
        person("the team"),
    ], text)
    assert [p["name"] for p in out] == ["Priya"]          # no invented surname, nobody who isn't there
    assert [f["value"] for f in out[0]["facts"]] == ["Has two children", "Acme"]


# ---------------------------------------------------------------- saving

def test_meeting_someone_new_adds_them_with_the_note_the_todo_and_the_facts(world):
    out = capture(world, "Met Priya today, she has two children and loved the demo. Send Priya the deck by Friday",
                  [person("Priya", facts=[fact("Has two children", "family")])],
                  summary="- Priya loved the demo", follow_ups=[{"description": "Send Priya the deck", "due_date": "Friday"}])
    who = out["people"]
    assert [(p["name"], p["new"]) for p in who["linked"]] == [("Priya", True)] and not who["ask"] and not who["offer"]
    assert [f["text"] for f in who["linked"][0]["facts"]] == ["Has two children"]
    pid = who["linked"][0]["id"]
    assert db.get_note_links(U, pid) and db.get_task_links(U, pid)
    stored = rows(world, "person_fact")[0]
    assert stored["value"] != "Has two children"              # encrypted at rest
    assert stored["source_id"] == out["parts"][0]["interaction_id"]
    chunk = next(c for c in db.get_search_chunks(U, kinds=["note"]))
    assert "People: Priya" in chunk["text"] and chunk["person_ids"] == [pid]


def test_a_note_about_nobody_is_saved_exactly_as_before(world):
    out = capture(world, "Finish the UAT testing EOD", follow_ups=[{"description": "Finish the UAT testing"}],
                  keep_note=False)
    assert out["people"] is None and world.model_calls == [] and rows(world, "person") == []
    assert len(rows(world, "task")) == 1 and rows(world, "interaction") == []


def test_a_passing_name_in_a_todo_is_offered_not_added(world):
    out = capture(world, "Call Ravi tomorrow", [person("Ravi", "action")], keep_note=False,
                  follow_ups=[{"description": "Call Ravi", "due_date": "tomorrow"}])
    assert rows(world, "person") == [] and [o["name"] for o in out["people"]["offer"]] == ["Ravi"]
    done = people.resolve(U, out["people"]["offer"][0]["pending_id"], "create")
    assert done["person"]["name"] == "Ravi" and db.get_task_links(U, done["person"]["id"])


def test_a_no_is_remembered(world):
    todo = dict(keep_note=False, follow_ups=[{"description": "Call Ravi"}])
    first = capture(world, "Call Ravi", [person("Ravi", "action")], **todo)
    people.resolve(U, first["people"]["offer"][0]["pending_id"], "dismiss")
    assert capture(world, "Call Ravi", [person("Ravi", "action")], **todo)["people"] is None
    assert people.pending(U) == []


def test_two_with_one_name_the_note_is_saved_and_the_question_asked_after(world):
    shah, mehta = people.add_person(U, "Priya Shah"), people.add_person(U, "Priya Mehta")
    out = capture(world, "Priya likes filter coffee", [person("Priya", "about", facts=[fact("Likes filter coffee", "likes")])],
                  summary="- Priya likes filter coffee")
    assert out["parts"][0]["interaction_id"] and rows(world, "person_fact") == []
    ask = out["people"]["ask"][0]
    assert {c["id"] for c in ask["candidates"]} == {shah["id"], mehta["id"]}
    people.resolve(U, ask["pending_id"], "link", mehta["id"])
    assert db.get_note_links(U, mehta["id"]) and not db.get_note_links(U, shah["id"])
    assert [f["value"] for f in db.get_facts(U, mehta["id"])] == ["Likes filter coffee"]
    assert people.pending(U) == []


def test_something_learned_keeps_the_note_even_when_there_is_only_a_todo(world):
    out = capture(world, "Neha is vegetarian, book a table for Neha",
                  [person("Neha", "about", facts=[fact("Is vegetarian", "diet")])], keep_note=False,
                  follow_ups=[{"description": "Book a table for Neha"}])
    assert out["parts"][0]["interaction_id"] and db.get_facts(U)


def test_a_birthday_adds_the_person_and_stays_a_yearly_item(world):
    out = capture(world, "Mom's birthday is 14 March", [person("Mom", "about")], keep_note=False,
                  follow_ups=[{"description": "Mom's birthday", "due_date": "2027-03-14", "repeat": "yearly",
                               "list": "Birthdays"}])
    pid = out["people"]["linked"][0]["id"]
    profile = people.profile(U, pid)
    assert profile["dates"][0]["description"] == "Mom's birthday" and profile["tasks"] == []


def test_a_birthday_said_in_passing_becomes_a_yearly_item_once(world):
    text = "Met Priya, her birthday is 12 March"
    mention = {**person("Priya"), "birthday": {"day": 12, "month": 3}}
    out = capture(world, text, [mention], summary="- Priya's birthday is March 12")
    item = out["parts"][0]["tasks_created"][0]
    assert (item["description"], item["repeat"], item["list_name"]) == ("Priya's birthday", "yearly", "Birthdays")
    assert item["due_date"].endswith("-03-12")
    assert people.profile(U, out["people"]["linked"][0]["id"])["dates"]
    assert people.overview(U)[0]["open_tasks"] == 0   # a birthday is not counted as a to-do
    # when the main model already made the item, nothing is added twice
    anita = {**person("Anita"), "birthday": {"day": 2, "month": 5}}
    again = capture(world, "Met Anita, her birthday is 2 May", [anita], follow_ups=[
        {"description": "Anita's birthday", "due_date": "2027-05-02", "repeat": "yearly", "list": "Birthdays"}])
    assert len(again["parts"][0]["tasks_created"]) == 1
    # and a birthday the person already has saved adds no second reminder at all
    repeat = capture(world, text, [mention], summary="- Priya's birthday is March 12")
    assert repeat["parts"][0]["tasks_created"] == []
    assert len([t for t in db.get_all_tasks_with_context(U) if "Priya" in t["description"]]) == 1


def test_a_birthday_the_note_does_not_give_is_ignored():
    for text, claimed in (("Met Priya today", {"day": 12, "month": 3}),
                          ("Priya's birthday is coming up", {"day": 12, "month": 3}),
                          ("Priya's birthday is 12 March", {"day": 31, "month": 2})):
        assert people.clean([{**person("Priya"), "birthday": claimed}], text)[0]["birthday"] is None, text


def test_download_my_data_includes_people(world):
    capture(world, "Met Priya, she has two children", [person("Priya", facts=[fact("Has two children")])])
    row = people.export(U)[0]
    assert (row["name"], row["remembered"], len(row["note_ids"])) == ("Priya", ["Has two children"], 1)


def _noted(world):
    """A saved note about Priya with three facts; returns (person id, note id)."""
    text = "Met Priya at Acme. She has two children. She loves filter coffee."
    out = capture(world, text, [person("Priya", facts=[fact("Has two children"), fact("filter coffee", "likes"),
                                                        fact("Acme", "company")])],
                  summary="- Priya works at Acme\n- Priya has two children\n- Priya loves filter coffee")
    return out["people"]["linked"][0]["id"], out["parts"][0]["interaction_id"]


def _edit(world, note_id, model=(), **fields):
    """Edits the note and says how many times the model was asked."""
    from api.routers.notes import update_note
    from api.schemas import InteractionUpdate

    world.model, calls = list(model), len(world.model_calls)
    update_note(note_id, InteractionUpdate(**fields), user_id=U)
    return len(world.model_calls) - calls


def _remembered(person_id):
    return sorted(f["text"] for f in people.profile(U, person_id)["facts"])


def test_editing_a_key_point_changes_what_is_remembered(world):
    priya, note = _noted(world)
    assert _remembered(priya) == ["Has two children", "Likes: Filter coffee", "Works at Acme"]
    calls = _edit(world, note, [person("Priya", facts=[fact("Has three children")])],
                  summary="- Priya works at Acme\n- Priya has three children\n- Priya loves filter coffee")
    assert calls == 1
    assert _remembered(priya) == ["Has three children", "Likes: Filter coffee", "Works at Acme"]


def test_editing_what_was_said_changes_what_is_remembered(world):
    priya, note = _noted(world)
    _edit(world, note, [person("Priya", facts=[fact("Has three children")])],
          raw_text="Met Priya at Acme. She has three children. She loves filter coffee.")
    assert _remembered(priya) == ["Has three children", "Likes: Filter coffee", "Works at Acme"]


def test_removing_a_line_forgets_it_without_asking_the_model(world):
    priya, note = _noted(world)
    calls = _edit(world, note, summary="- Priya has two children\n- Priya loves filter coffee")
    assert calls == 0
    assert _remembered(priya) == ["Has two children", "Likes: Filter coffee"]
    assert people.profile(U, priya)["person"]["company"] == ""


def test_other_edits_leave_facts_alone(world):
    priya, note = _noted(world)
    before = _remembered(priya)
    assert _edit(world, note, date="2026-01-02") == 0
    _edit(world, note, summary="- Priya works at Acme\n- Priya has two children\n- Priya loves filter coffee\n- Plan a demo")
    assert _remembered(priya) == before


def test_facts_are_kept_when_the_edit_cannot_be_read(world, monkeypatch):
    priya, note = _noted(world)
    before = _remembered(priya)
    monkeypatch.setattr(people, "_read", lambda text: None)
    _edit(world, note, summary="- Priya works at Acme\n- Priya has three children\n- Priya loves filter coffee")
    assert _remembered(priya) == before


def test_a_person_is_never_offered_as_a_new_space(world):
    out = capture(world, "Met Jeevika, she lives in Pune",
                  [person("Jeevika", facts=[fact("Lives in Pune", "lives_in")])],
                  groups=[{"suggested_initiative": "Jeevika", "summary": "- Jeevika lives in Pune"}])
    assert out["parts"][0]["suggested_initiative"] is None


def test_a_known_person_is_linked_even_if_the_model_misses_them(world):
    arjun = people.add_person(U, "Arjun")
    capture(world, "Pricing discussion with arjun went well", [], summary="- Pricing discussion with Arjun went well")
    assert db.get_note_links(U, arjun["id"])


def test_a_new_job_replaces_the_old_one_and_deleting_that_note_brings_it_back(world):
    capture(world, "Met Rohan, he works at Acme", [person("Rohan", facts=[fact("Acme", "company")])], summary="- x")
    second = capture(world, "Rohan now works at Zenith", [person("Rohan", "about", facts=[fact("Zenith", "company")])],
                     summary="- y")
    pid = db.get_people(U)[0]["id"]
    assert [f["value"] for f in db.get_facts(U, pid)] == ["Zenith"]
    people.forget_notes(U, [second["parts"][0]["interaction_id"]])
    db.delete_interaction(U, second["parts"][0]["interaction_id"])
    assert [f["value"] for f in db.get_facts(U, pid)] == ["Acme"]


def test_adding_a_person_by_hand_finds_what_was_already_written(world):
    capture(world, "Lunch went long", [], summary="- Lunch with Kabir went long")
    kabir = people.add_person(U, "Kabir")
    assert db.get_note_links(U, kabir["id"])


def test_removing_a_person_keeps_every_note_and_todo(world):
    capture(world, "Met Priya. Send Priya the deck", [person("Priya")], summary="- Met Priya",
            follow_ups=[{"description": "Send Priya the deck"}])
    people.remove(U, db.get_people(U)[0]["id"])
    assert len(rows(world, "interaction")) == 1 and len(rows(world, "task")) == 1
    assert rows(world, "person") == [] and rows(world, "task_person") == []
    assert all(c["kind"] != "person" and c["person_ids"] == [] for c in db.get_search_chunks(U))


def test_merging_two_people_moves_everything(world):
    capture(world, "Met Pri, she likes golf", [person("Pri", facts=[fact("Likes golf", "likes")])], summary="- Met Pri")
    priya = people.add_person(U, "Priya")
    pri = next(p for p in db.get_people(U) if p["name"] == "Pri")
    merged = people.merge(U, pri["id"], priya["id"])
    assert merged["aliases"] == ["Pri"] and len(db.get_people(U)) == 1
    assert db.get_note_links(U, priya["id"]) and db.get_facts(U, priya["id"])


def test_nothing_happens_until_the_database_update_is_run(world, monkeypatch):
    monkeypatch.setattr(db, "people_supported", lambda: False)
    out = capture(world, "Met Priya today", [person("Priya")], summary="- Met Priya")
    assert out["people"] is None and world.model_calls == [] and rows(world, "person") == []


def test_a_failure_while_linking_never_loses_the_note(world, monkeypatch):
    monkeypatch.setattr(people, "attach", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    out = capture(world, "Met Priya today", [person("Priya")], summary="- Met Priya")
    assert out["status"] == "saved" and out["people"] is None and len(rows(world, "interaction")) == 1


# ---------------------------------------------------------------- asking

class _Reply:
    def __init__(self, content):
        message = type("M", (), {"content": content, "tool_calls": None})()
        self.choices = [type("C", (), {"message": message})()]


def ask(world, monkeypatch, question, written):
    """The agent with a pretend writer (no planning round). Returns (result, the evidence the writer was given)."""
    seen = {}

    def complete(task, _rungs, messages, **_k):
        seen["prompt"] = messages[-1]["content"]
        return _Reply(json.dumps(written))

    monkeypatch.setattr(db, "get_user_preference", lambda _u: {})
    monkeypatch.setattr(agent.llm_chain, "available", lambda _rung: False)   # no planning round: the obvious calls only
    monkeypatch.setattr(agent.llm_chain, "complete", complete)
    return agent.run(U, question, []), seen["prompt"]


def test_a_question_naming_someone_reads_their_profile_first(world, monkeypatch):
    capture(world, "Met Priya, she has two children. Send Priya the deck",
            [person("Priya", facts=[fact("Has two children", "family")])], summary="- Met Priya",
            follow_ups=[{"description": "Send Priya the deck"}])
    pid = db.get_people(U)[0]["id"]
    out, evidence = ask(world, monkeypatch, "What do I know about Priya?",
                        {"answered": True, "answer": "She has two children.", "sources": [f"person:{pid}"]})
    assert "Has two children" in evidence and "Send Priya the deck" in evidence
    assert out["sources"][0]["kind"] == "person" and out["answer"] == "She has two children."


def test_a_question_about_nobody_gets_no_person_lookup(world, monkeypatch):
    people.add_person(U, "Priya")
    assert [c[0] for c in agent._obvious_calls("what is overdue", db.get_people(U))] == ["search", "list_tasks"]


def test_two_priyas_are_both_shown_to_the_writer(world, monkeypatch):
    people.add_person(U, "Priya Shah"), people.add_person(U, "Priya Mehta")
    _, evidence = ask(world, monkeypatch, "When did I meet Priya?", {"answered": False, "answer": "", "sources": []})
    assert "Priya Shah" in evidence and "Priya Mehta" in evidence


def test_people_tools_are_only_offered_to_someone_with_people():
    names = lambda tools: [t["function"]["name"] for t in tools]  # noqa: E731
    assert "person" not in names(agent._tools(False)) and "person" in names(agent._tools(True))
    assert "person" not in agent.TOOLS[0]["function"]["parameters"]["properties"]   # the shared spec is not changed


def test_tell_me_about_a_saved_person_is_a_question(world):
    import api.routers.chat as chat
    from api.schemas import ChatRequest

    people.add_person(U, "Priya")
    assert chat._route_without_model(ChatRequest(text="Tell me about Priya"), U) == "ask"
    assert chat._route_without_model(ChatRequest(text="Tell me about black holes"), U) is None


# ---------------------------------------------------------------- the People screen's API

def test_people_api(world):
    from fastapi.testclient import TestClient

    from api.auth import get_current_user_id
    from api.main import app

    app.dependency_overrides[get_current_user_id] = lambda: U
    try:
        client = TestClient(app)
        capture(world, "Met Priya, she likes golf. Send Priya the deck",
                [person("Priya", facts=[fact("Likes golf", "likes")])], summary="- Met Priya",
                follow_ups=[{"description": "Send Priya the deck"}])
        listed = client.get("/api/people").json()
        assert listed["supported"] and listed["people"][0]["open_tasks"] == 1 and listed["people"][0]["notes"] == 1
        pid = listed["people"][0]["id"]
        assert client.post("/api/people", json={"name": "priya"}).status_code == 409
        assert client.patch(f"/api/people/{pid}", json={"name": "Priya Shah"}).json()["aliases"] == ["Priya"]
        page = client.get(f"/api/people/{pid}").json()
        assert page["facts"][0]["text"] == "Likes golf"
        note_id = page["notes"][0]["id"]
        client.post(f"/api/people/{pid}/unlink", json={"note_ids": [note_id], "task_ids": []})
        page = client.get(f"/api/people/{pid}").json()
        assert page["notes"] == [] and page["facts"] == [] and len(page["tasks"]) == 1
        assert client.delete(f"/api/people/{pid}?only_if_unused=true").json()["kept"] is True
        assert client.delete(f"/api/people/{pid}").status_code == 200
        assert client.get(f"/api/people/{pid}").status_code == 404 and len(rows(world, "task")) == 1
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------- what the answer model is shown (people_context.py)

import people_context  # noqa: E402
from datetime import date  # noqa: E402

NOW = date(2026, 12, 9)


def pack_for(question, name="Priya", today=NOW):
    pid = next(p["id"] for p in db.get_people(U) if p["name"] == name)
    return people_context.build(U, question, pid, today)


def two_people(world):
    capture(world, "Met Priya and Rohan. Priya works at Acme and has two children. Rohan loves golf.",
            [person("Priya", facts=[fact("Acme", "company"), fact("Has two children", "family")]),
             person("Rohan", facts=[fact("Loves golf", "likes")])],
            summary="- Met Priya and Rohan\n- Priya works at Acme\n- Rohan loves golf")


def test_the_question_decides_what_is_looked_up():
    assert people_context.topics("Where does Priya work?") == {"work"}
    assert people_context.topics("What does she like to eat?") == {"likes"}
    assert people_context.topics("What do I owe Priya?") == {"todos"}
    assert people_context.topics("When did I last speak to Priya?") == {"contact"}
    assert people_context.topics("When is Priya's birthday?") == {"dates"}
    assert people_context.topics("Tell me about Priya") == {"broad"}
    assert people_context.topics("Priya?") == {"broad"}                       # unclear: everything, capped


def test_a_work_question_reads_work_facts_only(world):
    two_people(world)
    pack = pack_for("Where does Priya work?")
    assert [f["type"] for f in pack["facts"]] == ["company"]
    assert "children" not in people_context.as_text(pack) or "children" in " ".join(l for n in pack["notes"] for l in n["lines"])
    assert pack["todos"] == [] and not pack["widened"]


def test_notes_keep_only_the_lines_that_name_this_person(world):
    two_people(world)
    text = people_context.as_text(pack_for("Where does Priya work?"))
    assert "Priya works at Acme" in text
    assert "Rohan loves golf" not in text and "Loves golf" not in text         # the other person's details do not leak
    rohan = people_context.as_text(pack_for("What does Rohan like?", "Rohan"))
    assert "Loves golf" in rohan and "Acme" not in rohan


def test_a_note_about_one_person_keeps_its_key_points(world):
    capture(world, "Met Priya, she has two children", [person("Priya", facts=[fact("Has two children", "family")])],
            summary="- Met Priya\n- She has two children")
    pack = pack_for("What did we talk about with Priya?")
    assert any("two children" in l for n in pack["notes"] for l in n["lines"])


def test_what_do_i_owe_reads_todos_not_facts(world):
    capture(world, "Met Priya, she works at Acme. Send Priya the deck", [person("Priya", facts=[fact("Acme", "company")])],
            summary="- Met Priya", follow_ups=[{"description": "Send Priya the deck", "due_date": "2026-12-30"}])
    pack = pack_for("What do I owe Priya?")
    assert [t["description"] for t in pack["todos"]] == ["Send Priya the deck"] and pack["facts"] == []


def test_a_task_due_soon_is_always_included(world):
    capture(world, "Met Priya, she works at Acme. Send Priya the deck", [person("Priya", facts=[fact("Acme", "company")])],
            summary="- Met Priya", follow_ups=[{"description": "Send Priya the deck", "due_date": "2026-12-11"}])
    pack = pack_for("Where does Priya work?")                                 # a work question, but the deadline is in two days
    assert [t["description"] for t in pack["todos"]] == ["Send Priya the deck"]


def test_a_birthday_in_the_next_30_days_is_always_included(world):
    capture(world, "Met Priya. Her birthday is 20 December", [person("Priya", facts=[])], summary="- Met Priya")
    # the yearly reminder is the key date
    db.get_client().table("task").insert({"user_id": U, "description": "Priya's birthday", "due_date": "2026-12-20",
                                          "repeat": "yearly", "status": "open"}).execute()
    task = [t for t in db.get_all_tasks_with_context(U) if t["description"] == "Priya's birthday"][0]
    db.link_tasks(U, db.get_people(U)[0]["id"], [task["id"]])
    assert [d["date"] for d in pack_for("Where does Priya work?")["dates"]] == ["2026-12-20"]
    far = people_context.build(U, "Where does Priya work?", db.get_people(U)[0]["id"], date(2026, 6, 1))
    assert far["dates"] == []


def test_when_the_topic_finds_nothing_it_looks_wider_once(world):
    two_people(world)
    pack = pack_for("Where did Priya study?")                                  # no education fact saved
    assert pack["widened"] and pack["facts"]                                   # the other facts are shown instead


def test_a_person_with_nothing_saved_says_so(world):
    person_row = db.create_person(U, "Ravi")
    pack = people_context.build(U, "Where does Ravi work?", person_row["id"], NOW)
    assert pack["empty"] and "Nothing more is saved" in people_context.as_text(pack)


def test_the_last_contact_question_needs_only_the_newest_note(world):
    two_people(world)
    pack = pack_for("When did I last speak to Priya?")
    assert pack["facts"] == [] and len(pack["notes"]) <= 1 and pack["person"]["last_noted"]


# ---------------------------------------------------------------- editing and replacing what is remembered

def test_editing_a_remembered_fact_keeps_its_kind(world):
    capture(world, "Met Neha, she works at IBM and lives in Mumbai",
            [person("Neha", facts=[fact("IBM", "company"), fact("Mumbai", "lives_in")])], summary="- Met Neha")
    city = next(f for f in db.get_facts(U) if f["attribute"] == "lives_in")
    job = next(f for f in db.get_facts(U) if f["attribute"] == "company")
    assert people.edit_fact(U, city["id"], "Lives in Pune")["text"] == "Lives in Pune"
    assert people.edit_fact(U, job["id"], "Works at Infosys")["text"] == "Works at Infosys"
    now = {f["attribute"]: f["value"] for f in db.get_facts(U)}
    assert now == {"lives_in": "Pune", "company": "Infosys"}                   # the kind is kept, the label is not stored
    assert db.get_people(U)[0]["company"] == "Infosys"
    assert people.edit_fact(U, city["id"], "   ") is None and people.edit_fact(U, 99999, "x") is None


def test_a_new_city_replaces_the_old_one_and_keeps_it_as_history(world):
    capture(world, "Met Neha, she lives in Mumbai", [person("Neha", facts=[fact("Mumbai", "lives_in")])], summary="- Met Neha")
    capture(world, "Neha has shifted to Bangalore now", [person("Neha", "about", facts=[fact("Bangalore", "lives_in")])],
            summary="- Neha shifted to Bangalore")
    assert [f["value"] for f in db.get_facts(U) if f["attribute"] == "lives_in"] == ["Bangalore"]   # only the current one
    history = [r for r in rows(world, "person_fact") if r["attribute"] == "lives_in"]
    assert len(history) == 2 and sum(1 for r in history if r.get("valid_to")) == 1                  # Mumbai is closed, not deleted


# ---------------------------------------------------------------- the four kinds of fact (fact_rules.py)

def current(attribute=None):
    return [f for f in db.get_facts(U) if attribute is None or f["attribute"] == attribute]


def test_every_kind_lives_in_the_same_table_and_follows_its_own_rule():
    import fact_rules as r
    assert r.kind_of("birthday") == r.FIXED and r.kind_of("company") == r.CURRENT
    assert r.kind_of("hobby") == r.SET and r.kind_of("away") == r.TEMPORARY and r.kind_of("unheard-of") == r.SET


def test_a_new_number_of_children_replaces_the_old_one(world):
    capture(world, "Met Neha, she has two children", [person("Neha", facts=[fact("Has two children", "children")])],
            summary="- Met Neha")
    capture(world, "Neha now has three children", [person("Neha", "about", facts=[fact("Has three children", "children")])],
            summary="- Neha has three children")
    assert [f["value"] for f in current("children")] == ["Has three children"]
    assert [f["value"] for f in db.get_facts(U, history=True)] == ["Has two children"]   # kept, closed


def test_a_set_adds_items_and_closes_only_the_one_that_ended(world):
    capture(world, "Met Neha, she likes tea and plays golf",
            [person("Neha", facts=[fact("Likes tea", "likes"), fact("Plays golf", "hobby")])], summary="- Met Neha")
    capture(world, "Neha plays chess too", [person("Neha", "about", facts=[fact("Plays chess", "hobby")])], summary="- chess")
    assert sorted(f["value"] for f in current("hobby")) == ["Plays chess", "Plays golf"]            # added, nothing closed
    capture(world, "Neha no longer plays golf",
            [person("Neha", "about", facts=[{**fact("Plays golf", "hobby"), "ended": True}])], summary="- no golf")
    assert sorted(f["value"] for f in current("hobby")) == ["Plays chess"]
    assert [f["value"] for f in db.get_facts(U, history=True)] == ["Plays golf"]
    assert [f["value"] for f in current("likes")] == ["Likes tea"]                                  # untouched


def test_the_opposite_ends_the_item_it_contradicts(world):
    capture(world, "Met Neha, she likes tea", [person("Neha", facts=[fact("Likes tea", "likes")])], summary="- Met Neha")
    capture(world, "Neha doesn't like tea anymore", [person("Neha", "about", facts=[fact("Doesn't like tea", "dislikes")])],
            summary="- tea")
    assert current("likes") == [] and [f["value"] for f in current("dislikes")] == ["Doesn't like tea"]
    assert [f["value"] for f in db.get_facts(U, history=True)] == ["Likes tea"]


def test_a_temporary_fact_needs_an_end_date_and_expires_by_itself(world):
    from datetime import date, timedelta
    end = date.today() + timedelta(days=9)
    said = f"Neha is on vacation till {end.day} {end.strftime('%B')}"
    bare = people.clean([{**person("Neha"), "facts": [fact("On vacation", "away")]}], said)[0]["facts"]
    assert bare == []                                                                    # no end date: not stored
    ok = people.clean([{**person("Neha"), "facts": [{**fact("On vacation", "away"), "until": end.isoformat()}]}], said)
    assert ok[0]["facts"][0]["until"] == end.isoformat()
    capture(world, said, [person("Neha", "about", facts=[{**fact("On vacation", "away"), "until": end.isoformat()}])],
            summary="- Neha on vacation")
    assert [people.fact_text(f) for f in current("away")] == [f"On vacation (until {end.day} {end.strftime('%b %Y')})"]
    row = [r for r in rows(world, "person_fact") if r["attribute"] == "away"][0]
    row["valid_to"] = (date.today() - timedelta(days=1)).isoformat()                     # the day has passed
    assert current("away") == []                                                         # no job needed: just not current
    assert [f["attribute"] for f in db.get_facts(U, history=True)] == ["away"]


def test_a_since_date_is_kept_only_when_the_note_says_it():
    said = "Neha has worked at Acme since 2019"
    out = people.clean([{**person("Neha"), "facts": [{**fact("Acme", "company"), "since": "2019"}]}], said)[0]["facts"][0]
    assert out["since"] == "2019-01-01"
    out = people.clean([{**person("Neha"), "facts": [{**fact("Acme", "company"), "since": "2015"}]}], said)[0]["facts"][0]
    assert "since" not in out                                                            # 2015 was never said


def test_a_birthday_is_a_fixed_fact_tied_to_its_reminder(world):
    text = "Met Priya, her birthday is 12 March"
    mention = {**person("Priya"), "birthday": {"day": 12, "month": 3}}
    capture(world, text, [mention], summary="- Met Priya")
    (birthday,) = current("birthday")
    assert birthday["value"] == "12 March" and birthday["kind"] == "fixed" and birthday["task_id"]
    assert people.profile(U, birthday["person_id"])["facts"][0]["text"] == "Birthday: 12 March"


def test_a_different_birthday_asks_instead_of_overwriting(world):
    mention = lambda d: {**person("Priya"), "birthday": {"day": d, "month": 3}}   # noqa: E731
    capture(world, "Met Priya, her birthday is 12 March", [mention(12)], summary="- Met Priya")
    out = capture(world, "Priya said her birthday is 14 March", [mention(14)], summary="- Priya's birthday is 14 March")
    assert [f["value"] for f in current("birthday")] == ["12 March"]                    # not overwritten
    (ask,) = [q for q in people.pending(U) if q["kind"] == "confirm"]
    assert "12 March" in ask["text"] and "14 March" in ask["text"]
    people.resolve(U, ask["pending_id"], "update")
    assert [f["value"] for f in current("birthday")] == ["14 March"]
    assert [f["value"] for f in db.get_facts(U, history=True)] == ["12 March"]
    assert not [q for q in people.pending(U) if q["kind"] == "confirm"]
    task = [t for t in db.get_all_tasks_with_context(U) if t["description"] == "Priya's birthday"][0]
    assert task["due_date"].endswith("-03-14")                                           # the reminder moved with it


def test_keeping_the_saved_birthday_closes_the_question(world):
    mention = lambda d: {**person("Priya"), "birthday": {"day": d, "month": 3}}   # noqa: E731
    capture(world, "Met Priya, her birthday is 12 March", [mention(12)], summary="- Met Priya")
    capture(world, "Priya said her birthday is 14 March", [mention(14)], summary="- 14 March")
    (ask,) = people.pending(U)
    people.resolve(U, ask["pending_id"], "dismiss")
    assert [f["value"] for f in current("birthday")] == ["12 March"] and people.pending(U) == []


def test_an_anniversary_becomes_a_fact_and_a_yearly_reminder(world):
    text = "Met Priya, their wedding anniversary is 3 June"
    mention = {**person("Priya"), "anniversary": {"day": 3, "month": 6}}
    capture(world, text, [mention], summary="- Met Priya, wedding anniversary is 3 June")
    (fact_,) = current("anniversary")
    assert fact_["value"] == "3 June" and fact_["task_id"]
    task = [t for t in db.get_all_tasks_with_context(U) if t["id"] == fact_["task_id"]][0]
    assert (task["description"], task["repeat"]) == ("Priya's anniversary", "yearly")


def test_editing_a_birthday_moves_its_reminder(world):
    capture(world, "Met Priya, her birthday is 12 March", [{**person("Priya"), "birthday": {"day": 12, "month": 3}}], summary="- Met Priya")
    (birthday,) = current("birthday")
    assert people.edit_fact(U, birthday["id"], "Birthday: nonsense") is None            # has to be a day and a month
    assert people.edit_fact(U, birthday["id"], "Birthday: 20 April")["text"] == "Birthday: 20 April"
    task = [t for t in db.get_all_tasks_with_context(U) if t["id"] == birthday["task_id"]][0]
    assert task["due_date"].endswith("-04-20")


def test_history_is_shown_only_when_the_question_asks_about_the_past(world):
    import people_context
    capture(world, "Met Neha, she works at Acme", [person("Neha", facts=[fact("Acme", "company")])], summary="- Met Neha")
    capture(world, "Neha joined Globex", [person("Neha", "about", facts=[fact("Globex", "company")])], summary="- Globex")
    now = people_context.build(U, "Where does Neha work?", db.get_people(U)[0]["id"])
    assert [f["text"] for f in now["facts"]] == ["Works at Globex"] and now["history"] == []
    past = people_context.build(U, "Where did Neha work before?", db.get_people(U)[0]["id"])
    assert [f["text"] for f in past["history"]] == ["Works at Acme"]
    assert "Earlier, no longer true: Works at Acme" in people_context.as_text(past)


def test_the_profile_lists_what_stopped_being_true(world):
    capture(world, "Met Neha, she lives in Mumbai", [person("Neha", facts=[fact("Mumbai", "lives_in")])], summary="- Met Neha")
    capture(world, "Neha moved to Bangalore", [person("Neha", "about", facts=[fact("Bangalore", "lives_in")])], summary="- moved")
    prof = people.profile(U, db.get_people(U)[0]["id"])
    assert [f["text"] for f in prof["facts"]] == ["Lives in Bangalore"]
    assert [f["text"] for f in prof["history"]] == ["Lives in Mumbai"] and prof["history"][0]["until"]


def test_the_same_phrase_matches_across_wordings():
    import fact_rules as r
    assert r.same_item("Plays golf", "Golf") and r.same_item("Likes tea", "Doesn't like tea") and not r.same_item("Golf", "Chess")
    assert r.parse_day_month("12 March 1990") == (12, 3) and r.parse_day_month("March 3rd") == (3, 3) and r.parse_day_month("31 Feb") is None


def test_a_bare_name_the_model_put_on_the_birthdays_list_becomes_the_reminder(world):
    text = "Neha's birthday is on 5th October"
    mention = {**person("Neha", "about"), "birthday": {"day": 5, "month": 10}}
    capture(world, text, [mention], summary="- Neha's birthday is 5 October",
            follow_ups=[{"description": "Neha", "list": "Birthdays", "owner": "me"}])
    mine = [t for t in db.get_all_tasks_with_context(U) if "Neha" in t["description"]]
    assert [(t["description"], t["repeat"]) for t in mine] == [("Neha's birthday", "yearly")]   # one entry, not two


def test_the_day_a_fact_became_true_can_be_changed(world):
    capture(world, "Met Neha, she works at IBM", [person("Neha", facts=[fact("IBM", "company")])], summary="- Met Neha")
    (company,) = current("company")
    assert people.edit_fact(U, company["id"], since="2099-01-01") is None                 # not in the future
    assert people.edit_fact(U, company["id"], since="2021-04-01")
    assert current("company")[0]["valid_from"] == "2021-04-01"
    assert people.profile(U, company["person_id"])["facts"][0]["since"] == "2021-04-01"
    people.edit_fact(U, company["id"], since="")                                           # back to the day it was noted
    assert current("company")[0]["valid_from"] == company["observed_on"]


def test_a_birthday_typed_without_the_apostrophe_still_finds_the_person(world):
    capture(world, "Met Neha, she works at IBM", [person("Neha", facts=[fact("IBM", "company")])], summary="- Met Neha")
    capture(world, "Neha's birthday is on 5th October", [{**person("Neha", "about"), "birthday": {"day": 5, "month": 10}}],
            summary="- Neha's birthday is 5 October")
    text = "Nehas bday is on 15th Nov"
    assert people.known_in_text(text, db.get_people(U)) == ["Neha"]
    out = capture(world, text, [{**person("Neha", "about"), "birthday": {"day": 15, "month": 11}}], summary="",
                  follow_ups=[{"description": "Neha", "list": "Birthdays", "owner": "me"}])
    assert [p["name"] for p in db.get_people(U)] == ["Neha"]                              # not a new "Nehas"
    assert [f["value"] for f in current("birthday")] == ["5 October"]                    # asked, not overwritten
    assert [q["kind"] for q in people.pending(U)] == ["confirm"]
    assert [t["description"] for t in db.get_all_tasks_with_context(U) if "Neha" in t["description"]] == ["Neha's birthday"]
    assert out["people"]["confirm"] and "5 October" in out["people"]["confirm"][0]["text"]


# ---------------------------------------------------------------- the person's page: coming up, last conversation, brief, ask

import people_brief  # noqa: E402
from fastapi import HTTPException  # noqa: E402

D0 = date(2026, 12, 27)


def _profile(dates=(), tasks=(), facts=()):
    return {"dates": list(dates), "tasks": list(tasks), "facts": list(facts)}


def test_coming_up_lists_only_the_next_30_days_soonest_first():
    got = people_brief.upcoming(_profile(
        dates=[{"task_id": 1, "description": "Priya's birthday", "date": "2027-01-05"},
               {"task_id": 2, "description": "Priya's anniversary", "date": "2027-03-01"},      # too far
               {"task_id": None, "description": "gone", "date": "2026-12-01"}],                  # already past
        tasks=[{"id": 9, "description": "Send the deck", "status": "open", "due_date": "2026-12-29"},
               {"id": 10, "description": "Plan the offsite", "status": "open", "due_date": "2027-03-01"},
               {"id": 11, "description": "Already done", "status": "done", "due_date": "2026-12-28"}],
        facts=[{"type": "away", "text": "On vacation (until 4 Jan 2027)", "until": "2027-01-04"}]), D0)
    assert [(e["kind"], e["label"], e["in_days"]) for e in got] == [
        ("todo", "Send the deck", 2), ("away", "On vacation (until 4 Jan 2027)", 8), ("date", "Priya's birthday", 9)]


def test_the_list_says_the_next_thing_with_each_person_as_their_page_does(world):
    from api.routers import people as routes
    capture(world, "Met Priya", [person("Priya")], summary="- Met Priya",
            follow_ups=[{"description": "Send Priya the deck", "due_date": "2026-12-29", "owner": "me"},
                        {"description": "Priya's birthday", "due_date": "2027-01-05", "repeat": "yearly", "list": "Birthdays"}])
    capture(world, "Met Ravi", [person("Ravi")], summary="- Met Ravi")
    ids = {p["name"]: p["id"] for p in db.get_people(U)}
    up = people_brief.next_up(U, D0)
    assert set(up) == {ids["Priya"]} and up[ids["Priya"]]["label"] == "Send Priya the deck"
    assert up[ids["Priya"]] == people_brief.upcoming(people.profile(U, ids["Priya"]), D0)[0]
    assert {p["name"]: "next" in p for p in routes.list_people(U)["people"]} == {"Priya": True, "Ravi": True}
    assert not any("next" in p for p in people.overview(U))   # connected apps read this one


def test_a_childs_birthday_is_not_called_the_parents():
    dates = people.key_dates("Neha", [], [{"type": "birthday", "text": "Daughter (Mia): Birthday: 5 January", "own": False},
                                          {"type": "birthday", "text": "Birthday: 5 October", "own": True}])
    assert [d["description"] for d in dates] == ["Neha's daughter (Mia): birthday", "Neha's birthday"] and all(d["date"] for d in dates)


def test_last_conversation_is_the_newest_note_with_what_was_said_about_them(world):
    capture(world, "Met Priya, she works at Acme.", [person("Priya")], summary="- Met Priya at Acme", date_mentioned="2026-12-01")
    capture(world, "Priya wants to move to Pune next year.", [person("Priya")], summary="- Priya wants to move to Pune",
            date_mentioned="2026-12-20")
    pid = db.get_people(U)[0]["id"]
    last = people_brief.last_conversation(U, pid, D0)
    assert last["found"] and last["date"] == "2026-12-20" and last["days_ago"] == 7
    assert any("Pune" in line for line in last["lines"]) and not any("Acme" in line for line in last["lines"])


def test_last_conversation_says_nothing_twice_and_leaves_nothing_out(world):
    capture(world, "I met Abhishek today, he is the lead of Java at IBM. He emphasized on completing the DPDP task in a week's time. He sits in Goregaon office.",
            [person("Abhishek")], summary="- Met Abhishek, lead of Java at IBM", date_mentioned="2026-12-28")
    world.tables["interaction"][-1]["created_at"] = "2026-12-28T03:55:00+00:00"
    last = people_brief.last_conversation(U, db.get_people(U)[0]["id"], D0)
    assert last["lines"] == ["Met Abhishek, lead of Java at IBM", "He emphasized on completing the DPDP task in a week's time.", "He sits in Goregaon office."]
    assert last["logged_at"] == "2026-12-28T03:55:00+00:00"


@pytest.mark.parametrize("lines, left", [
    (["DPDP task to be completed within a week", "He emphasized on completing the DPDP task in a week's time."], 1),
    (["Priya wants to move to Pune", "Priya said she wants to move to Pune next year."], 1),
    (["Priya likes golf", "Priya likes chess"], 2),
    (["Priya will send the contract on Friday", "Priya is on leave from Monday"], 2),
    (["Priya shared the hall budget", "Priya said the hall budget is 40000"], 2),
])
def test_a_line_is_dropped_only_when_it_adds_nothing(lines, left):
    assert len(people_context.said_once(lines, "Priya")) == left


def test_last_conversation_says_so_when_no_note_involves_them(world):
    person_ = people.add_person(U, "Rohan")
    assert people_brief.last_conversation(U, person_["id"], D0) == {"found": False}
    assert people_brief.last_conversation(U, 99999, D0) is None


def _writer(monkeypatch, written):
    """A pretend writer: records what it was shown and how often it was called."""
    seen = {"calls": 0, "prompt": ""}

    def complete(task, _rungs, messages, **_k):
        seen["calls"] += 1
        seen["prompt"] = messages[-1]["content"]
        return _Reply(json.dumps(written))

    monkeypatch.setattr(people_brief.llm_chain, "quickest", complete)
    people_brief._cache.clear()
    return seen


def test_the_brief_is_written_from_a_small_fixed_set_of_evidence(world, monkeypatch):
    capture(world, "Met Priya, she works at Acme and loves golf. Send Priya the deck",
            [person("Priya", facts=[fact("Acme", "company"), fact("Loves golf", "likes")])],
            summary="- Met Priya at Acme", follow_ups=[{"description": "Send Priya the deck", "due_date": "2026-12-29"}])
    pid = db.get_people(U)[0]["id"]
    seen = _writer(monkeypatch, {"summary": "Priya works at Acme.", "points": ["Send her the deck", "She loves golf"]})
    out = people_brief.brief(U, pid, D0)
    assert out["summary"] == "Priya works at Acme." and out["points"] == ["Send her the deck", "She loves golf"] and not out["empty"]
    for expected in ("Name: Priya", "Loves golf", "Coming up", "Send Priya the deck", "Your open to-dos", "Last conversation"):
        assert expected in seen["prompt"]


def test_asking_again_for_an_unchanged_brief_costs_nothing(world, monkeypatch):
    capture(world, "Met Priya, she loves golf", [person("Priya", facts=[fact("Loves golf", "likes")])], summary="- Met Priya")
    pid = db.get_people(U)[0]["id"]
    seen = _writer(monkeypatch, {"summary": "Priya loves golf.", "points": []})
    charged = []
    first = people_brief.brief(U, pid, D0, before_model=lambda: charged.append(1))
    second = people_brief.brief(U, pid, D0, before_model=lambda: charged.append(1))
    assert seen["calls"] == 1 and charged == [1] and not first["cached"] and second["cached"]
    assert people_brief.brief(U, pid, date(2026, 12, 28), before_model=lambda: charged.append(1))   # a new day reads the dates again
    assert seen["calls"] == 2


def test_a_busy_model_is_not_waited_for(monkeypatch):
    chain = people_brief.llm_chain
    asked = []

    def call(rung, _messages, **_k):
        asked.append(rung.model)
        if rung.model == "slow":
            time.sleep(0.6)
        if rung.model == "broken":
            raise chain.LLMUnavailable("x")
        return rung.model

    monkeypatch.setattr(chain, "call", call)
    monkeypatch.setattr(chain, "available", lambda r: r.model != "used up")
    rungs = {m: chain.Rung("groq", m, 1) for m in ("slow", "used up", "quick", "broken")}
    began = time.monotonic()
    assert chain.quickest("t", [rungs["slow"], rungs["used up"], rungs["quick"]], [], head_start=0.1) == "quick" and time.monotonic() - began < 0.5
    asked.clear()
    assert chain.quickest("t", [rungs["quick"], rungs["slow"]], [], head_start=0.3) == "quick" and asked == ["quick"]      # one that answers is the only one asked
    assert chain.quickest("t", [rungs["broken"], rungs["quick"]], [], head_start=9) == "quick"                             # a failure is not waited out
    assert chain.quickest("t", [rungs["slow"]], [], head_start=0.1) == "slow"                                             # the last one gets its time
    with pytest.raises(chain.LLMUnavailable):
        chain.quickest("t", [rungs["used up"], rungs["broken"]], [], head_start=0.1)


def test_nobody_slow_is_asked_for_a_recap():
    rungs = people_brief.llm_chain.RECAP
    assert rungs[0].model == people_brief.llm_chain.SUPER_NVIDIA and all(r.timeout and r.timeout <= 10 for r in rungs)
    assert people_brief.llm_chain.QWEN_NVIDIA not in [r.model for r in rungs]


def test_notes_of_one_person_are_found(world):
    capture(world, "Met Priya, she loves golf", [person("Priya", facts=[fact("Loves golf", "likes")])], summary="- Met Priya")
    pid = db.get_people(U)[0]["id"]
    world.tables["search_chunk"] = [{"id": n, "user_id": U, "kind": "note", "entity_id": n, "title": "", "text": "x", "item_date": None, "person_ids": who, "initiative_id": None, "meta": {}}
                                    for n, who in ((1, [pid]), (2, [pid + 1]))]
    assert [r["id"] for r in db.get_search_chunks(U, person_id=pid)] == [1]                  # a number used to fail in the real client


def test_a_brief_for_someone_with_nothing_saved_makes_no_model_call(world, monkeypatch):
    person_ = people.add_person(U, "Rohan")
    seen = _writer(monkeypatch, {"summary": "x", "points": []})
    charged = []
    out = people_brief.brief(U, person_["id"], D0, before_model=lambda: charged.append(1))
    assert out["empty"] and "Nothing is saved about Rohan" in out["summary"] and seen["calls"] == 0 and charged == []


def test_open_todos_with_them_are_told_to_the_writer_overdue_ones_marked(world, monkeypatch):
    capture(world, "Met Priya", [person("Priya")], summary="- Met Priya",
            follow_ups=[{"description": "Send Priya the deck", "due_date": "2026-12-20"}, {"description": "Call Priya"}])
    seen = _writer(monkeypatch, {"summary": "ok", "points": []})
    people_brief.brief(U, db.get_people(U)[0]["id"], D0)
    assert "Your open to-dos with them: Send Priya the deck (overdue since 2026-12-20); Call Priya" in seen["prompt"]
    assert "owe" not in seen["prompt"]


def test_asking_on_a_persons_page_answers_from_their_pack_only(world, monkeypatch):
    capture(world, "Met Priya, she has two children", [person("Priya", facts=[fact("Has two children", "family")])],
            summary="- Met Priya")
    other = people.add_person(U, "Rohan")
    capture(world, "Rohan loves golf", [person("Rohan", facts=[fact("Loves golf", "likes")])], summary="- Rohan loves golf")
    pid = next(p["id"] for p in db.get_people(U) if p["name"] == "Priya")
    seen = {}

    def complete(task, _rungs, messages, **_k):
        seen["prompt"] = messages[-1]["content"]
        return _Reply(json.dumps({"answered": True, "answer": "Two children.", "sources": [f"person:{pid}"]}))

    monkeypatch.setattr(agent.llm_chain, "complete", complete)
    out = agent.answer_about_person(U, pid, "Does she have kids?")
    assert out["answered"] and out["answer"] == "Two children." and out["sources"][0]["id"] == pid
    assert "Has two children" in seen["prompt"] and "Loves golf" not in seen["prompt"] and "asking about Priya" in seen["prompt"]
    assert other["id"] != pid and agent.answer_about_person(U, 99999, "hello") is None


def test_an_answer_that_cites_nothing_is_not_found(world, monkeypatch):
    capture(world, "Met Priya", [person("Priya")], summary="- Met Priya")
    pid = db.get_people(U)[0]["id"]
    monkeypatch.setattr(agent.llm_chain, "complete",
                        lambda *a, **k: _Reply(json.dumps({"answered": True, "answer": "Her favourite colour is blue.", "sources": []})))
    out = agent.answer_about_person(U, pid, "What is her favourite colour?")
    assert not out["answered"] and out["answer"] == agent.NOT_FOUND


def test_the_ask_box_uses_the_days_allowance_and_the_safety_check(world, monkeypatch):
    import api.routers.people as route
    from api.schemas import PersonAsk

    capture(world, "Met Priya", [person("Priya")], summary="- Met Priya")
    pid = db.get_people(U)[0]["id"]
    ran = []
    monkeypatch.setattr(route.agent, "answer_about_person", lambda *a: ran.append(a) or {"answered": True, "answer": "x", "sources": []})

    monkeypatch.setattr(route.moderation, "check", lambda text: {"safe": False})
    monkeypatch.setattr(route.moderation, "refusal", lambda r: "No.")
    assert route.ask_about(pid, PersonAsk(question="anything"), user_id=U)["answer"] == "No." and ran == []

    monkeypatch.setattr(route.moderation, "check", lambda text: {"safe": True})
    def spent(*_a):
        raise HTTPException(402, "used up")
    monkeypatch.setattr(route.ask_router, "_enforce", spent)
    with pytest.raises(HTTPException) as e:
        route.ask_about(pid, PersonAsk(question="anything"), user_id=U)
    assert e.value.status_code == 402 and ran == []

    monkeypatch.setattr(route.ask_router, "_enforce", lambda *a: None)
    assert route.ask_about(pid, PersonAsk(question="anything"), user_id=U)["answered"] and len(ran) == 1


# ---------------------------------------------------------------- one current answer, never two

def _moved(world):
    capture(world, "Met Neha, she lives in Mumbai and loves golf.", [person("Neha", facts=[fact("Mumbai", "lives_in")])], summary="- Neha lives in Mumbai")
    capture(world, "Neha stays in Mumbai near the sea.", [person("Neha", "about")], summary="- Neha stays in Mumbai")
    pid = db.get_people(U)[0]["id"]
    city = next(f for f in db.get_facts(U) if f["attribute"] == "lives_in")
    people.edit_fact(U, city["id"], "Lives in Bangalore")             # put right by hand: the notes still say Mumbai
    return pid


def test_an_older_note_never_brings_back_the_old_city(world):
    import people_context
    pid = _moved(world)
    for question in ("Where does Neha live?", "Tell me about Neha"):
        text = people_context.as_text(people_context.build(U, question, pid))
        assert "Bangalore" in text and "Mumbai" not in text, question
    rt = agent._Run(U, db.get_people(U), "Which city is Neha in?")
    rt.person("Neha")
    note = db.get_all_interactions(U)[0]
    assert "Mumbai" not in rt.up_to_date(note["raw_text"], note["date"]) and "Mumbai" not in str(rt.read_notes([f"note:{note['id']}"]))
    # about the past, the old notes count again
    assert "Mumbai" in people_context.as_text(people_context.build(U, "Where did Neha live before?", pid))


def test_a_newer_note_is_not_hidden_by_an_older_fact(world):
    import people_context
    facts = [{"type": "lives_in", "value": "Bangalore", "noted_on": "2026-01-01", "own": True}]
    assert people_context.outdated("Neha lives in Mumbai", "2025-12-01", facts, [])
    assert not people_context.outdated("Neha has moved to Pune", "2026-02-01", facts, [])
    for other in ("The meeting moved to Friday", "She joined the call late", "Is working on the pricing deck in March", "Neha lives in Bangalore, near the lake"):
        assert not people_context.outdated(other, "2025-12-01", facts, []), other


def test_someone_elses_city_in_the_same_note_is_left_alone(world):
    import people_context
    facts = [{"type": "lives_in", "value": "Bangalore", "noted_on": "2026-01-01", "own": True}]
    neha, rohan = {"id": 1, "name": "Neha", "aliases": []}, {"id": 2, "name": "Rohan", "aliases": []}
    assert people_context.without_outdated("Neha lives in Mumbai. Rohan lives in Mumbai.", "2025-12-01", neha, [rohan], facts, []) == "Rohan lives in Mumbai."


def test_a_saved_fact_is_answered_on_the_persons_page_without_ai(world, monkeypatch):
    import api.routers.people as route
    from api.schemas import PersonAsk
    pid = _moved(world)
    def never(*_a, **_k):
        raise AssertionError("no AI for this")
    monkeypatch.setattr(route.moderation, "check", never)
    monkeypatch.setattr(route.ask_router, "_enforce", never)
    for question in ("Where does Neha live?", "where does she live"):
        out = route.ask_about(pid, PersonAsk(question=question), user_id=U)
        assert out["answered"] and "Bangalore" in out["answer"] and "Mumbai" not in out["answer"]


def test_a_city_typed_by_hand_takes_the_place_of_the_old_one(world):
    import api.routers.people as route
    from api.schemas import PersonFactCreate
    capture(world, "Met Neha, she lives in Mumbai", [person("Neha", facts=[fact("Mumbai", "lives_in")])], summary="- Met Neha")
    pid = db.get_people(U)[0]["id"]
    route.add_fact(pid, PersonFactCreate(text="Lives in Bangalore"), user_id=U)
    prof = people.profile(U, pid)
    assert [f["text"] for f in prof["facts"]] == ["Lives in Bangalore"] and [f["text"] for f in prof["history"]] == ["Lives in Mumbai"]
    assert people.typed_fact("Works at Acme") == ("company", "Acme") and people.typed_fact("Works as a designer") == ("role", "Designer")
    for free in ("Works on weekends", "Lives with her parents", "Allergic to nuts"):
        assert people.typed_fact(free) == ("other", free)


def test_merging_two_people_leaves_one_city(world):
    a, b = people.add_person(U, "Neha Rao"), people.add_person(U, "Neha R")
    db.add_fact(U, a["id"], "lives_in", "Mumbai", observed_on="2026-01-01", kind="current")
    db.add_fact(U, b["id"], "lives_in", "Bangalore", observed_on="2026-02-01", kind="current")
    people.merge(U, a["id"], b["id"])
    assert [f["value"] for f in db.get_facts(U, b["id"])] == ["Bangalore"]
