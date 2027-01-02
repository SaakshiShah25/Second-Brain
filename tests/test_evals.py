"""The free half of the evaluation (evals/): what the app looks up first must not get worse. It runs in its own process,
because it swaps the database for its own."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FLOOR = 112   # raise it when a change finds more; a change that finds less doesn't ship
PICKED_FLOOR = 114


def _python(*args):
    env = {k: v for k, v in os.environ.items() if not k.endswith(("_API_KEY", "_URL", "_KEY"))}
    done = subprocess.run([sys.executable, "-W", "ignore", *args], cwd=ROOT, env=env, capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr[-2000:]
    return done.stdout


def test_the_right_source_is_still_found_as_often_as_before():
    out = _python("-m", "evals.run")
    found, asked, held = map(int, re.search(r"\*\*All\*\* \| (\d+)/(\d+) \S+ \| (\d+)/", out).groups())
    assert asked >= 114 and found >= FLOOR, out
    assert held >= FLOOR - 1, out             # the answer is there in full; only the total of three repairs has to be worked out


def test_the_tools_the_model_picks_bring_the_right_source():
    """Real picks, kept in evals/picks.json; a question without one is looked up by the backup rules."""
    out = _python("-m", "evals.run", "--picks")
    found, asked, held = map(int, re.search(r"\*\*All\*\* \| (\d+)/(\d+) \S+ \| (\d+)/", out).groups())
    assert asked >= 114 and found >= PICKED_FLOOR and held >= PICKED_FLOOR - 1, out


def test_every_question_points_at_something_in_the_made_up_account():
    questions = json.loads((ROOT / "evals" / "questions.json").read_text())
    assert len({q["id"] for q in questions}) == len(questions) >= 60
    assert all(q.get("not_found") or q["say"] for q in questions)


def test_answers_are_marked_fairly():
    out = _python("-c", """
from evals.run import check_answer, says
q = {"say": ["21 june|june 21"], "not_say": ["banana"]}
assert check_answer(q, "Her birthday is **June 21**.") == []
assert len(check_answer(q, "BANANA")) == 2
assert says("It cost \\u20b92,400", "2400") and not says("on the 13th", "3") and says("3 children", "three|3")
assert check_answer({"not_found": True}, "I couldn\\u2019t find that in your notes") == []
assert check_answer({"not_found": True}, "It is 98200 00000") != []
from evals import run, world
for name in ("SUPABASE_URL", "SUPABASE_KEY", "ALERT_EMAIL"):
    assert name not in __import__("os").environ
print("fine")
""")
    assert "fine" in out
