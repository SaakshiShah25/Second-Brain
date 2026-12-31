"""Answering the newer way (lookups.py, agent._by_tools): whole chunks, follow-ups, and one second look for exactly what was lacking."""
import json
import re
from datetime import date, timedelta

import pytest

import agent
import date_utils
import db
import lookups
import search_index
from test_people import U, _Reply, capture, person, world  # noqa: F401 - `world` is the fixture

T = date(2026, 12, 29)       # a Tuesday
NAMES = {"priya": "Priya Shah", "rohan": "Rohan Mehta"}
LIVES = [{"role": "user", "content": "Where does Priya live?"}, {"role": "assistant", "content": "She lives in Mumbai."}]


def who(text):
    return [name for short, name in NAMES.items() if short in text.lower()]


def chunk(i, text, kind="note", when="2026-12-01", **more):
    return {"id": i, "kind": kind, "entity_id": i, "title": f"T{i}", "text": text, "item_date": when, "person_ids": [], "initiative_id": None, "meta": {}, **more}


@pytest.fixture
def writer(world, monkeypatch):  # noqa: F811
    """`writer.says`: what the model answers, in turn. `writer.given`: what it was shown each time."""
    class W:
        says, given, system = [], [], []

    w = W()
    w.says, w.given, w.system = [], [], []

    def complete(task, _rungs, messages, **_k):
        assert task == "answer"            # no planner
        w.given.append(messages[-1]["content"]), w.system.append(messages[0]["content"])
        return _Reply(json.dumps(w.says.pop(0)))
    monkeypatch.setattr(agent.llm_chain, "complete", complete)
    agent._answers.clear()
    return w


# ---------------------------------------------------------------- follow-ups

@pytest.mark.parametrize("asked, whole", [
    ("And when is her birthday?", "And when is Priya Shah's birthday?"), ("Did I meet her in May?", "Did I meet Priya Shah in May?"),
    ("uska birthday kab hai", "Priya Shah ka birthday kab hai"), ("what's his job", "what's Priya Shah's job"),
    ("What about Rohan?", "Where does Rohan Mehta live?"), ("and Rohan", "Where does Rohan Mehta live?"),
    ("What did the dentist say?", "What did the dentist say?"), ("Does Rohan like his job?", "Does Rohan like his job?"),
])
def test_a_follow_up_is_made_whole(asked, whole):
    assert lookups.settle(asked, LIVES, who).text == whole


def test_when_two_people_could_be_meant_nobody_is_filled_in():
    out = lookups.settle("where does she work?", [{"role": "user", "content": "Priya met Rohan"}], who)
    assert out.text == "where does she work?" and "Priya Shah" in out.query and "Rohan Mehta" in out.query and "one of" in out.meant


def test_it_carries_the_subject_of_the_question_before():
    before = [{"role": "user", "content": "When was the geyser repaired?"}, {"role": "assistant", "content": "On 4 December."}]
    out = lookups.settle("how much was it?", before, who)
    assert out.text == "how much was it?" and "geyser" in out.query
    assert lookups.settle("What is the wifi password at home?", before, who).query == "What is the wifi password at home?"
    assert lookups.settle("how much was it?", [], who).query == "how much was it?"


def test_a_follow_up_can_be_answered_with_no_ai(world, writer):  # noqa: F811
    capture(world, "Priya's birthday is 12 March", [{**person("Priya", "about"), "birthday": {"day": 12, "month": 3}}], summary="- Priya's birthday is 12 March")
    out = agent.run(U, "and when is her birthday?", [{"role": "user", "content": "Tell me about Priya"}, {"role": "assistant", "content": "A friend."}])
    assert "March" in out["answer"] and "12" in out["answer"] and writer.given == []


# ---------------------------------------------------------------- dates and kinds

@pytest.mark.parametrize("asked, first, last", [
    ("last week", "2026-12-21", "2026-12-27"), ("yesterday", "2026-12-28", "2026-12-28"), ("this month", "2026-12-01", "2026-12-31"), ("last month", "2026-11-01", "2026-11-30"),
    ("in the past 3 days", "2026-12-26", "2026-12-29"), ("in March", "2026-03-01", "2026-03-31"), ("in February 2027", "2027-02-01", "2027-02-28"), ("on 12 December", "2026-12-12", "2026-12-12"),
])
def test_the_dates_in_a_question(asked, first, last):
    assert [d.isoformat() for d in lookups.period(f"What did I do {asked}?", T)] == [first, last]


def test_months_around_new_year():
    assert lookups.period("last month", date(2027, 1, 5))[0] == date(2026, 12, 1) and lookups.period("in December", date(2027, 1, 5))[0] == date(2026, 12, 1)
    assert lookups.period("What may I eat?", T) is None


@pytest.mark.parametrize("asked, kind", [
    ("What did I do last week?", "period"), ("What did Priya say about pricing last week?", "one_thing"), ("How much have I spent on repairs?", "count"),
    ("How much did the geyser cost?", "one_thing"), ("Compare Acme and Zenith", "compare"), ("When did I last meet Rohan?", "last_time"),
    ("Catch me up on Zenith", "overview"), ("What did my blood test show?", "one_thing"),
])
def test_the_kind_of_question(asked, kind):
    assert lookups.plan(asked, T).kind == kind


def test_what_is_compared_is_searched_one_by_one():
    assert lookups.plan("Compare Acme and Zenith", T).parts == ("Acme", "Zenith") and lookups.plan("Compare my last three vendors", T).parts == ()


# ---------------------------------------------------------------- whole chunks

def test_a_chunk_is_never_cut():
    long = "x " * 2000
    text, used, left = lookups.pack([chunk(1, "a" * 900), chunk(2, long), chunk(3, "b" * 900)], 2500)
    assert [h["id"] for h in used] == [1, 3] and [h["id"] for h in left] == [2] and "a" * 900 in text and "b" * 900 in text
    assert long.strip() in lookups.pack([chunk(2, long)], 100)[0]          # the best one goes in, however long


def test_at_most_eight_and_nothing_twice():
    text, used, left = lookups.pack([chunk(i, f"word{i}") for i in range(12)], 6000, shown={"note:0"})
    assert [h["id"] for h in used] == list(range(1, 9)) and [h["id"] for h in left] == [9, 10, 11]
    note, task = chunk(1, "Note\nSummary: - Launch moved\n- Budget is 4 lakh"), chunk(2, "Task (open)\nCall Ravi\nFrom a note on 2026-12-01: - Launch moved\n- Budget is 4 lakh", "task")
    assert lookups.pack([note, task], 6000)[0].count("Budget") == 1 and "Budget" in lookups.pack([task], 6000)[0]


def test_the_writer_gets_every_point_of_a_long_note(world, writer):  # noqa: F811
    points = [f"Point {w} about the pilot at Lumen Textiles in Surat" for w in "oak elm ash fir yew bay fig nut pea rye tea koi".split()]
    capture(world, "x", [], summary="\n".join(f"- {p}" for p in points), decisions=["Go with the Vapi supplier"])
    writer.says = [{"answered": True, "answer": "ok", "missing": "", "sources": [f"note:{db.get_all_interactions(U)[0]['id']}"]}]
    assert agent.run(U, "What about the Lumen pilot?", [])["answer"] == "ok"
    assert all(p in writer.given[0] for p in points) and "Vapi" in writer.given[0]


# ---------------------------------------------------------------- the second look

def _many(world, n=30):  # noqa: F811
    for i in range(n):
        capture(world, "x", [], summary=f"- Villa trip idea number {i}: beach, food and scooters")
    capture(world, "x", [], summary="- Tariff at Casa Anjuna: 7,500 nightly")
    return f"note:{max(r['id'] for r in db.get_all_interactions(U))}"


def test_what_was_lacking_is_looked_for_by_its_own_name(world, writer):  # noqa: F811
    price = _many(world)
    writer.says = [{"answered": False, "answer": "", "missing": "nightly tariff", "sources": []}, {"answered": True, "answer": "7,500.", "missing": "", "sources": [price]}]
    out = agent.run(U, "What does the villa trip cost?", [])
    assert out["answer"] == "7,500." and [s["ref"] for s in out["sources"]] == [price]
    assert "7,500" not in writer.given[0] and "7,500" in writer.given[1]


def test_part_of_an_answer_is_kept_when_the_second_look_finds_no_more(world, writer):  # noqa: F811
    price = _many(world)
    writer.says = [{"answered": True, "answer": "Beach.", "missing": "nightly tariff", "sources": ["note:1"]}, {"answered": False, "answer": "", "missing": "", "sources": []}]
    assert price and agent.run(U, "Villa trip beach?", [])["answer"] == "Beach." and len(writer.given) == 2


def test_nothing_new_means_no_second_call_and_never_a_third(world, writer):  # noqa: F811
    _many(world)
    writer.says = [{"answered": False, "answer": "", "missing": "passport number", "sources": []}]
    assert agent.run(U, "Villa passport number?", [])["answer"] == agent.NOT_FOUND and len(writer.given) == 1
    agent._answers.clear()
    writer.says = [{"answered": False, "answer": "", "missing": "nightly tariff", "sources": []}] * 2
    assert agent.run(U, "What does the villa trip cost?", [])["answer"] == agent.NOT_FOUND and len(writer.given) == 3


def test_an_empty_account_costs_nothing(world, writer):  # noqa: F811
    assert agent.run(U, "What is my locker code?", [])["answer"] == agent.NOT_FOUND and writer.given == []


# ---------------------------------------------------------------- filters lean, they don't shut out

def test_the_person_and_the_dates_move_a_chunk_up_and_shut_nothing_out(world):  # noqa: F811
    capture(world, "Pricing call with Priya", [person("Priya")], summary="- Pricing call with Priya")
    capture(world, "Pricing call", [], summary="- Pricing call")
    pid = db.get_people(U)[0]["id"]
    plain = [h["entity_id"] for h in search_index.search(U, "pricing call", kinds=["note"], rerank=False)]
    leaning = [h["entity_id"] for h in search_index.search(U, "pricing call", kinds=["note"], rerank=False, liked=lookups.liked([pid], None))]
    assert set(plain) == set(leaning) and leaning[0] == min(plain)
    assert lookups.liked([], None) is None and lookups.liked([], (T, T))({"item_date": "2026-12-29"}) == 1


def test_a_period_brings_all_of_it_even_without_a_word_in_common(world, writer):  # noqa: F811
    capture(world, "x", [], summary="- Climbed the lighthouse")
    writer.says = [{"answered": True, "answer": "ok", "missing": "", "sources": [f"note:{db.get_all_interactions(U)[0]['id']}"]}]
    agent.run(U, "What did I do today?", [])
    assert "lighthouse" in writer.given[0]


# ---------------------------------------------------------------- code adds up

def test_code_does_the_sum():
    assert lookups.added("You spent {total} rupees.", {"add": [2400, "3,100", 650]}) == "You spent 6,150 rupees."
    assert lookups.added("It was {total}.", {"add": [1.5, 2]}) == "It was 3.5." and lookups.added("Twice.", {}) == "Twice."
    assert lookups.added("You spent {total}.", {}) is None and lookups.added("{total}", {"add": ["a lot"]}) is None


def test_only_a_question_for_a_total_is_told_about_sums(world, writer):  # noqa: F811
    capture(world, "x", [], summary="- Tap repair cost 650")
    src = [f"note:{db.get_all_interactions(U)[0]['id']}"]
    writer.says = [{"answered": True, "answer": "{total} rupees", "add": [650], "missing": "", "sources": src}, {"answered": True, "answer": "650", "missing": "", "sources": src}]
    assert agent.run(U, "How much have I spent on repairs?", [])["answer"] == "650 rupees" and "{total}" in writer.system[0]
    agent.run(U, "What did the tap repair cost?", [])
    assert "{total}" not in writer.system[1] and writer.system[1].count('"missing"') == 2


# ---------------------------------------------------------------- spaces, and the switch

def test_a_question_in_a_space_stays_there_first(world, writer):  # noqa: F811
    home = db.create_initiative(U, "Home base")["id"]
    db.create_interaction(U, raw_text="", summary="- The quote was 18 lakh", date="2026-12-01", initiative_id=home)
    n = db.create_interaction(U, raw_text="", summary="- The quote was 5 lakh", date="2026-12-01")
    search_index.reindex_user(U)
    writer.says = [{"answered": False, "answer": "", "missing": "", "sources": []}, {"answered": True, "answer": "5 lakh.", "missing": "", "sources": [f"note:{n}"]}]
    out = agent.run(U, "How much was the quote?", [], space_id=home)
    assert "18 lakh" in writer.given[0] and "5 lakh" not in writer.given[0] and out["answer"].startswith("_Not in Home base")


def test_a_question_in_a_space_is_written_twice_at_most(world, writer):  # noqa: F811
    _many(world)
    home = db.create_initiative(U, "Home base")["id"]
    for i in range(12):
        db.create_interaction(U, raw_text="", summary=f"- Villa trip tariff list {i}", date="2026-12-01", initiative_id=home)
    search_index.reindex_user(U)
    writer.says = [{"answered": False, "answer": "", "missing": "nightly tariff", "sources": []}] * 5
    assert agent.run(U, "What does the villa trip cost?", [], space_id=home)["answer"] == agent.NOT_FOUND and len(writer.given) <= 2


def test_the_switch(monkeypatch):
    assert lookups.enabled()
    monkeypatch.setenv("ANSWER_FLOW", "off")
    assert not lookups.enabled()


def test_a_plural_is_not_one_person():
    assert lookups.settle("where do they work?", LIVES, who).text == "where do they work?"


def test_endings_dont_matter(world):  # noqa: F811
    capture(world, "x", [], summary="- Meera cannot come")
    assert [h["entity_id"] for h in search_index.search(U, "who is not coming?", rerank=False)] and lookups.content("planning") == lookups.content("planned")
    assert lookups.content("bring") == {"bring"} and lookups.content("need") != lookups.content("nee")


def test_closest_by_meaning_is_worth_a_second_try_without_a_word_in_common():
    far, close = chunk(1, "- Breakfast is included"), chunk(2, "- 7,500 a night", near=True)
    assert lookups.worth("What does the villa cost?", "nightly tariff", "[note:9] villa", [far, close]) == [close]


def test_near_is_only_what_is_close(world, monkeypatch):  # noqa: F811
    for i in range(4):
        capture(world, "x", [], summary=f"- villa {i}")
    ids = [r["id"] for r in db.get_search_chunks(U, kinds=["note"])]
    monkeypatch.setattr(search_index.embeddings, "compute_embedding", lambda *a, **k: [0.1])
    for score, expected in ((0.4, set(ids[:2])), (0.2, set())):
        monkeypatch.setattr(db, "match_search_chunks", lambda *a, **k: [{"id": i, "similarity": score} for i in ids])
        assert {h["id"] for h in search_index.search(U, "villa", kinds=["note"], rerank=False) if h["near"]} == expected


def test_a_second_try_is_the_next_best_eight_and_the_best_three_of_before(world, writer):  # noqa: F811
    price = _many(world)
    writer.says = [{"answered": False, "answer": "", "missing": "nightly tariff", "sources": []}, {"answered": True, "answer": "7,500.", "missing": "", "sources": [price]}]
    agent.run(U, "What does the villa trip cost?", [])
    first, second = (set(re.findall(r"\[(note:\d+)\]", g)) for g in writer.given)
    assert len(first) == 8 and len(first & second) == 3 and len(second) == 11


def test_a_birthday_is_never_shown_as_a_year_of_birth(world, writer):  # noqa: F811
    capture(world, "Priya's birthday is 12 March", [{**person("Priya", "about"), "birthday": {"day": 12, "month": 3}}], summary="- Priya's birthday is 12 March")
    writer.says = [{"answered": False, "answer": "", "missing": "", "sources": []}]
    assert agent.run(U, "How old is Priya?", [])["answer"] == agent.NOT_FOUND
    assert "every year on 12 March" in writer.given[0] and "not the year it began" in writer.given[0]


# ---------------------------------------------------------------- a day in the question: the to-do table is always read

W = date(2026, 12, 30)       # a Wednesday


@pytest.mark.parametrize("question, first, last, said", [
    ("What do I have today?", "2026-12-30", "2026-12-30", "today"), ("aaj ka kya plan hai", "2026-12-30", "2026-12-30", "today"),
    ("How does Friday look?", "2027-01-01", "2027-01-01", "on Friday"), ("What must be ready by Friday?", "2026-12-30", "2027-01-01", "by Friday"),
    ("next friday", "2027-01-01", "2027-01-01", "on Friday"), ("Am I free on 31 December?", "2026-12-31", "2026-12-31", "on 31 December"),
    ("day after tomorrow", "2027-01-01", "2027-01-01", "the day after tomorrow"), ("what is planned for the weekend", "2027-01-02", "2027-01-03", "this weekend"),
    ("anything next week?", "2027-01-04", "2027-01-10", "next week"), ("in the next 10 days", "2026-12-30", "2027-01-09", "in the next 10 days"),
    ("this month", "2026-12-30", "2026-12-31", "this month"), ("next month", "2027-01-01", "2027-01-31", "next month"), ("in January", "2027-01-01", "2027-01-31", "in January"),
    ("What was due yesterday?", "2026-12-29", "2026-12-29", "yesterday"), ("What was I supposed to do today?", "2026-12-30", "2026-12-30", "today"),
    ("What should I do now?", "2026-12-30", "2026-12-30", "today"),
])
def test_the_days_are_worked_out_by_code(question, first, last, said):
    out = lookups.due(question, W)
    assert (out.first.isoformat(), out.last.isoformat(), out.said) == (first, last, said)


@pytest.mark.parametrize("question", ["What did I do today?", "last friday what did we decide", "What happened on Monday?", "Where does Priya live?", "what may I eat", "What should I do about the leak?"])
def test_what_already_happened_or_has_no_day_needs_no_to_dos(question):
    assert lookups.due(question, W) is None


def busy():
    """Thirty late to-dos and a few undated ones, as a real account gets; and one for today."""
    today = date.today()
    for i in range(30):
        db.create_task(U, None, f"Old errand {i}", due_date=(today - timedelta(days=i + 3)).isoformat())
        db.create_task(U, None, f"Some day {i}")
    db.create_task(U, None, "Call the bank", due_date=today.isoformat(), due_time="15:00")
    db.create_task(U, None, "Book the car service", due_date=(today + timedelta(days=1)).isoformat())
    return today


@pytest.mark.parametrize("question", ["What do I need to do today?", "What all things do I need to do today?", "What do I have today?", "What should I do today?", "What must I finish today?",
                                      "What needs my attention today?", "What are my priorities today?", "What's on for today?", "aaj kya karna hai"])
def test_today_is_answered_from_the_table_with_no_ai_even_behind_a_pile_of_late_ones(world, writer, question):  # noqa: F811
    busy()
    out = agent.run(U, question, [])
    assert "Call the bank" in out["answer"].split("**Overdue**")[0] and "24 more" in out["answer"] and writer.given == []
    assert out["sources"][0]["title"] == "Call the bank" and "car service" not in out["answer"]


@pytest.mark.parametrize("question", ["What's my plan for today?", "How does my day look?", "Am I free today?", "What do I need to do for work today?", "Which of today's jobs is the longest?"])
def test_any_other_wording_gives_the_writer_the_rows_of_that_day(world, writer, question):  # noqa: F811
    today = busy()
    writer.says = [{"answered": True, "answer": "Call the bank at 3.", "sources": ["task:61"], "missing": ""}]
    agent.run(U, question, [])
    given = writer.given[0]
    assert f"Open to-dos due today ({today.isoformat()}): 1\n" in given and "Call the bank, due" in given and "at 15:00" in given
    assert "Overdue, the latest first: 30" in given and "(20 more, not shown: say so)" in given


def test_an_empty_day_is_said_to_be_empty(world, writer):  # noqa: F811
    writer.says = [{"answered": True, "answer": "Yes, nothing is due then.", "sources": [], "missing": ""}]
    assert agent.run(U, "Am I free tomorrow?", [])["answer"].startswith("Yes")
    assert "Open to-dos due tomorrow" in writer.given[0] and "none" in writer.given[0]


def test_today_is_the_date_on_the_phone_not_the_servers(world, writer):  # noqa: F811
    busy()
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    with date_utils.their_day(tomorrow):                       # one in the morning in India
        said = agent.run(U, "What do I need to do today?", [])["answer"]
        assert "car service" in said.split("**Overdue**")[0] and "Call the bank" in said.split("**Overdue**")[1]
    for wrong in (None, "", "rubbish", "2020-01-01"):
        with date_utils.their_day(wrong):
            assert date_utils.users_today() == date.today()
