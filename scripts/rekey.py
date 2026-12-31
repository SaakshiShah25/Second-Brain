"""
scripts/rekey.py - moves what is already saved over to each person's own key (crypto_utils.py, schema.sql section 64).

New text uses a person's key as soon as PERSON_KEYS=1; what was saved before stays readable but still opens with ENCRYPTION_KEY. This
locks it again, row by row. Take a backup first. Safe to stop and run again: a row that is done is left alone, and a row is written
only if it still holds what was read (a note edited in between is picked up by the next run).

    PERSON_KEYS=1 python scripts/rekey.py                 only counts what is left
    PERSON_KEYS=1 python scripts/rekey.py --go            does it
    PERSON_KEYS=1 python scripts/rekey.py --go --files    documents too (each file is downloaded and uploaded again)
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import crypto_utils  # noqa: E402
import db  # noqa: E402

# Tables whose rows aren't told apart by `id`, and those whose key isn't that of `user_id`.
ROW = {"space_member": ("initiative_id", "user_id"), "google_grant": ("user_id", "feature"), "name_alias": ("user_id", "alias"), "my_context": ("user_id",), "slack_grant": ("user_id",)}
OWNER = {"space_member": "owner_id"}


def old_fields(table: str, row: dict) -> dict:
    """The columns of a row that ENCRYPTION_KEY opens."""
    names = db._ENCRYPTED_TEXT_FIELDS.get(table, []) + db._ENCRYPTED_JSON_FIELDS.get(table, [])
    return {k: row[k] for k in names if isinstance(row.get(k), str) and row[k].startswith("gAAAA")}


def rekey_table(table: str, go: bool) -> tuple:
    """(rows with old text, rows moved)."""
    by = ROW.get(table, ("id",))
    found = moved = 0
    for row in db._every(lambda: db.get_client().table(table).select("*"), order=by):
        old = old_fields(table, row)
        if not old:
            continue
        found += 1
        if not go:
            continue
        key = db.key_for(row[OWNER.get(table, "user_id")])
        new = {k: crypto_utils.encrypt(crypto_utils.decrypt(v), key) for k, v in old.items()}
        if any(crypto_utils.decrypt(new[k], db.find_key) != crypto_utils.decrypt(old[k]) for k in old):
            raise RuntimeError(f"{table}: a row did not read back the same; nothing was written for it.")
        q = db.get_client().table(table).update(new)
        for k in by:
            q = q.eq(k, row[k])
        for k, v in old.items():
            q = q.eq(k, v)
        moved += bool(q.execute().data)
    return found, moved


def rekey_files(go: bool) -> tuple:
    import documents

    found = moved = 0
    for row in db._every(lambda: db.get_client().table("document").select("id, user_id, storage_path, thumb_path")):
        for path in (row.get("storage_path"), row.get("thumb_path")):
            if not path or path.startswith("gdrive:"):
                continue
            data = documents._storage().from_(documents.BUCKET).download(path)
            if crypto_utils.key_id_of(data):
                continue
            found += 1
            if go:
                documents._put(row["user_id"], path, crypto_utils.decrypt_bytes(data))
                moved += 1
    return found, moved


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--go", action="store_true", help="write (without it, only count)")
    ap.add_argument("--files", action="store_true", help="documents in storage too")
    args = ap.parse_args()
    if not db.person_keys_on():
        sys.exit("Set PERSON_KEYS=1 and run scripts/migration_64_person_keys.sql first.")
    for table in sorted(set(db._ENCRYPTED_TEXT_FIELDS) | set(db._ENCRYPTED_JSON_FIELDS)):
        try:
            found, moved = rekey_table(table, args.go)
        except Exception as e:  # noqa: BLE001 - a table whose migration hasn't been run; said out loud, never skipped quietly
            print(f"{table}: NOT DONE ({str(e)[:160]})")
            continue
        print(f"{table}: {found} rows with the old key" + (f", {moved} moved" if args.go else ""))
    if args.files:
        found, moved = rekey_files(args.go)
        print(f"files: {found} with the old key" + (f", {moved} moved" if args.go else ""))


if __name__ == "__main__":
    from dotenv import load_dotenv

    load_dotenv()
    main()
