"""
inbound_email.py - forward a bill or a ticket to a private address and it is filed.

Each person has one address nobody could guess (x7k2...@<INBOUND_EMAIL_DOMAIN>). Resend receives the mail and tells us (a signed message); we
fetch it, and file it:
  * with files attached: each becomes a document, named from the subject;
  * without: the text becomes a note.
No AI reads an email when it arrives, and nothing in it is treated as an instruction. (Once filed it is a note or a document like any
other.) Only mail the person sent themselves is taken:
from the address of their account, with a signature that proves it (DKIM or DMARC, as checked by the receiving server). Anything else that
arrives is dropped.
"""

import base64
import email
import email.policy
import hashlib
import hmac
import html
import os
import re
import secrets
import time
from email.utils import parseaddr
from typing import Optional

import requests

import db
import observability

API = "https://api.resend.com/emails/receiving"
TOLERANCE = 300
MAX_EMAIL = 30 * 1024 * 1024
MAX_FILES = 8
MAX_TEXT = 20_000
_LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"


class TryAgain(Exception):
    """Couldn't be handled right now: say so, and Resend sends it again."""


def domain() -> str:
    return os.environ.get("INBOUND_EMAIL_DOMAIN", "").strip().lower()


def configured() -> bool:
    return bool(domain() and os.environ.get("INBOUND_WEBHOOK_SECRET") and _key())


def _key() -> str:
    return os.environ.get("RESEND_RECEIVING_KEY") or os.environ.get("RESEND_API_KEY") or ""


# ---------------------------------------------------------------- the address

def address(user_id: str, new: bool = False) -> str:
    """The person's address; `new` makes another one, and the old one stops working."""
    have = db.get_inbound_address(user_id)
    if have and not new and have.endswith("@" + domain()):
        return have
    made = "".join(secrets.choice(_LETTERS) for _ in range(14)) + "@" + domain()
    db.set_inbound_address(user_id, made)
    return made


# ---------------------------------------------------------------- what Resend sends

def genuine(headers, body: bytes, now: Optional[float] = None) -> bool:
    """Svix's scheme: HMAC-SHA256 over "id.timestamp.body" with the secret's bytes."""
    message_id, stamp, given = (headers.get(f"svix-{k}", "") for k in ("id", "timestamp", "signature"))
    try:
        if not message_id or abs((time.time() if now is None else now) - int(stamp)) > TOLERANCE:
            return False
        key = base64.b64decode(os.environ.get("INBOUND_WEBHOOK_SECRET", "").removeprefix("whsec_"), validate=True)
    except ValueError:
        return False
    if len(key) < 16:
        return False
    right = base64.b64encode(hmac.new(key, f"{message_id}.{stamp}.".encode() + body, hashlib.sha256).digest()).decode()
    return any(hmac.compare_digest(right, part.partition(",")[2]) for part in given.split() if part.startswith("v1,"))


def _fetch(email_id: str) -> tuple:
    """(what Resend knows about it, the email as it was sent)"""
    if not re.fullmatch(r"[\w-]{8,80}", email_id or ""):
        raise ValueError("not an email id")
    try:
        resp = requests.get(f"{API}/{email_id}", headers={"Authorization": f"Bearer {_key()}"}, timeout=15)
        resp.raise_for_status()
        about = resp.json()
        url = (about.get("raw") or {}).get("download_url") or ""
        if not url.startswith("https://"):
            raise TryAgain
        raw = b""
        with requests.get(url, timeout=30, stream=True) as got:        # a signed address: no key goes with it
            got.raise_for_status()
            for part in got.iter_content(1 << 16):
                raw += part
                if len(raw) > MAX_EMAIL:
                    raise ValueError("too big")
        return about, raw
    except requests.RequestException as e:
        raise TryAgain from e


def _is_theirs(user_id: str, about: dict) -> bool:
    """Did the person send this themselves? The From line alone proves nothing; the receiving server's own check does."""
    sender = parseaddr(str(about.get("from") or ""))[1].lower()
    checks = about.get("authentication") or {}
    return bool(sender) and sender == (db.get_user_email(user_id) or "").lower() and "pass" in (checks.get("dmarc"), checks.get("dkim"))


def _text(message) -> str:
    part = message.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    said = part.get_content()
    if part.get_content_type() == "text/html":
        said = re.sub(r"(?is)<(script|style|head)\b.*?</\1>", " ", said)
        said = html.unescape(re.sub(r"(?s)<[^>]*>", " ", re.sub(r"(?i)<(?:br|/p|/div|/tr|/li|/h\d)\b[^>]*>", "\n", said)))
    lines = [" ".join(x.split()) for x in said.replace("\r", "").split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()[:MAX_TEXT]


def _files(message) -> list:
    out = []
    for part in message.iter_attachments():
        data = part.get_payload(decode=True) or b""
        kind = part.get_content_type()
        picture_in_text = kind.startswith("image/") and (part.get("Content-ID") or part.get_content_disposition() == "inline")
        if not data or kind in ("text/calendar", "application/pkcs7-signature") or (picture_in_text and len(data) < 50_000):
            continue                                                     # logos and signatures
        out.append((data, kind, " ".join((part.get_filename() or "attachment").split())[:150]))
    return out[:MAX_FILES]


def receive(event: dict) -> str:
    """Files one email. Says what happened, in a word (for the log)."""
    data = event.get("data") or {}
    if event.get("type") != "email.received":
        return "ignored"
    if not db.google_supported():
        return "not set up"
    to = {parseaddr(str(x))[1].lower() for k in ("to", "cc", "bcc", "received_for") for x in data.get(k) or []}
    user_id = next((u for a in to if a.endswith("@" + domain()) and (u := db.get_inbound_user(a))), None)
    if not user_id:
        return "nobody"
    email_id = str(data.get("email_id") or "")
    if not db.claim_inbound_mail(user_id, email_id):
        return "seen before"
    try:
        about, raw = _fetch(email_id)
        if not _is_theirs(user_id, about):
            observability.record("limit", "inbound_not_theirs", user_id=user_id)
            return "not theirs"
        return _file(user_id, email.message_from_bytes(raw, policy=email.policy.default))
    except ValueError:
        return "unreadable"
    except Exception:
        db.release_inbound_mail(user_id, email_id)                 # so that it is taken when it comes again
        raise


def _file(user_id: str, message) -> str:
    import documents
    from api.routers import notes
    from api.schemas import NoteCreate

    subject = re.sub(r"^(?:\s*(?:fwd?|fw|re)\s*:)+\s*", "", " ".join(str(message.get("Subject") or "").split()), flags=re.I)[:150]
    kept = 0
    if db.documents_supported():
        for content, kind, name in _files(message):
            if len(content) > documents.MAX_FILE_BYTES:
                continue
            try:
                documents.add(user_id, content, kind, name, subject, locked=False, read=False)
                kept += 1
            except documents.Full:
                break
            except Exception as e:  # noqa: BLE001
                if not kept:
                    raise
                observability.error("inbound attachment", e)           # what is filed stays; sent again it would be filed twice
    if kept:
        return "documents"
    text = _text(message)
    if not subject and not text:
        return "empty"
    notes.create_note(NoteCreate(raw_text=f"{subject}\n\n{text}".strip(), initiative_id=None), user_id=user_id)
    return "note"
