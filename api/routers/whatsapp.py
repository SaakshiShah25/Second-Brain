"""
api/routers/whatsapp.py - Meta's webhook for MyConfía on WhatsApp (see docs/WHATSAPP_INTEGRATION.md).

  GET  /api/whatsapp/webhook  - Meta's one-time check when the webhook URL is saved (echo hub.challenge)
  POST /api/whatsapp/webhook  - incoming messages; must answer 200 fast, the work happens in the background

Step 1 (this file today): verification, signature check, de-duplication, and a fixed reply so the round trip can be
seen working. Linking a number to an account and running messages through the chat pipeline come next.
"""

import json
import time

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse

import whatsapp

router = APIRouter()

# Meta retries a delivery it isn't sure we got: each message id is handled once. In memory for now (one Render
# instance); moves to a table with the rest of Phase 1.
_seen: dict = {}
SEEN_SECONDS = 24 * 3600


def _first_time(message_id: str) -> bool:
    now = time.time()
    for k in [k for k, t in _seen.items() if now - t > SEEN_SECONDS]:
        _seen.pop(k, None)
    if not message_id or message_id in _seen:
        return False
    _seen[message_id] = now
    return True


@router.get("/webhook")
def verify(mode: str = Query(None, alias="hub.mode"), token: str = Query(None, alias="hub.verify_token"),
           challenge: str = Query(None, alias="hub.challenge")):
    if mode == "subscribe" and whatsapp.verify_token_matches(token) and challenge:
        return PlainTextResponse(challenge)
    raise HTTPException(403, "Verification failed.")


def _handle(message: dict) -> None:
    print(f"[whatsapp] message {message['id']} ({message['type']})", flush=True)
    whatsapp.mark_read(message["id"])
    if message["type"] == "text" and message.get("text"):
        reply = ("MyConfía got your message ✅\n\n"
                 "Saving notes and to-dos from WhatsApp is coming soon - this is the connection test.")
    else:
        reply = "MyConfía can read text messages for now. Voice notes are coming soon."
    try:
        sent = whatsapp.send_text(message["from"], reply)
        print(f"[whatsapp] reply accepted: {(sent.get('messages') or [{}])[0].get('id')}", flush=True)
    except Exception as e:  # noqa: BLE001 - nothing to tell Meta; it already has its 200
        print(f"[whatsapp] reply failed: {e}", flush=True)


@router.post("/webhook")
async def receive(request: Request, background: BackgroundTasks):
    if not whatsapp.configured():
        raise HTTPException(503, "WhatsApp is not set up on this server.")
    raw = await request.body()
    if not whatsapp.signature_ok(raw, request.headers.get("X-Hub-Signature-256")):
        raise HTTPException(403, "Bad signature.")
    try:
        payload = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "Not JSON.")
    for st in whatsapp.status_updates(payload):
        # "failed" carries Meta's reason (e.g. outside the 24h window, number not allowed) - the only place it shows up
        print(f"[whatsapp] status {st['status']} for {st['id']}" + (f": {st['errors']}" if st.get("errors") else ""), flush=True)
    for message in whatsapp.inbound_messages(payload):
        if _first_time(message["id"]):
            background.add_task(_handle, message)  # a plain function: run in a worker thread
    return {"ok": True}
