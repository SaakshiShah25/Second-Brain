"""Indexing: only what changed is read, nothing is lost when the server stops, and nothing is dropped past 1,000 rows."""
import re
from pathlib import Path

import pytest
from cryptography.fernet import Fernet

import crypto_utils
import db
import embeddings
import search_index
from fake_supabase import FakeSupabase

U = "user-1"
ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture
def store(monkeypatch):
    s = FakeSupabase()
    monkeypatch.setenv("ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setenv("COHERE_API_KEY", "test")
    crypto_utils._fernet.cache_clear()
    monkeypatch.setattr(db, "get_client", lambda: s)
    monkeypatch.setattr(db, "_people_ok", True)
    monkeypatch.setattr(db, "_facts_v2_ok", True)
    monkeypatch.setattr(db, "_jobs_seen", {"ok": True, "asked": 0.0})
    monkeypatch.setattr(embeddings, "compute_embeddings", lambda texts, **k: [[0.1] for _ in texts])
    monkeypatch.setattr(search_index, "_start_worker", lambda: None)
    monkeypatch.setattr(search_index, "_queue", search_index.queue.Queue())
    monkeypatch.setattr(search_index.observability, "error", lambda *a, **k: "ref")
    s.timers = []

    class Timer:
        def __init__(self, seconds, fn, args):
            self.seconds, self.fn, self.args = seconds, fn, args

        def start(self):
            s.timers.append(self)

    monkeypatch.setattr(search_index.threading, "Timer", Timer)
    yield s
    crypto_utils._fernet.cache_clear()


def note(text):
    return db.create_interaction(U, raw_text=text, date="2026-12-09", summary=text)


def waiting():
    out = []
    while not search_index._queue.empty():
        out.append(search_index._queue.get())
    return out


def chunks(store):
    return {c["entity_id"] for c in store.tables.get("search_chunk", []) if c["kind"] == "note"}


def test_a_job_is_written_first_and_removed_when_done(store):
    n = note("Dune is next")
    search_index.enqueue(U, "note", [n])
    (job,) = store.tables["job"]
    assert job["payload"] == {"kind": "note", "ids": [n], "prune": False}   # ids only: this table is not encrypted
    search_index._run(waiting())
    assert chunks(store) == {n} and store.tables["job"] == []


def test_work_left_when_the_server_stopped_is_done_at_the_next_start(store, monkeypatch):
    n = note("Dune is next")
    search_index.enqueue(U, "note", [n])
    waiting()                                   # the server stops: what was in memory is gone
    assert chunks(store) == set()
    monkeypatch.setattr(search_index.threading, "Thread", lambda target, daemon: type("T", (), {"start": lambda self: target()})())
    search_index.resume()
    search_index._run(waiting())
    assert chunks(store) == {n} and store.tables["job"] == []


def test_failed_work_is_kept_and_tried_again(store, monkeypatch):
    n = note("Dune is next")
    search_index.enqueue(U, "note", [n])
    monkeypatch.setattr(embeddings, "compute_embeddings", lambda texts, **k: [None for _ in texts])   # Cohere is busy
    search_index._run(waiting())
    assert chunks(store) == {n}                 # already findable by its words
    assert len(store.tables["job"]) == 1 and store.timers[0].seconds == search_index.RETRY_AFTER[0]
    monkeypatch.setattr(embeddings, "compute_embeddings", lambda texts, **k: [[0.1] for _ in texts])
    store.timers[0].fn(*store.timers[0].args)
    search_index._run(waiting())
    assert store.tables["job"] == []


def test_it_stops_trying_after_the_last_wait_but_keeps_the_job(store, monkeypatch):
    monkeypatch.setattr(search_index, "_build", lambda *a: 1 / 0)
    search_index.enqueue(U, "note", [note("x")])
    search_index._run(waiting())
    for n in range(len(search_index.RETRY_AFTER)):
        store.timers[n].fn(*store.timers[n].args)
        search_index._run(waiting())
    assert len(store.timers) == len(search_index.RETRY_AFTER) and len(store.tables["job"]) == 1


def test_one_persons_failure_does_not_hold_back_another(store, monkeypatch):
    n = note("mine")
    build = search_index._build
    monkeypatch.setattr(search_index, "_build", lambda user, wanted: 1 / 0 if user == "other" else build(user, wanted))
    search_index.enqueue("other", "note", [99])
    search_index.enqueue(U, "note", [n])
    search_index._run(waiting())
    assert chunks(store) == {n} and [j["user_id"] for j in store.tables["job"]] == ["other"]


def test_without_the_table_indexing_works_as_before(store, monkeypatch):
    monkeypatch.setattr(db, "jobs_supported", lambda: False)
    n = note("Dune is next")
    search_index.enqueue(U, "note", [n])
    search_index._run(waiting())
    assert chunks(store) == {n} and not store.tables.get("job")


def test_only_the_wanted_rows_are_read(store, monkeypatch):
    wanted, _ = note("Dune is next"), note("another note")
    seen = []
    real = db._decrypt_rows
    monkeypatch.setattr(db, "_decrypt_rows", lambda table, rows: seen.append((table, len(rows))) or real(table, rows))
    (chunk,) = search_index._build(U, {"note": {wanted}})
    assert chunk["entity_id"] == wanted and [s for s in seen if s[1]] == [("interaction", 1)]


def test_an_account_with_more_than_a_thousand_notes_keeps_all_of_them(store):
    ids = {note(f"note {n}") for n in range(1105)}
    assert {n["id"] for n in db.get_all_interactions_with_context(U)} == ids
    search_index.reindex_user(U)                # ends with a prune, which used to remove whatever it hadn't been shown
    assert chunks(store) == ids and len(db.get_search_chunks(U)) == 1105


def test_every_new_migration_records_itself_and_is_in_the_schema():
    import sys
    sys.path.insert(0, str(ROOT / "scripts"))
    import migrations

    schema, new = (ROOT / "schema.sql").read_text(), [f for f in migrations.files() if f[0] >= migrations.FIRST_SELF_RECORDING]
    assert len({n for n, _ in new}) == len(new), "two new migrations share a number"
    for number, name in new:
        sql = (ROOT / "scripts" / f"{name}.sql").read_text()
        assert re.search(rf"insert into schema_migration \(number, name\) values \({number}, '{name}'\)", sql), name
        assert f"-- {number}. " in sql and f"({number}, '{name}')" in schema, f"{name} is missing from schema.sql"
    recorded = (ROOT / "scripts" / "migration_55_jobs.sql").read_text()
    for number, name in migrations.files():
        assert f"'{name}'" in recorded or number > 55 or name in migrations.NOT_RECORDED, name


def test_the_one_file_for_supabase_is_exactly_the_migrations_in_order():
    """scripts/supabase_55_to_66.sql is what gets pasted: a migration changed afterwards must be changed there too."""
    import pathlib
    import re
    scripts = pathlib.Path(__file__).resolve().parent.parent / "scripts"
    joined = (scripts / "supabase_55_to_66.sql").read_text()
    parts = sorted((p for p in scripts.glob("migration_*.sql") if 55 <= int(re.search(r"_(\d+)", p.name).group(1)) <= 66), key=lambda p: int(re.search(r"_(\d+)", p.name).group(1)))
    assert len(parts) == 12
    where = [joined.index(p.read_text().replace("notify pgrst, 'reload schema';\n", "").rstrip()) for p in parts]
    assert where == sorted(where)
