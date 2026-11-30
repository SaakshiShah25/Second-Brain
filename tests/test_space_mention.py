"""'@Space' in the input bar: the space is known, so no model is asked to classify the message or to pick a space."""
import extraction
from api.routers import chat
from api.schemas import ChatRequest


def test_named_space_skips_the_intent_model():
    assert chat._route_without_model(ChatRequest(text="call the bank tomorrow about the loan", initiative_id=3)) == "capture"
    assert chat._route_without_model(ChatRequest(text="Dune was brilliant, notes on chapter 2", initiative_id=3)) == "capture"


def test_obvious_question_with_a_space_still_goes_through_normal_routing():
    assert chat._route_without_model(ChatRequest(text="what is due this week?", initiative_id=3)) is None


def test_without_a_space_nothing_changes():
    assert chat._route_without_model(ChatRequest(text="call the bank tomorrow about the loan")) is None


def test_forced_space_prompt_is_shorter_and_has_no_classification():
    full = extraction._build_system_prompt("2026-11-30", "Monday", ["Work", "Health"], ["Books"])
    forced = extraction._build_system_prompt("2026-11-30", "Monday", None, ["Books"], "Work")
    assert len(forced) < len(full)
    assert 'filed this note under the space "Work"' in forced
    assert "Initiatives:" not in forced and "LISTS." in forced and '"follow_ups"' in forced
