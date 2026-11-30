"""
whatsapp.py - the only module that talks to Meta's WhatsApp Cloud API (see docs/WHATSAPP_INTEGRATION.md).

Settings come from the environment (WHATSAPP_*); WhatsApp is off unless they are set. Everything here is a thin
wrapper over the Graph API: checking a webhook really came from Meta, and sending messages back.
"""

import hashlib
import hmac
import os
from typing import Optional

import requests

TIMEOUT = 20


def _env(name: str) -> str:
    return (os.getenv(name) or "").strip()


def configured() -> bool:
    """Enough is set to receive and answer messages."""
    return all(_env(k) for k in ("WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"))


def verify_token_matches(token: Optional[str]) -> bool:
    expected = _env("WHATSAPP_VERIFY_TOKEN")
    return bool(expected and token) and hmac.compare_digest(token, expected)


def signature_ok(raw_body: bytes, header: Optional[str]) -> bool:
    """Meta signs every webhook POST with the app secret (X-Hub-Signature-256: sha256=<hex>). Anything unsigned or
    signed with another key did not come from Meta."""
    secret = _env("WHATSAPP_APP_SECRET")
    if not secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(header[len("sha256="):], expected)


def _url(path: str) -> str:
    version = _env("WHATSAPP_GRAPH_VERSION") or "v23.0"
    return f"https://graph.facebook.com/{version}/{path}"


def _post(payload: dict) -> dict:
    r = requests.post(_url(f"{_env('WHATSAPP_PHONE_NUMBER_ID')}/messages"),
                      headers={"Authorization": f"Bearer {_env('WHATSAPP_TOKEN')}"}, json=payload, timeout=TIMEOUT)
    if r.status_code >= 400:
        raise RuntimeError(f"WhatsApp send failed ({r.status_code}): {r.text[:300]}")
    return r.json()


def send_text(to: str, body: str) -> dict:
    """A plain reply. Only allowed within 24 hours of the person's last message to us (the free service window)."""
    return _post({"messaging_product": "whatsapp", "to": to, "type": "text",
                  "text": {"body": body[:4096], "preview_url": False}})


def mark_read(message_id: str) -> None:
    """Blue ticks + "typing..." on the person's phone while we work on the reply. Not billed; failures don't matter."""
    try:
        _post({"messaging_product": "whatsapp", "status": "read", "message_id": message_id,
               "typing_indicator": {"type": "text"}})
    except Exception as e:  # noqa: BLE001
        print(f"[whatsapp] mark_read failed: {e}", flush=True)


def status_updates(payload: dict) -> list:
    """Delivery reports for messages we sent: {id, status (sent/delivered/read/failed), errors}."""
    out = []
    for entry in payload.get("entry") or []:
        for change in entry.get("changes") or []:
            for st in (change.get("value") or {}).get("statuses") or []:
                out.append({"id": st.get("id"), "status": st.get("status"), "errors": st.get("errors")})
    return out


def inbound_messages(payload: dict) -> list:
    """The messages in one webhook delivery as flat dicts {id, from, type, text}. Status updates (sent/delivered/read)
    are not messages and are left out."""
    out = []
    for entry in payload.get("entry") or []:
        for change in entry.get("changes") or []:
            value = change.get("value") or {}
            for m in value.get("messages") or []:
                kind = m.get("type")
                text = None
                if kind == "text":
                    text = (m.get("text") or {}).get("body")
                elif kind == "interactive":
                    i = m.get("interactive") or {}
                    reply = i.get("button_reply") or i.get("list_reply") or {}
                    text = reply.get("id") or reply.get("title")
                elif kind == "button":
                    text = (m.get("button") or {}).get("payload") or (m.get("button") or {}).get("text")
                out.append({"id": m.get("id"), "from": m.get("from"), "type": kind, "text": text,
                            "media_id": (m.get(kind) or {}).get("id") if kind in ("audio", "image", "document") else None})
    return out
