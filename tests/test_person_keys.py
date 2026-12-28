"""One key per person (crypto_utils.py, db.key_for, scripts/rekey.py): one leaked key opens one person's text, nothing old becomes
unreadable, and a missing key is an error, never scrambled text on the screen."""
import sys
from pathlib import Path

import pytest

import crypto_utils
import db
import documents
from test_people import U, world  # noqa: F401 - `world` is a fixture

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import rekey  # noqa: E402

V = "someone-else"


@pytest.fixture
def keyed(world, monkeypatch):                                                       # noqa: F811
    monkeypatch.setenv("PERSON_KEYS", "1")
    return world


def raw(world, table, **where):                                                      # noqa: F811
    return next(r for r in world.tables[table] if all(r.get(k) == v for k, v in where.items()))


def note_of(i):
    return next(n for n in db.get_all_interactions_with_context(U) if n["id"] == i)


def restart():
    db._keys_by_id.clear()
    db._keys_by_user.clear()


def test_each_person_has_their_own_key(keyed):
    a = db.create_interaction(U, raw_text="Mango pickle", summary="Pickle", topics=["food"])
    b = db.create_interaction(V, raw_text="Blue car")
    mine, theirs = raw(keyed, "interaction", id=a), raw(keyed, "interaction", id=b)
    ids = {crypto_utils.key_id_of(mine["raw_text"]), crypto_utils.key_id_of(theirs["raw_text"])}
    assert len(ids) == 2 and None not in ids and "Mango" not in str(mine)
    # the key of one opens nothing of the other
    with pytest.raises(crypto_utils.InvalidToken):
        db._keys_by_user[V].lock.decrypt(mine["raw_text"].split(".", 2)[2].encode())
    restart()                                                                        # another process, nothing remembered
    note = note_of(a)
    assert (note["raw_text"], note["topics"]) == ("Mango pickle", ["food"]) and len(keyed.tables["user_key"]) == 2


def test_the_stored_key_is_itself_locked(keyed):
    db.create_task(U, None, "Buy milk")
    row = keyed.tables["user_key"][0]
    assert row["locked_key"].startswith("gAAAA") and row["key_id"] in raw(keyed, "task")["description"]


def test_changes_are_locked_with_the_owners_key_too(keyed):
    t = db.create_task(U, None, "Buy milk")
    db.update_task_fields(U, t, description="Buy oat milk", detail="two")
    row = raw(keyed, "task", id=t)
    assert crypto_utils.key_id_of(row["description"]) and crypto_utils.key_id_of(row["detail"])
    assert db.get_task(U, t)["description"] == "Buy oat milk"


def test_off_by_default_and_old_text_stays_readable(world, monkeypatch):             # noqa: F811
    monkeypatch.delenv("PERSON_KEYS", raising=False)
    old = db.create_interaction(U, raw_text="From before")
    assert raw(world, "interaction", id=old)["raw_text"].startswith("gAAAA") and not world.tables.get("user_key")
    monkeypatch.setenv("PERSON_KEYS", "1")
    new = db.create_interaction(U, raw_text="From after")
    monkeypatch.delenv("PERSON_KEYS")                                                # switched off again: both still open
    restart()
    assert [note_of(i)["raw_text"] for i in (old, new)] == ["From before", "From after"]


def test_two_first_saves_at_once_end_with_one_key(keyed, monkeypatch):
    real = crypto_utils.new_key

    def meanwhile():
        monkeypatch.setattr(crypto_utils, "new_key", real)
        db.key_for(U)                                                                # another process gets there first
        restart()
        return real()
    monkeypatch.setattr(crypto_utils, "new_key", meanwhile)
    n = db.create_interaction(U, raw_text="Race")
    restart()
    assert len(keyed.tables["user_key"]) == 1 and note_of(n)["raw_text"] == "Race"


def test_a_lost_key_is_an_error_not_scrambled_text(keyed):
    n = db.create_interaction(U, raw_text="Gone")
    keyed.tables["user_key"].clear()
    restart()
    with pytest.raises(crypto_utils.KeyMissing):
        note_of(n)


def test_what_a_person_types_is_never_taken_for_a_locked_value(world):               # noqa: F811
    for text in ("u1.abc", "u1.0123456789abcdef.hello", "u1."):
        assert crypto_utils.decrypt(text) == text


def test_files(keyed):
    documents._put(U, "x/file", b"scan")
    stored = keyed.storage.from_(documents.BUCKET).download("x/file")
    restart()
    assert crypto_utils.key_id_of(stored) and b"scan" not in stored and documents.read_object("x/file") == b"scan"


def test_moving_old_rows_over(world, monkeypatch):                                   # noqa: F811
    monkeypatch.delenv("PERSON_KEYS", raising=False)
    note, task = db.create_interaction(U, raw_text="Old note", topics=["a", "b"]), db.create_task(U, None, "Old to-do")
    documents._put(U, f"{U}/1/file", b"old scan")
    world.table("document").insert({"user_id": U, "storage_path": f"{U}/1/file"}).execute()
    monkeypatch.setenv("PERSON_KEYS", "1")
    assert rekey.rekey_table("interaction", go=False) == (1, 0) and raw(world, "interaction", id=note)["raw_text"].startswith("gAAAA")
    assert rekey.rekey_table("interaction", go=True) == (1, 1) and rekey.rekey_table("task", go=True) == (1, 1)
    assert rekey.rekey_files(go=True) == (1, 1)
    assert rekey.rekey_table("interaction", go=True) == (0, 0) and rekey.rekey_files(go=True) == (0, 0)     # twice does nothing
    restart()
    n = note_of(note)
    assert (n["raw_text"], n["topics"], db.get_task(U, task)["description"]) == ("Old note", ["a", "b"], "Old to-do")
    assert documents.read_object(f"{U}/1/file") == b"old scan"
