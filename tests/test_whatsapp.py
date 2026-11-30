"""WhatsApp webhook: Meta's verification handshake, signature check, and message parsing."""
import hashlib
import hmac
import json

from fastapi.testclient import TestClient

import whatsapp
from api.main import app
from api.routers import whatsapp as wa_router

ENV = {"WHATSAPP_TOKEN": "t", "WHATSAPP_PHONE_NUMBER_ID": "1", "WHATSAPP_APP_SECRET": "secret", "WHATSAPP_VERIFY_TOKEN": "vt"}
client = TestClient(app)


def _env(monkeypatch):
    for k, v in ENV.items():
        monkeypatch.setenv(k, v)


def _signed(body: bytes) -> dict:
    return {"X-Hub-Signature-256": "sha256=" + hmac.new(b"secret", body, hashlib.sha256).hexdigest(),
            "Content-Type": "application/json"}


MSG = {"entry": [{"changes": [{"value": {"messages": [{"id": "wamid.1", "from": "919999999999", "type": "text", "text": {"body": "hi"}}]}}]}]}


def test_verify_echoes_challenge_only_with_right_token(monkeypatch):
    _env(monkeypatch)
    ok = client.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "vt", "hub.challenge": "123"})
    assert ok.status_code == 200 and ok.text == "123"
    bad = client.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "123"})
    assert bad.status_code == 403


def test_unsigned_post_is_refused(monkeypatch):
    _env(monkeypatch)
    r = client.post("/api/whatsapp/webhook", content=json.dumps(MSG), headers={"Content-Type": "application/json"})
    assert r.status_code == 403


def test_signed_message_is_handled_once(monkeypatch):
    _env(monkeypatch)
    wa_router._seen.clear()
    handled = []
    monkeypatch.setattr(wa_router, "_handle", lambda m: handled.append(m))
    body = json.dumps(MSG).encode()
    assert client.post("/api/whatsapp/webhook", content=body, headers=_signed(body)).status_code == 200
    assert client.post("/api/whatsapp/webhook", content=body, headers=_signed(body)).status_code == 200  # Meta retry
    assert [m["text"] for m in handled] == ["hi"]


def test_status_updates_are_not_messages():
    payload = {"entry": [{"changes": [{"value": {"statuses": [{"id": "wamid.1", "status": "delivered"}]}}]}]}
    assert whatsapp.inbound_messages(payload) == []
