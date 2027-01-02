"""The AI picks the tools, code runs them, and there are two tries in all (picker.py, agent._by_tools)."""
import json
import re
from datetime import date, timedelta

import pytest

import agent
import db
import people
import picker
import quick_answers
import search_index
from test_people import U, _Reply, capture, fact, person, world  # noqa: F401 - `world` is the fixture

MISSING = {"answered": False, "answer": "", "missing": "", "sources": []}


def says(text, *sources, missing=""):
    return {"answered": True, "answer": text, "sources": list(sources), "missing": missing}


@pytest.fixture
def ai(world, monkeypatch):  # noqa: F811
    """`ai.picks`: what the picker answers, in turn. `ai.says`: the writer. `ai.asked` / `ai.given`: what each of them was shown."""
    class A:
        pass
    a = A()
    a.picks, a.says, a.asked, a.given = [], [], [], []

    def complete(task, _rungs, messages, validate=None, **_k):
        if task == "pick":
            a.asked.append(messages[-1]["content"])
            if not a.picks:
                raise RuntimeError("busy")
            reply = _Reply(json.dumps({"use": a.picks.pop(0)}))
            if validate and not validate(reply):
                raise RuntimeError("unusable")
            return reply
        assert task == "answer"
        a.given.append(messages[-1]["content"])
        return _Reply(json.dumps(a.says.pop(0)))
    monkeypatch.setattr(agent.llm_chain, "complete", complete)
    monkeypatch.setattr(picker, "ready", lambda: True)
    agent._answers.clear(), picker._picked.clear()
    return a


def note(text, **more):
    n = db.create_interaction(U, raw_text="", summary=f"- {text}", date=more.pop("date", "2026-12-01"), **more)
    search_index.reindex_user(U)
    return f"note:{n}"


def manager(world):  # noqa: F811
    capture(world, "Neha is my manager", [person("Neha", "about", "Manager")], summary="- Neha is my manager")
    capture(world, "Neha is worried that the release has no testing time", [person("Neha")], summary="- Neha is worried that the release has no testing time")
    return f"note:{max(r['id'] for r in db.get_all_interactions(U))}"


# ---------------------------------------------------------------- what the model says

@pytest.mark.parametrize("text, tools", [
    ('{"use": [{"tool": "todos", "when": "Friday"}]}', ["todos"]), ('{"use": ["search"]}', ["search"]), ('{"use": {"tool": "People"}}', ["people"]),
    ('{"use": [{"tool": "delete_everything"}, {"tool": "list", "about": "books"}]}', ["list"]), ('{"use": []}', []), ("not json", []), ("[1]", []), ('{"use": [null, 3]}', []),
    ('{"use": [{"tool": "search"}, {"tool": "search"}, {"tool": "todos"}, {"tool": "days"}]}', ["search", "todos"]),
])
def test_only_known_tools_are_taken_and_two_at_most(text, tools):
    assert [p.tool for p in picker.read(text)] == tools


def test_the_picker_sees_the_question_and_the_names_of_the_lists_only(ai):
    db.create_list(U, "Books")
    ref = note("The locker code is 4471")
    ai.picks, ai.says = [[{"tool": "search", "about": "locker code"}]], [says("4471", ref)]
    agent.run(U, "What is my locker code?", [])
    assert ai.asked == ["Their lists: Books\nQuestion: What is my locker code?"] and "4471" not in ai.asked[0]


def test_the_same_question_is_not_picked_for_twice(ai):
    ref = note("The locker code is 4471")
    ai.picks, ai.says = [[{"tool": "search"}]], [says("4471", ref)]
    assert agent.run(U, "What is my locker code?", []) == agent.run(U, "What is my locker code?", []) and len(ai.asked) == len(ai.given) == 1


# ---------------------------------------------------------------- only what the tool found is sent

def test_no_note_comes_along_with_the_to_dos(ai):
    note("The dentist was closed today")
    db.create_task(U, None, "Call the bank", due_date=date.today().isoformat())
    search_index.reindex_user(U)
    ai.picks, ai.says = [[{"tool": "todos", "when": "today"}]], [says("Call the bank.", "task:1")]
    assert agent.run(U, "How does my day look?", [])["answer"] == "Call the bank."
    assert "Call the bank" in ai.given[0] and "dentist" not in ai.given[0] and "[note:" not in ai.given[0]


def test_a_day_only_the_model_understood(ai):
    db.create_task(U, None, "Pay the school fee", due_date=(date.today() + timedelta(days=1)).isoformat())
    ai.picks, ai.says = [[{"tool": "todos", "when": "tomorrow"}]], [says("The school fee.", "task:1")]
    agent.run(U, "mañana?", [])
    assert "Open to-dos due tomorrow" in ai.given[0] and "school fee" in ai.given[0]


def test_one_to_do_asked_about_by_name_is_found_when_it_is_done(ai):
    for what in ("Pay the rent", "Water the plants"):
        db.create_task(U, None, what)
    db.update_task_status(U, 1, "done")
    search_index.reindex_user(U)
    ai.picks, ai.says = [[{"tool": "todos", "about": "rent"}]], [says("Yes.", "task:1")]
    assert agent.run(U, "Did I already pay the rent?", [])["answer"] == "Yes." and "Pay the rent" in ai.given[0] and "done" in ai.given[0]


@pytest.mark.parametrize("about", ["", "urgent", "forgetting", "burning things"])
def test_urgent_things_are_the_open_to_dos_without_the_films(ai, about):
    films = db.create_list(U, "Movies")["id"]
    db.create_task(U, None, "Dune", list_id=films)
    db.create_task(U, None, "Some day")
    db.create_task(U, None, "File the return", due_date=(date.today() + timedelta(days=9)).isoformat())
    ai.picks, ai.says = [[{"tool": "todos", "about": about}]], [says("The return.", "task:3")]
    agent.run(U, "Anything burning?", [])
    assert "Dune" not in ai.given[0] and ai.given[0].index("File the return") < ai.given[0].index("Some day")


def test_a_pile_of_late_ones_hides_neither_today_nor_what_is_marked_high(ai):
    for i in range(40):
        db.create_task(U, None, f"Old errand {i}", due_date=(date.today() - timedelta(days=i + 1)).isoformat())
    db.create_task(U, None, "Call the bank", due_date=date.today().isoformat())
    db.create_task(U, None, "Renew the visa", priority="high")
    ai.picks, ai.says = [[{"tool": "todos", "about": "urgent"}]], [says("The visa.", "task:42")]
    agent.run(U, "Anything burning?", [])
    lines = [x for x in ai.given[0].split("\n") if x.startswith("[task:")]
    assert "Renew the visa, high priority" in lines[0] and "Call the bank" in lines[1] and "Old errand 0," in lines[2] and len(lines) == 25 and "(17 more, not shown: say so)" in ai.given[0]


def test_a_list_is_found_by_any_of_its_names_and_an_empty_one_is_an_answer(ai):
    films = db.create_list(U, "Movies")["id"]
    db.create_task(U, None, "Dune", list_id=films)
    db.create_list(U, "Books")
    ai.picks, ai.says = [[{"tool": "list", "about": "films"}], [{"tool": "list", "about": "Books"}]], [says("Dune.", "task:1"), says("No, none left.")]
    assert agent.run(U, "Something nice to put on tonight from what I saved?", [])["answer"] == "Dune." and "On the list Movies: 1" in ai.given[0]
    assert agent.run(U, "Is there still a novel I haven't got to?", [])["answer"] == "No, none left." and "On the list Books: none" in ai.given[1]


def test_people_who_fit_a_description(world, ai):  # noqa: F811
    capture(world, "Priya lives in Pune", [person("Priya", "about", facts=[fact("Pune", "lives_in")])], summary="- Priya lives in Pune")
    capture(world, "Rohan lives in Delhi", [person("Rohan", "about", facts=[fact("Delhi", "lives_in")])], summary="- Rohan lives in Delhi")
    priya = next(f"person:{p['id']}" for p in db.get_people(U) if p["name"] == "Priya")
    ai.picks, ai.says = [[{"tool": "people", "about": "lives in Pune"}]], [says("Priya.", priya)]
    assert agent.run(U, "Which of my friends are in Pune?", [])["answer"] == "Priya." and "[note:" not in ai.given[0] and f"[{priya}]" in ai.given[0]


def test_a_whole_period_is_all_there(ai):
    for i in range(12):
        note(f"Thing number {i}", date=(date.today() - timedelta(days=1)).isoformat())
    ai.picks, ai.says = [[{"tool": "days", "when": "yesterday"}]], [says("Twelve things.", "note:1")]
    agent.run(U, "Remind me about yesterday?", [])
    assert len(set(re.findall(r"\[(note:\d+)\]", ai.given[0]))) == 12


# ---------------------------------------------------------------- "my manager"

def test_my_manager_is_the_person_saved_as_that(world, ai):  # noqa: F811
    ref = manager(world)
    for i in range(20):
        note(f"Concern number {i} raised about the lift")
    ai.picks, ai.says = [[{"tool": "search", "who": "my manager", "about": "concern"}]], [says("There is no testing time.", ref)]
    agent.run(U, "What was the concern that my manager raised?", [])
    assert "no testing time" in ai.given[0] and "“manager” is Neha" in ai.given[0]


def test_the_card_has_every_saved_fact_whatever_it_was_filed_under(world, ai):  # noqa: F811
    capture(world, "Priya cannot have penicillin", [person("Priya", "about", facts=[fact("Allergic to penicillin")])], summary="- Priya cannot have penicillin")
    capture(world, "Priya came for lunch", [person("Priya")], summary="- Priya came for lunch, and her knee is better")
    pid = next(p["id"] for p in db.get_people(U) if p["name"] == "Priya")
    ai.picks, ai.says = [[{"tool": "person", "who": "Priya", "about": "medicine"}]], [says("Not penicillin.", f"person:{pid}")]
    agent.run(U, "Is there a medicine Priya should stay away from?", [])
    assert "Allergic to penicillin" in ai.given[0].split("from [note")[0]


def test_who_someone_is_to_you(world):  # noqa: F811
    manager(world)
    known = db.get_people(U)
    found = lambda text, **k: [p["name"] for _w, p in people.by_relation(text, known, **k)]  # noqa: E731
    assert found("what does my manager like") == found("my boss's birthday") == found("the manager", whole=True) == ["Neha"]
    assert found("a manager at the shop") == found("my ex-manager") == found("my managers meeting") == found("my manager-in-training") == []
    assert people.by_relation("my friend", [{"id": i, "name": f"F{i}", "relation": "Friend"} for i in range(4)]) == []
    assert "Neha" in quick_answers.answer(U, "Who is my manager?")["answer"]


def test_a_person_the_model_named_must_be_saved(world, ai):  # noqa: F811
    capture(world, "x", [], summary="- Launch is on 2 February")
    ai.picks = [[{"tool": "person", "who": "Elon"}]]          # nobody by that name: the notes are searched in the same try
    ai.says = [says("On 2 February.", f"note:{db.get_all_interactions(U)[0]['id']}")]
    assert "2 February" in agent.run(U, "When is the launch?", [])["answer"] and "Elon" not in ai.given[0].split("User's question")[0]


# ---------------------------------------------------------------- two tries in all

def test_a_wrong_pick_is_put_right_by_the_second_try(ai):
    db.create_task(U, None, "Water the plants", due_date=date.today().isoformat())
    ref = note("Arjun asked for the villa price: 7,500 a night")
    ai.picks = [[{"tool": "todos"}], [{"tool": "search", "about": "villa price"}]]
    ai.says = [{**MISSING, "missing": "price of the villa"}, says("7,500 a night.", ref)]
    assert agent.run(U, "How much was the villa?", [])["answer"] == "7,500 a night."
    assert "Already tried: todos. Still lacking: price of the villa." in ai.asked[1] and "7,500" in ai.given[1]


@pytest.mark.parametrize("question, tool, about", [("Is there any place to eat I saved?", "list", "restaurants"), ("Who do I know at Trishna?", "people", "Trishna")])
def test_no_such_list_or_person_searches_the_notes_in_the_same_try(ai, question, tool, about):
    ref = note("Trishna is a good place to eat")
    ai.picks, ai.says = [[{"tool": tool, "about": about}]], [says("Trishna.", ref)]
    assert agent.run(U, question, [])["answer"] == "Trishna." and len(ai.asked) == len(ai.given) == 1


@pytest.mark.parametrize("question, there, not_there", [("What is left to get done, more or less?", "Open errand", "Old errand"), ("Which chores have I already finished, more or less?", "Old errand", "Open errand")])
def test_done_and_not_done_yet(ai, question, there, not_there):
    for what in ("Old errand", "Open errand"):
        db.create_task(U, None, what)
    db.update_task_status(U, 1, "done")
    ai.picks, ai.says = [[{"tool": "todos", "about": "done"}]], [says("That.", "task:1", "task:2")]
    agent.run(U, question, [])
    assert there in ai.given[0] and not_there not in ai.given[0]


def test_what_is_coming_is_read_from_the_to_dos(ai):
    db.create_task(U, None, "Pay the school fee", due_date=(date.today() + timedelta(days=1)).isoformat())
    ai.picks, ai.says = [[{"tool": "days", "when": "tomorrow"}]], [says("The school fee.", "task:1")]
    agent.run(U, "What is happening tomorrow, roughly?", [])
    assert "school fee" in ai.given[0] and "Open to-dos due tomorrow" in ai.given[0]


def test_a_tool_that_finds_nothing_costs_no_writer(world, ai):  # noqa: F811
    ref = note("The locker code is 4471")
    ai.picks, ai.says = [[{"tool": "days", "when": "yesterday"}], [{"tool": "search", "about": "locker code"}]], [says("4471", ref)]
    assert agent.run(U, "Which locker code do I have?", [])["answer"] == "4471" and len(ai.given) == 1 and "It was not there." in ai.asked[1]


def test_the_same_tool_again_becomes_a_search(world, ai):  # noqa: F811
    capture(world, "Priya is a friend", [person("Priya", "about", "Friend")], summary="- Priya is a friend")
    ref = note("The surprise party is for her birthday on 12 March")
    ai.picks, ai.says = [[{"tool": "person", "who": "Priya", "about": "party date"}]] * 2, [{**MISSING, "missing": "date of the surprise party"}, says("12 March.", ref)]
    assert agent.run(U, "Which day do we surprise Priya?", [])["answer"] == "12 March." and "surprise party" in ai.given[1]


def test_never_a_third_try(ai):
    for i in range(30):
        note(f"Villa trip idea {i}: beach, tariff {i}")
    ai.picks = [[{"tool": "todos"}], [{"tool": "search", "about": "villa"}], [{"tool": "search"}]]
    ai.says = [{**MISSING, "missing": "tariff"}] * 3
    out = agent.run(U, "What did the villa owner tell us?", [])
    assert out == {"status": "answered", "answer": agent.NOT_FOUND, "sources": []} and len(ai.asked) == len(ai.given) == 2


def test_part_of_an_answer_is_kept(ai):
    ref = note("The villa has a pool")
    ai.picks, ai.says = [[{"tool": "search"}], [{"tool": "todos", "about": "villa price"}]], [says("It has a pool.", ref, missing="villa price")]
    assert agent.run(U, "Pool and price of the villa?", [])["answer"] == "It has a pool." and len(ai.asked) == 2 and len(ai.given) == 1      # nothing new was found


def test_a_complete_answer_ends_it(ai):
    ref = note("The villa has a pool")
    ai.picks, ai.says = [[{"tool": "search"}]], [says("Yes.", ref)]
    agent.run(U, "Does the villa have a pool?", [])
    assert len(ai.asked) == len(ai.given) == 1


def test_an_empty_account_costs_one_pick_at_most(ai):
    ai.picks = [[{"tool": "search"}]] * 3
    assert agent.run(U, "What is my locker code?", [])["answer"] == agent.NOT_FOUND and len(ai.asked) <= 1 and ai.given == []


def test_when_the_model_is_busy_the_rules_pick(ai):
    ref = note("The locker code is 4471")
    ai.says = [says("4471", ref)]
    assert agent.run(U, "What is my locker code?", [])["answer"] == "4471" and ai.given


def test_the_switch_and_no_key(monkeypatch):
    monkeypatch.setattr(agent.llm_chain, "available", lambda rung: True)
    assert picker.ready()
    monkeypatch.setenv("PICK_TOOLS", "off")
    assert not picker.ready()


# ---------------------------------------------------------------- inside a space, and follow-ups

def test_in_a_space_the_second_try_looks_everywhere(ai):
    home = db.create_initiative(U, "Home base")["id"]
    note("The quote was 18 lakh", initiative_id=home)
    ref = note("The quote was 5 lakh")
    ai.picks, ai.says = [[{"tool": "search", "about": "quote"}]] * 2, [MISSING, says("5 lakh.", ref)]
    out = agent.run(U, "How much was the quote?", [], space_id=home)
    assert out["answer"].startswith("_Not in Home base") and "18 lakh" in ai.given[0] and "5 lakh" not in ai.given[0] and "everything is looked at" in ai.asked[1]


def test_a_space_with_nothing_is_not_a_try(ai):
    home = db.create_initiative(U, "Home base")["id"]
    ref = note("The quote was 5 lakh")
    ai.picks, ai.says = [[{"tool": "search", "about": "quote"}]], [says("5 lakh.", ref)]
    assert agent.run(U, "How much was the quote?", [], space_id=home)["answer"].startswith("_Not in Home base") and len(ai.asked) == len(ai.given) == 1


def test_a_follow_up_is_picked_for_with_the_question_before(ai):
    ref = note("The geyser repair cost 2,400")
    ai.picks, ai.says = [[{"tool": "search", "about": "geyser repair cost"}]], [says("2,400.", ref)]
    agent.run(U, "how much was it?", [{"role": "user", "content": "When was the geyser repaired?"}, {"role": "assistant", "content": "On 4 December."}])
    assert "Before it they asked: When was the geyser repaired?" in ai.asked[0] and "2,400" in ai.given[0]
