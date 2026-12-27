"""Groq re-uses a prompt only as far as it is identical from the first character, so what changes between calls (the
date, the spaces, the lists) has to come after everything that doesn't."""
import os

import extraction


def _shared(a: str, b: str) -> float:
    return len(os.path.commonprefix([a, b])) / min(len(a), len(b))


def test_two_people_on_different_days_share_almost_the_whole_prompt():
    a = extraction._build_system_prompt("2026-11-30", "Monday", ["Work", "Health"], ["Books"])
    b = extraction._build_system_prompt("2027-01-02", "Saturday", ["Family"], None)
    assert _shared(a, b) > 0.97


def test_the_same_holds_when_the_space_is_already_chosen():
    a = extraction._build_system_prompt("2026-11-30", "Monday", None, ["Books"], "Work")
    b = extraction._build_system_prompt("2026-12-01", "Tuesday", None, [], "Health")
    assert _shared(a, b) > 0.97


def test_the_context_is_all_there_and_last():
    p = extraction._build_system_prompt("2026-11-30", "Monday", ["Work", "Health"], ["Books"])
    context = p[p.index("\nCONTEXT for this note"):]
    for part in ("Today's date is 2026-11-30 (Monday).", '- "Work"', '- "Health"', 'Existing lists: "Books"'):
        assert part in context
    assert "Do NOT put a future date" in p and "{{" not in p and "{reference_date}" not in p


def test_a_space_name_cannot_break_out_of_its_quotes():
    p = extraction._build_system_prompt("2026-11-30", "Monday", None, None, 'My "big" plan')
    assert "filed this note under: \"My 'big' plan\"" in p
