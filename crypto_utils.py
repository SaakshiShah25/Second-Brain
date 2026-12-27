"""
crypto_utils.py — Application-level encrypt-at-rest for note/person/task
content. db.py is the only file that imports this (same as it's the only
file that talks to Supabase directly - see db.py's own docstring), so
every other module (retrieval.py, extraction.py, morning_brief.py,
google_calendar.py, every api/routers/*.py) keeps seeing plain Python
strings exactly as before; the encrypt/decrypt boundary is db.py's row
reads/writes, not the callers.

One key per person: with PERSON_KEYS=1 (and migration 64) a person's text is
locked with a random key of their own, and that key is stored locked with
ENCRYPTION_KEY. Such a value starts with "u1.<key id>." so it says itself
which key opens it; older values have no such start and open with
ENCRYPTION_KEY as before. scripts/rekey.py moves old rows over.

Uses Fernet (AES-128-CBC + HMAC, from the `cryptography` package) with
keys the app holds - not end-to-end/zero-knowledge
encryption. The threat model this protects against: someone with direct
database access (a leaked service-role key, a DB dump, an operator
browsing the table) sees ciphertext, not notes. It does NOT protect
against the app itself, which still decrypts to run extraction, search,
chat Q&A, and the daily brief - that's the deliberate trade-off (see the
plan this was built from), since those AI features are the product.

Setup:
    Generate a key once with:
        python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    Set it as the ENCRYPTION_KEY environment variable (Render dashboard
    + local .env - see README.md), same convention as SUPABASE_KEY/
    GROQ_API_KEY (db.py's get_client(), llm_client.py's get_client()).

    IMPORTANT: if this key is ever lost, every already-encrypted row
    becomes permanently unreadable - there is no recovery path. Back it
    up somewhere durable (a password manager), the same way you would
    any other credential.
"""

import json
import os
import re
import secrets
from functools import lru_cache
from typing import Callable, NamedTuple, Optional

from cryptography.fernet import Fernet, InvalidToken


@lru_cache
def _fernet() -> Fernet:
    key = os.environ.get("ENCRYPTION_KEY")
    if not key:
        raise RuntimeError(
            "ENCRYPTION_KEY environment variable not set. Generate one with "
            "`python -c \"from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())\"` "
            "and set it as ENCRYPTION_KEY. See README.md."
        )
    return Fernet(key.encode())


class Key(NamedTuple):
    """One person's key, opened."""
    id: str
    lock: Fernet


# How a value locked with a person's own key starts. Fernet's own output always starts with gAAAA.
_OWN = re.compile(r"^u1\.([0-9a-f]{16})\.(gAAAA[\w=-]+)$")
_FILE_START = re.compile(rb"^u1\.([0-9a-f]{16})\.(?=gAAAA)")


class KeyMissing(Exception):
    """A value says it was locked with a key that isn't there. Never shown as if it were the text."""


def new_key() -> tuple:
    """(key id, the key locked with ENCRYPTION_KEY), ready to be stored."""
    return secrets.token_hex(8), _fernet().encrypt(Fernet.generate_key()).decode()


def open_key(key_id: str, locked_key: str) -> Key:
    return Key(key_id, Fernet(_fernet().decrypt(locked_key.encode())))


def key_id_of(value) -> Optional[str]:
    """Which person's key a stored value needs; None when it needs ENCRYPTION_KEY, or none."""
    if isinstance(value, (bytes, bytearray)):
        m = _FILE_START.match(value[:32])
        return m.group(1).decode() if m else None
    m = _OWN.match(value) if isinstance(value, str) and value.startswith("u1.") else None
    return m.group(1) if m else None


def _the_key(key_id: str, find: Optional[Callable]) -> Fernet:
    key = find(key_id) if find else None
    if key is None:
        raise KeyMissing(f"The key {key_id} is not in user_key.")
    return key.lock


def encrypt(value: Optional[str], key: Optional[Key] = None) -> Optional[str]:
    """Encrypts a plain string. None and "" pass through unchanged (so
    optional/blank fields don't turn into a ciphertext blob of nothing)."""
    if not value:
        return value
    if key:
        return f"u1.{key.id}.{key.lock.encrypt(value.encode()).decode()}"
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: Optional[str], find: Optional[Callable] = None) -> Optional[str]:
    """Decrypts a value encrypt() produced. Falls back to returning the
    input unchanged on InvalidToken rather than raising - this is what
    lets already-plaintext rows (anything written before this migration,
    or a field that was never encrypted) pass through safely instead of
    500ing the page. See scripts/encrypt_existing_data.py for the
    one-time backfill that makes this fallback the exception, not the rule."""
    if not value:
        return value
    if key_id_of(value):
        return _the_key(key_id_of(value), find).decrypt(value.split(".", 2)[2].encode()).decode()
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken:
        return value


def encrypt_json(value, key: Optional[Key] = None) -> Optional[str]:
    """For jsonb-shaped fields (lists/dicts) that were migrated to a
    `text` column so they can hold a ciphertext blob - see schema.sql
    section 22. None passes through; everything else round-trips through
    JSON before encryption."""
    if value is None:
        return None
    return encrypt(json.dumps(value), key)


def decrypt_json(value, find: Optional[Callable] = None):
    """Inverse of encrypt_json(). Falls back to returning the input
    unchanged if it's not a decryptable string (e.g. a pre-migration row
    that's still a native list/dict from Postgres, not yet converted to
    a text column, or empty) - same fail-open reasoning as decrypt()."""
    if value is None:
        return None
    if not isinstance(value, str):
        return value  # pre-migration row: still native jsonb (list/dict), not text yet
    text = decrypt(value, find)
    try:
        return json.loads(text)
    except (json.JSONDecodeError, TypeError):
        return text


def encrypt_bytes(data: bytes, key: Optional[Key] = None) -> bytes:
    """Encrypts raw file bytes (documents.py - uploaded documents and
    their thumbnails) with the same key as every text field, so a file in
    Supabase Storage is as unreadable to someone with storage access as a
    note is to someone with database access."""
    if key:
        return b"u1." + key.id.encode() + b"." + key.lock.encrypt(data)
    return _fernet().encrypt(data)


def decrypt_bytes(data: bytes, find: Optional[Callable] = None) -> bytes:
    """Inverse of encrypt_bytes(). Unlike decrypt(), this does NOT fall
    back to returning the input on InvalidToken - every stored document
    was encrypted on the way in, so a failure here means a wrong key or a
    corrupt object, which should surface as an error, not as ciphertext
    served to the user as if it were their file."""
    if key_id_of(data):
        return _the_key(key_id_of(data), find).decrypt(bytes(data).split(b".", 2)[2])
    return _fernet().decrypt(data)
