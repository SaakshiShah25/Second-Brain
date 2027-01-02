"""
scripts/demo_server.py - the app with a made-up account, to look at the screens. Everything is in memory and gone when it stops:
no real database, no sign-in, no AI keys. Only for this computer (it listens on localhost and lets anyone in as the demo person).

    python scripts/demo_server.py                                   # the backend, on port 8010
    cd frontend && VITE_API_URL=http://localhost:8010 VITE_SUPABASE_URL=http://localhost:8010 VITE_SUPABASE_ANON_KEY=demo \
        npx vite --port 5180                                        # the app
    open http://localhost:8010/demo                                 # signs in as the demo person and opens it
    open http://localhost:8010/demo?as=rohan                        # ...or as Rohan, who is in one of their spaces
"""
import base64
import json
import os
import sys
import time
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT)]
import dotenv  # noqa: E402

dotenv.load_dotenv = lambda *a, **k: False      # never the real .env, whatever is lying next to this
for name in ("GROQ_API_KEY", "COHERE_API_KEY", "NVIDIA_API_KEY", "SENTRY_DSN", "ALLOWED_EMAILS"):
    os.environ.pop(name, None)
os.environ["SEAT_CAP"] = "0"

from evals import world  # noqa: E402  (removes the database settings too)

import crypto_utils  # noqa: E402
import db  # noqa: E402
from api.auth import get_current_user_id  # noqa: E402
from api.main import app  # noqa: E402
from api.rate_limit import token_subject  # noqa: E402
from fastapi import Query, Request  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import HTMLResponse  # noqa: E402

APP = os.environ.get("DEMO_APP", "http://localhost:5180")
os.environ["FRONTEND_URL"] = APP
PERSON = {"id": world.USER, "aud": "authenticated", "role": "authenticated", "email": "demo@example.test", "app_metadata": {}, "user_metadata": {"full_name": "Asha"},
          "created_at": "2026-01-01T00:00:00Z"}


def _seed() -> None:
    world.build()
    for seen in ("_jobs_seen", "_boards_seen", "_documents_seen", "_links_seen", "_billing_seen", "_meetings_seen", "_connections_seen", "_google_seen", "_sharing_seen", "_private_seen", "_offline_seen", "_email_seen", "_next_seen", "_order_seen"):
        getattr(db, seen)["ok"] = True
    family = db.get_initiative_by_name(world.USER, "Family")["id"]
    db.get_client().table("user_preference").update({"theme": "light", "font_size": "default", "terms_accepted_at": "2026-01-01T00:00:00Z",
                                                     "tour_completed_at": "2026-01-01T00:00:00Z"}).eq("user_id", world.USER).execute()
    spaces = {i["name"]: i["id"] for i in db.get_initiatives(world.USER)}
    for words, name in (("contract", "Work"), ("pricing deck", "Work"), ("supplier", "Work"), ("GST", "Work"), ("passport", "Family"), ("balcony", "Home")):
        for t in db.get_client().tables["task"]:
            if words in crypto_utils.decrypt(t["description"]):
                t["initiative_id"] = spaces[name]
    db.create_task(world.USER, None, "Mom's birthday", due_date=(date.today() + timedelta(days=6)).isoformat(), repeat="yearly", initiative_id=family)
    mom = next(p["id"] for p in db.get_people(world.USER) if p["relation"] == "Mother")
    db.link_tasks(world.USER, mom, [t["id"] for t in db.get_all_tasks_with_context(world.USER) if t["description"] == "Mom's birthday"])
    _seed_documents(family)
    import boards

    card = boards.add(world.USER, family, boards.from_rules("a tracker for Dad's BP readings"))
    for n, value in ((9, [142, 92]), (6, [138, 90]), (3, [134, 86]), (0, [130, 85])):
        db.add_item_log(world.USER, card["id"], value, (date.today() - timedelta(days=n)).isoformat())
    boards.add(world.USER, family, boards.clean(boards._WATER))
    walk = boards.add(world.USER, family, {"kind": "habit", "title": "Evening walk"})
    for n in (1, 2, 3, 5):
        db.add_item_log(world.USER, walk["id"], [1], (date.today() - timedelta(days=n)).isoformat())


def _seed_documents(family: int) -> None:
    """Made-up papers, with plain drawn pictures, and two saved links (nothing is fetched)."""
    import io

    import documents
    from PIL import Image, ImageDraw

    def paper(title: str, color: str) -> bytes:
        img = Image.new("RGB", (900, 600), color)
        draw = ImageDraw.Draw(img)
        draw.rectangle((40, 40, 860, 560), outline="white", width=6)
        draw.text((80, 80), title, fill="white", font_size=54)
        draw.text((80, 480), "SAMPLE - NOT A REAL DOCUMENT", fill="white", font_size=34)
        out = io.BytesIO()
        img.save(out, "JPEG")
        return out.getvalue()

    for words, color, locked, days in (("my passport", "#1e3a5f", True, 20), ("mom's PAN card", "#5b7f95", True, None), ("my PAN card", "#5b7f95", True, None),
                                       ("my driving licence", "#7a5c3e", False, 900), ("health insurance", "#2f6f5e", False, 45), ("mom's passport", "#1e3a5f", True, 1500)):
        doc = documents.add(world.USER, paper(words.upper(), color), "image/jpeg", "IMG_4021.jpg", words, locked, family if "mom" in words else None)
        if days:
            documents.update(world.USER, doc, {"expiry_date": (date.today() + timedelta(days=days)).isoformat()})
    watch = db.create_list(world.USER, "To watch", "🎬", initiative_id=family)
    for title, source, minutes, by in (("How to rest and reset", "YouTube", 13, "Rohan"), ("A slow walk through Kyoto", "YouTube", 48, None)):
        db.create_task(world.USER, None, title, list_id=watch["id"], initiative_id=family, link={
            "url": "https://example.com/" + title.replace(" ", "-").lower(), "title": title, "image": None, "source": source, "kind": "watch", "minutes": minutes, "by": by})


ROHAN = {**PERSON, "id": "rohan", "email": "rohan@example.test", "user_metadata": {"full_name": "Rohan"}}
PEOPLE = {p["id"]: p for p in (PERSON, ROHAN)}


def _pretend_sharing() -> None:
    """Asha's Family space is shared with Rohan, and Rohan's "Goa trip" with Asha."""
    import sharing

    db.get_client().table("user_preference").insert({"user_id": ROHAN["id"], "theme": "light", "font_size": "default", "terms_accepted_at": "2026-01-01T00:00:00Z",
                                                     "tour_completed_at": "2026-01-01T00:00:00Z"}).execute()
    family = db.get_initiative_by_name(world.USER, "Family")["id"]
    sharing.join(ROHAN["id"], sharing.invite(world.USER, family, "edit"))
    sharing.add_note(ROHAN["id"], family, "Took Dad to Dr Rao. BP is better, keep the same tablets till March.")
    sharing.add_todo(ROHAN["id"], family, "Buy Dad's BP tablets", due_date=(date.today() + timedelta(days=2)).isoformat(), assignee=ROHAN["id"])
    goa = db.create_initiative(ROHAN["id"], "Goa trip")["id"]
    db.create_interaction(ROHAN["id"], raw_text="Hotel is booked for 14 to 17 January, two rooms.", summary="Hotel booked", date=date.today().isoformat(), initiative_id=goa)
    db.create_interaction(ROHAN["id"], raw_text="PRIVATE: only Rohan may read this", summary="PRIVATE", date=date.today().isoformat())
    sharing.join(world.USER, sharing.invite(ROHAN["id"], goa, "edit"))
    sharing.add_todo(world.USER, goa, "Book the train tickets", due_date=(date.today() + timedelta(days=1)).isoformat(), assignee=world.USER)
    db.create_task(ROHAN["id"], None, "Rent two scooters", initiative_id=goa)


def _token(user: str) -> str:
    part = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")      # noqa: E731
    return f"{part({'alg': 'none', 'typ': 'JWT'})}.{part({'sub': user, 'exp': int(time.time()) + 86400, 'aud': 'authenticated'})}.ZGVtbw"


def _session(user: str) -> dict:
    return {"access_token": _token(user), "refresh_token": user, "token_type": "bearer", "expires_in": 86400, "expires_at": int(time.time()) + 86400, "user": PEOPLE[user]}


@app.get("/auth/v1/user")
def _user(request: Request):
    return PEOPLE[token_subject(request)]


@app.post("/auth/v1/token")
async def _refresh(request: Request):
    return _session((await request.json()).get("refresh_token") if request.headers.get("content-type", "").startswith("application/json") else world.USER)


@app.get("/demo", response_class=HTMLResponse)
def _demo(who: str = Query("asha", alias="as")):
    s = _session("rohan" if who == "rohan" else world.USER)
    return HTMLResponse(f"<script>location.href={json.dumps(APP)}+'/#access_token={s['access_token']}&refresh_token={s['refresh_token']}&expires_in=86400&expires_at={s['expires_at']}&token_type=bearer&type=magiclink'</script>")


def _pretend_connections() -> None:
    """A connected Claude that may see Work and Home, with a few lines of what it did, and a calendar with a meeting in 40 minutes. No Google."""
    import asyncio
    from datetime import datetime

    import connections
    import google_link
    import inbound_email
    import mcp_tools

    spaces = {i["name"]: i["id"] for i in db.get_initiatives(world.USER)}
    connections.allow(world.USER, "demo-claude", "Claude", "claude.ai", {"all_spaces": False, "spaces": [spaces["Work"], spaces["Home"]], "others": False, "can_write": True, "documents": False})
    row = db.get_connections(world.USER)[0]
    for tool, args in (("show_today", {}), ("list_notes", {"query": "pricing"}), ("open_space", {"space": "Family"})):
        try:
            asyncio.run(mcp_tools.run(tool, world.USER, args, row))
        except Exception as e:  # noqa: BLE001
            print("demo connection:", tool, type(e).__name__)
    start = datetime.now().replace(second=0, microsecond=0) + timedelta(minutes=40)
    events = [{"id": 77, "title": "Contract review", "start": start, "end": start + timedelta(minutes=30), "place": "Third Wave", "with": ["Priya", "Sam Lee"]}]
    on = {"calendar": True}
    google_link.coming_up = lambda uid: events if on["calendar"] else []
    def between(uid, first, last, zone=None):
        if not on["calendar"]:
            raise google_link.NotConnected
        day = start.date()
        at = lambda n, h, m=0: datetime.combine(day + timedelta(days=n), datetime.min.time()).replace(hour=h, minute=m).isoformat(timespec="minutes")  # noqa: E731
        some = [{"id": 77, "title": "Contract review", "start": start.isoformat(timespec="minutes"), "end": (start + timedelta(minutes=30)).isoformat(timespec="minutes"), "all_day": False, "place": "Third Wave", "with": ["Priya", "Sam Lee"]},
                {"id": 78, "title": "Dentist", "start": at(4, 11), "end": at(4, 11, 45), "all_day": False, "place": "Dr Rao", "with": []},
                {"id": 79, "title": "Goa with family", "start": (day + timedelta(days=9)).isoformat(), "end": (day + timedelta(days=12)).isoformat(), "all_day": True, "place": None, "with": []}]
        return [e for e in some if e["start"][:10] <= last.isoformat() and e["end"][:10] >= first.isoformat()]
    google_link.between = between
    google_link.status_ready = lambda: True
    google_link.status = lambda uid: {"ready": True, "calendar": on["calendar"], "drive": False, "email": PERSON["email"] if on["calendar"] else None}
    google_link.disconnect = lambda uid, feature: on.update({feature: False})
    # Reminders by email can be switched on here, and nothing is ever sent.
    import email_client
    email_client.send_email = lambda to, subject, *text: print(f"[demo] an email to {to}: {subject}")
    os.environ.update(RESEND_API_KEY="demo", RESEND_FROM_EMAIL="demo@example.test")
    os.environ.update(INBOUND_EMAIL_DOMAIN="in.example.test", INBOUND_WEBHOOK_SECRET="demo", RESEND_RECEIVING_KEY="demo")
    inbound_email.address(world.USER)


def _pretend_meetings() -> None:
    """There is no transcriber or writer here, so every recording is "heard" as the same made-up conversation."""
    from types import SimpleNamespace

    import llm_chain
    import voice

    words = ("So Priya, how was Coorg? It was lovely, my daughter loved it. About the quote, the price worries me a little. I, Asha, will send you a revised "
             "quote by Friday. Rohan will book the hall. Then we agreed to start in March. Fine. I will check the contract too.")
    page = {"title": "Quote and start date", "summary": "You and Priya went over the quote. The price is a worry, so a revised one is coming, and work starts in March.",
            "decisions": ["Work starts in March"], "promises": [
                {"what": "Send a revised quote", "by": "Asha", "words": "I, Asha, will send you a revised quote by Friday", "due": "friday"},
                {"what": "book the hall", "by": "Rohan", "words": "Rohan will book the hall", "due": None},
                {"what": "check the contract", "by": None, "words": "I will check the contract too", "due": None}],
            "learned": [{"who": "Priya", "what": "worried about the price; was in Coorg with her daughter"}], "present": ["Priya", "Rohan"]}
    voice.transcribe_audio = lambda audio, *a: words
    real = llm_chain.complete

    def complete(task, *a, **k):
        if task != "meeting":
            return real(task, *a, **k)
        time.sleep(3)
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(page)))])
    llm_chain.complete = complete


def made_up_apps() -> None:
    """Gmail and Slack look connected, with a few made-up results; Drive isn't, to see that too. Nothing goes over the network."""
    import other_apps

    found = {
        "gmail": [("Flat rent for January", "Ravi Kulkarni", "Hi Asha, a reminder that the rent is due on the 5th. The new account details are in the attachment."),
                  ("Your booking is confirmed", "Sea View Homestay", "Two rooms from 16 to 19 January. Check in after 1 pm."), ("Notes from Tuesday", "Priya Nair", "Sharing what we agreed about the launch page and the dates.")],
        "slack": [("#launch", "neha", "Can you send the final deck before Thursday? The printers need a day."), ("Direct message", "rohan", "Quote is in. 45,000 with the lighting.")]}
    other_apps.status = lambda user: {"gmail": {"ready": True, "on": True, "who": "asha@example.test"}, "slack": {"ready": True, "on": True, "who": "Acme"}, "drive": {"ready": False, "on": False, "who": None}}
    other_apps.search = lambda user, source, said: [
        {"source": source, "id": f"{source}{n}", "title": t, "who": w, "date": f"{date.today() - timedelta(days=n)}T09:00:00+00:00", "text": x, "url": "https://example.test/"}
        for n, (t, w, x) in enumerate(found.get(source, [])) if said.lower() in f"{t} {w} {x}".lower()]
    other_apps.whole = lambda user, source, item: next((x + "\n\nThanks!" for n, (_, _, x) in enumerate(found.get(source, [])) if item == f"{source}{n}"), "")


def _pretend_payments() -> None:
    """DEMO_PLANS=1: plans are on, the month's AI is nearly used up, and a payment "arrives" a few seconds after Pay (nothing real)."""
    import threading

    import billing
    import plans

    os.environ.update({"PLANS_ON": "1", "RAZORPAY_KEY_ID": "demo", "RAZORPAY_KEY_SECRET": "demo", "RAZORPAY_WEBHOOK_SECRET": "demo"},
                      **{f"RAZORPAY_PLAN_{p}_{t}": f"plan_{p}_{t}" for p in ("PRO", "MAX") for t in ("MONTH", "YEAR")})
    db.add_usage(world.USER, "ai_units", date.today().replace(day=1).isoformat(), int(os.environ.get("DEMO_USED", "170")))
    subs = {}

    def arrive(sub):
        days = 365 if "YEAR" in sub["plan_id"] else 30
        sub.update(status="active", paid_count=1, current_end=int(time.time()) + days * 86400)
        for n, what in enumerate(("authenticated", "charged") if not sub.get("start_at") else ("authenticated",)):
            billing.handle_event(f"evt_{sub['id']}_{what}", json.dumps({"event": f"subscription.{what}", "created_at": int(time.time()) + n, "payload": {"subscription": {"entity": sub}}}).encode())

    def call(method, path, body=None):
        kind, _, rest = path.strip("/").partition("/")
        if kind == "plans":
            plan, period = rest.lower().split("_")[1:]
            return {"item": {"amount": plans.price(plan, period) * 100}}
        if not rest:
            sub = subs[f"sub_{len(subs) + 1}"] = {"id": f"sub_{len(subs) + 1}", "status": "created", **body}
            threading.Timer(5, arrive, [sub]).start()
            return sub
        sub = subs[rest.split("/")[0]]
        if rest.endswith("/cancel"):
            sub["status"] = "cancelled"
        return sub

    billing._call = call


def _who(request: Request) -> str:
    return token_subject(request) or world.USER


app.dependency_overrides[get_current_user_id] = _who
app.add_middleware(CORSMiddleware, allow_origins=[APP], allow_methods=["*"], allow_headers=["*"], allow_credentials=True)

if __name__ == "__main__":
    import uvicorn

    _seed()
    db.get_user_email = lambda uid: PEOPLE[uid]["email"]
    db.get_first_name = lambda uid: PEOPLE[uid]["user_metadata"]["full_name"]
    _pretend_meetings()
    _pretend_connections()
    _pretend_sharing()
    made_up_apps()
    if os.environ.get("DEMO_PLANS"):
        _pretend_payments()
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("PORT", "8010")), log_level="warning")
