"""The second way to answer (api/routers/ask.py), used when the agent can't run: it searches the same index."""
import pytest

from api.routers import ask


@pytest.fixture
def found(monkeypatch):
    f = {"hits": [{"entity_id": 7}], "vector": [0.1]}

    def search(user, query, kinds, k):
        if isinstance(f["hits"], Exception):
            raise f["hits"]
        return f["hits"]

    monkeypatch.setattr(ask, "_about_people", lambda *a: [])
    monkeypatch.setattr(ask.search_index, "search", search)
    monkeypatch.setattr(ask.embeddings, "compute_embedding", lambda q, input_type: f["vector"])
    monkeypatch.setattr(ask.db, "get_interactions_by_ids", lambda user, ids: [{"id": i} for i in ids])
    monkeypatch.setattr(ask.retrieval, "attach_tasks", lambda user, notes: notes)
    monkeypatch.setattr(ask.retrieval, "synthesize_answer", lambda q, notes, about: f"from {[n['id'] for n in notes]}")
    return f


def test_it_answers_from_the_notes_the_index_finds(found):
    assert ask._answer("u", "dune?") == "from [7]"


def test_words_still_find_notes_when_the_embedding_service_is_down(found):
    found["vector"] = None
    assert ask._answer("u", "dune?") == "from [7]"


def test_nothing_found_is_told_apart_from_search_being_down(found):
    found["hits"] = []
    assert "couldn't find anything" in ask._answer("u", "dune?")
    found["vector"] = None
    assert "search service didn't respond" in ask._answer("u", "dune?")
    found.update(hits=RuntimeError("down"), vector=[0.1])
    assert "search service didn't respond" in ask._answer("u", "dune?")
