"""
api/routers/admin.py — the admin page's data (frontend/src/pages/AdminPage.tsx)
and the daily report email. Everything is computed from app_event rows
(observability.py) - no paid analytics service.

Who is an admin: the ADMIN_EMAILS list below (hardcoded, not an env var).

  GET  /api/admin/me            {"admin": bool} - shows/hides the Settings link
  GET  /api/admin/overview      ?days=1|7|30&tz=<minutes east of UTC>. The period is whole calendar days in the
                                admin's timezone ("Today" = since midnight). Returns the summary tiles (active
                                people, notes saved, questions, sign-ups), what stopped people (plain words),
                                the people list (active / not active), day by day, AI budget, backups, storage
  GET  /api/admin/users.xlsx    every real account in an Excel file: when they joined and last signed in, when they
                                last used the app, how many days they used it, and how long they have been away
  GET  /api/admin/feedback      ratings (average, how many of each, week by week, common reasons) and
                                reported problems, with a status the admin can change
  PATCH /api/admin/feedback/{id}  mark a report new / seen / fixed
  POST /api/admin/daily-report  cron (X-Cron-Secret): emails yesterday's
                                summary to ALERT_EMAIL and deletes events
                                older than 30 days
"""

import hmac
import logging
import os
import re
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from statistics import median
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

import billing
import db
import email_client
import entitlements
import llm_budget
import nvidia_client
import plans
import observability
import push_notify
from api.routers.feedback import MIN_BEFORE_ASKING
import seats
import test_accounts
from api.auth import get_current_user_id, verified_email
from llm_client import FAST_MODEL_NAME, MODEL_NAME

router = APIRouter()

RETENTION_DAYS = 30

# What each limit means and what the user experiences - shown next to the counts.
LIMIT_INFO = {
    "groq_tokens_per_minute": "Groq free tier: 8K tokens/minute per model. Requests in that minute fall back or get a 'busy' message.",
    "groq_tokens_per_day": "Groq free tier: 200K tokens/day per model. Captures/questions fail until it resets.",
    "ai_unavailable": "Users were told the AI is busy / at its limit (nothing saved; their text was put back).",
    "user_monthly_cap": "A user reached the end of their monthly AI allowance (plans.py).",
    "api_rate_limit": "Too many requests in a minute from one user (api/rate_limit.py).",
    "cohere_rate_limit": "Cohere trial key: 1,000 calls/month, rerank 10/minute. Search used keyword-only.",
    "cohere_rerank_daily_cap": "Our own daily rerank cap (COHERE_RERANK_DAILY_CAP) - search used hybrid order.",
    "nvidia_fallback_failed": "Groq was out of budget and the NVIDIA backup could not take the note either (timeout, 401 = key wrong, 404 = model not available to the key, 429, or not valid JSON). The next model, then Gemini, was tried; the example shows what happened.",
    "not_invited": "Someone signed in who isn't in ALLOWED_EMAILS.",
    "waitlist_blocked": "All the free seats were taken, so this person was sent to the waitlist (their email is saved on it).",
}

# usage-event resource -> the action shown on the page
ACTIONS = {"interactions_logged": "capture", "ai_questions_asked": "question"}


log = logging.getLogger(__name__)

ADMIN_EMAILS = ("sanketyou8@gmail.com", "shahsaakshi25@gmail.com")


def _admins() -> list:
    return list(ADMIN_EMAILS)


def _email_of(user_id: str) -> str:
    """The signed-in account's email: the one Supabase verified for this request's token, else a lookup."""
    return verified_email(user_id) or (db.get_user_email(user_id) or "").lower()


def _is_admin(user_id: str) -> bool:
    try:
        email = _email_of(user_id)
    except Exception:
        # Not "not an admin": the Auth lookup itself failed (check SUPABASE_SERVICE_ROLE_KEY on the server).
        log.exception("admin check: couldn't look up the email for user %s", user_id)
        return False
    if email not in _admins():
        log.warning("admin check: %r is not an admin", email)
        return False
    return True


def require_admin(user_id: str = Depends(get_current_user_id)) -> str:
    if not _is_admin(user_id):
        try:
            who = _email_of(user_id)
        except Exception:
            who = None
        # Says which account was checked, so "wrong account" and "email lookup failed" can be told apart.
        raise HTTPException(403, f"Admins only. You're signed in as {who}, which isn't an admin account."
                            if who else "Admins only - and the server couldn't look up which account this is.")
    return user_id


@router.get("/me")
def me(user_id: str = Depends(get_current_user_id)):
    return {"admin": _is_admin(user_id)}


# Model names that only ever appear in unit tests. They were once flushed into the live table by mistake (tests now cannot),
# and are dropped here too, so a stray one can never show up as real usage.
_FAKE_MODELS = {"m1", "m2", "m3"}


def _events(since: datetime):
    """(events, persisted): the stored events plus whatever this server has seen but not saved yet (or could not save), so
    a failing write can never show up as a page of zeros. `persisted` is False when the table can't be read or written."""
    iso = since.isoformat()
    memory = [e for e in observability.recent_events() if e["created_at"] >= iso]
    try:
        stored, read_ok = db.get_app_events(iso), True
    except Exception:
        stored, read_ok = [], False
    seen = {(e["created_at"][:19], e.get("user_id"), e["kind"], e["name"], e.get("model"), e.get("tokens")) for e in stored}
    extra = [e for e in memory if (e["created_at"][:19], e.get("user_id"), e["kind"], e["name"], e.get("model"), e.get("tokens")) not in seen]
    events = sorted(stored + extra, key=lambda e: e["created_at"])
    return [e for e in events if e.get("model") not in _FAKE_MODELS], read_ok and observability.persisted()


# AI calls with nobody attached, named like the speed tests that were run by hand ("chat", "llm_chain"): no feature uses these names.
_STRAY_STEPS = ("chat", "llm_chain")


def _is_stray(e) -> bool:
    return e.get("kind") == "llm" and not e.get("user_id") and e.get("name") in _STRAY_STEPS


def _day(ts: str) -> str:
    return ts[:10]


# Accounts made for testing (load tests, the "both@myconfia.local" logins...) say nothing about real people, so they are left
# out of every number and list here. One definition, shared with the free-seat count (test_accounts.py).
is_test_account = test_accounts.is_test_account


def parse_ts(ts) -> datetime:
    """ISO timestamp -> datetime. Python 3.9's fromisoformat only accepts 3 or 6 fractional-second digits, and Postgres drops
    trailing zeros ('...12.12345+00:00'), so a person's last-use day came back empty. Pad the fraction to 6 digits first."""
    text = str(ts).replace("Z", "+00:00")
    text = re.sub(r"\.(\d+)", lambda m: "." + (m.group(1) + "000000")[:6], text, count=1)
    return datetime.fromisoformat(text)


def _days_ago(ts, now) -> Optional[int]:
    """Calendar days (UTC dates) between an ISO timestamp and today, or None. Joined on the 1st and now the 14th is 13,
    so "days used" (a count of calendar dates, at most this + 1 including the day joined) never exceeds it by more than one."""
    if not ts:
        return None
    try:
        return max(0, (now.date() - parse_ts(ts).date()).days)
    except ValueError:
        return None


# Words for "where" something went wrong, from a route or area name (error names look like "POST /api/capture (saving a note)").
_AREA_WORDS = [
    ("/api/chat", "processing a message"), ("/api/capture", "saving a note"), ("/api/ask", "answering a question"),
    ("/api/transcribe", "transcribing a voice note"), ("/api/notes", "opening or editing notes"),
    ("/api/tasks", "working with to-dos"), ("/api/lists", "working with lists"), ("/api/initiatives", "working with spaces"),
    ("/api/settings", "changing settings"), ("/api/push", "setting up notifications"), ("/api/feedback", "sending feedback"),
    ("/api/admin", "using the admin page"),
]
# What counts as "using the app": a request, a note/question, or an AI call made for them. Errors, limits and refusals are
# things that happened TO a person, and the admin looking at this page is not a user.
_ACTIVITY_KINDS = ("request", "usage", "llm")


def _area_of(text) -> str:
    text = str(text or "")
    return next((words for prefix, words in _AREA_WORDS if prefix in text), "using the app")


def _is_activity(e) -> bool:
    return e["kind"] in _ACTIVITY_KINDS and "/api/admin" not in e["name"] and not e["name"].startswith("capture_failed")


# Things that STOPPED a person from doing something, in the words the admin should read (kind/name -> title, what they saw).
_STOPPED = {
    "ai_unavailable": ("The AI was too busy", "Nothing was saved or answered; their text was put back so they could try again."),
    "user_daily_cap": ("Reached the daily allowance", "Told to come back tomorrow. To-dos added by hand still work."),
    "user_monthly_cap": ("Reached the monthly allowance", "Told they had used this month's free allowance."),
    "api_rate_limit": ("Sent requests too fast", "Asked to wait a minute, then try again."),
    "not_invited": ("Signed in but not on the invite list", "Saw the 'not on the list yet' screen and could not use the app."),
}
# Limits the app deals with by itself (a backup model takes over, search gets simpler): nobody is stopped, so they are
# not "problems" - they are listed once, under System.
_HANDLED = {
    "groq_tokens_per_minute": "Groq's per-minute limit was reached",
    "groq_tokens_per_day": "A Groq model used up its day",
    "nvidia_fallback_failed": "A backup model failed (another one was tried)",
    "cohere_rate_limit": "Cohere's rate limit was reached (search used keywords)",
    "cohere_rerank_daily_cap": "The daily limit on result re-ranking was reached",
}


# A 404 here is the app asking "is this set up?" and being told no: normal, not a problem.
_EXPECTED_REFUSALS = {("GET /api/push/key", 404), ("GET /api/push/prefs", 404)}


def _is_problem(e) -> bool:
    """What the admin page calls a problem: a crash, a limit that stopped someone, or a request the app turned down. Not a
    problem: things the app dealt with itself (_HANDLED), answers of "no" it is meant to give (_EXPECTED_REFUSALS), and
    visitors that are not signed-in people (a health check, a search-engine bot) asking for a page that does not exist."""
    kind, name = e["kind"], e["name"]
    if kind == "error":
        return True
    if kind == "limit":
        return name in _STOPPED
    if kind == "refused":
        if (name, e.get("status")) in _EXPECTED_REFUSALS:
            return False
        return bool(e.get("user_id")) or " /api/" in name      # a call to a missing API address is worth knowing about
    return False


_SEVERITY = {"broke": 0, "stopped": 1, "refused": 2, "setup": 3}


def _hint(severity, name, status, text, kind_name) -> str:
    """A plain next step for the admin: what probably happened and where to look. "Probably": these are rules of thumb."""
    low = (text or "").lower()
    if kind_name == "ai_unavailable":
        return "Every AI model was busy at once. See System > AI budget and Backup AI; a paid Groq plan removes this."
    if kind_name in ("user_daily_cap", "user_monthly_cap"):
        return "Working as designed. If many people hit it, raise DAILY_CAP_NOTES / DAILY_CAP_QUESTIONS (or the plan limits)."
    if kind_name == "api_rate_limit":
        return "One person sent a lot of requests in a minute. A stuck retry loop in the app can cause this."
    if kind_name == "not_invited":
        return "Add the email to ALLOWED_EMAILS if you want this person in."
    if severity == "setup":
        return ("Not a person: a scheduled job or another website calls an address this version no longer has. Find what calls it "
                "(a GitHub workflow on the default branch, a cron service) and remove or fix it.")
    if severity == "refused":
        return "The app rejected something the person sent (for example an empty note). Only worth fixing if it happens a lot."
    if "timed out" in low or "timeout" in low:
        return "A service answered too slowly (the database or an AI provider). Usually a one-off; if it repeats, check Supabase / Render status."
    if "connection" in low or "errno" in low:
        return "The connection dropped between the app and the server, often the person's network. A one-off unless it repeats."
    return "Search the reference code in the Render logs (Dashboard > Logs) to see the full error and where it happened."


def _issues(in_range, hidden, label) -> list:
    """What went wrong, grouped by cause: what happened, where, how often, to whom (and which time), what they saw, and a
    next step. Each group keeps its most recent occurrences so the admin can open one up."""
    groups = {}
    for e in in_range:
        if not _is_problem(e):
            continue
        kind, name, d, status = e["kind"], e["name"], e.get("detail") or {}, e.get("status")
        cause = at = None
        if kind == "error":
            severity = "broke"
            if d.get("source") == "frontend":
                where = name.replace("app screen ", "screen ", 1)
                title, impact = "A screen in the app crashed", "The screen stopped working for them."
            else:
                where = re.sub(r"\s*\(.*\)\s*$", "", name)
                area = _area_of(name)
                title, impact = f"Something broke while {area}", "They saw an error message with a reference code."
            cause = f"{d.get('type') or 'Error'}: {d.get('message') or ''}".strip(": ")
            at = d.get("at")
            key = ("error", where, d.get("type"), (d.get("message") or "")[:60])
        elif kind == "limit":
            severity = "stopped"
            title, impact = _STOPPED[name]
            where = d.get("route")
            if name == "ai_unavailable":
                title = f"The AI was too busy while {_area_of(where) if where else 'processing a message'}"
            key = ("limit", name, where)
        else:
            area = _area_of(name)
            where, cause = name, f"{status}: {d.get('message') or ''}".strip(": ")
            if e.get("user_id"):
                severity = "refused"
                title, impact = f"The app said no while {area}", f"The app said no (status {status}), so the action did not happen."
            else:
                severity = "setup"
                title, impact = "Something outside the app called an address that does not exist", "Not a person: a scheduled job or another website. Nobody saw anything."
            key = ("refused", name, status, d.get("message"))
        g = groups.setdefault(key, {"count": 0, "people": Counter(), "first": e["created_at"], "last": None, "refs": [], "occ": [],
                                    "severity": severity, "title": title, "impact": impact, "where": where, "cause": cause, "at": at,
                                    "name": name if kind == "limit" else None, "status": status})
        g["count"] += 1
        g["last"] = e["created_at"]
        who = d.get("email") or (label(e["user_id"]) if e.get("user_id") and e["user_id"] not in hidden else None)
        if who:
            g["people"][who] += 1
        if e.get("error_id") and len(g["refs"]) < 3 and e["error_id"] not in g["refs"]:
            g["refs"].append(e["error_id"])
        g["occ"].append({"at": e["created_at"], "who": who, "ref": e.get("error_id"), "status": status})
    rows = []
    for g in groups.values():
        rows.append({
            "severity": g["severity"], "title": g["title"], "impact": g["impact"], "where": g["where"], "cause": g["cause"], "at": g["at"],
            "hint": _hint(g["severity"], g["name"] or "", g["status"], g["cause"], g["name"]),
            "count": g["count"], "people": len(g["people"]),
            "who": [{"who": w, "count": c} for w, c in g["people"].most_common(5)],
            "first": g["first"], "last": g["last"], "refs": g["refs"], "occurrences": list(reversed(g["occ"]))[:8],
        })
    return sorted(rows, key=lambda r: (_SEVERITY[r["severity"]], -r["people"], -r["count"]))[:15]


def _overview(days: int, tz: int = 0, rolling: bool = False) -> dict:
    """`tz`: minutes east of UTC (India = 330). The period is whole calendar days in that timezone, so "Today" is today
    since midnight - not "the last 24 hours" - and "7 days" is today plus the six days before it. `rolling` (the nightly
    email, which runs at any hour) uses the last `days` x 24 hours instead."""
    now = datetime.now(timezone.utc)
    tz = max(-840, min(840, int(tz or 0)))
    offset = timedelta(minutes=tz)
    local_now = now + offset
    if rolling:
        since = now - timedelta(days=days)
        local_start = (since + offset).replace(hour=0, minute=0, second=0, microsecond=0)
    else:
        local_start = (local_now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
        since = local_start - offset
    events, persisted = _events(min(since, now.replace(hour=0, minute=0, second=0, microsecond=0)))
    today = now.date().isoformat()
    local_day = lambda ts: (parse_ts(ts) + offset).date().isoformat()
    try:
        accounts = db.get_all_users()
    except Exception:
        accounts = {}
    hidden = {uid for uid, a in accounts.items() if is_test_account(a["email"])}
    accounts = {uid: a for uid, a in accounts.items() if uid not in hidden}
    # Everything below counts real people only: what a test account did (and the stray speed-test AI calls with nobody
    # attached) is left out. The AI budget further down still uses ALL calls - those really do use up the day's allowance.
    in_range = [e for e in events if e["created_at"] >= since.isoformat() and e.get("user_id") not in hidden and not _is_stray(e)]
    emails = {uid: a["email"] for uid, a in accounts.items()}
    label = lambda uid: emails.get(uid, uid or "(system)")
    try:
        storage = {r["user_id"]: {k: v for k, v in r.items() if k != "user_id"} for r in db.get_storage_by_user() if r["user_id"] not in hidden}
        storage_ok = True
    except Exception:   # migration 43 not applied yet
        storage, storage_ok = {}, False

    # ---- what people saved, counted from the data itself (so notes added any way - typed, voice, Claude - are all counted) ----
    def saved_rows(fn):
        try:
            return [r for r in fn(since.isoformat()) if r.get("user_id") not in hidden and r["created_at"] >= since.isoformat()]
        except Exception:
            return None   # the table could not be read: fall back to what the events say, or show a dash
    note_rows, task_rows = saved_rows(db.get_notes_since), saved_rows(db.get_tasks_since)

    # ---- AI budget today ----
    snap = llm_budget.snapshot()
    budget = []
    # Every model in use has its own daily budget (the safety check runs on a
    # third one) - list them all, the two main ones first.
    models = [MODEL_NAME, FAST_MODEL_NAME]
    models += sorted(({e["model"] for e in events if e["kind"] == "llm" and e["model"] and not (e.get("detail") or {}).get("fallback")} | set(snap)) - set(models))
    for model in models:
        logged = sum(e["tokens"] or 0 for e in events if e["kind"] == "llm" and e["model"] == model and _day(e["created_at"]) == today)
        state = snap.get(model, {})
        used = max(logged, state.get("used_today", 0) if state.get("day") == today else 0)
        blocked = state.get("blocked_until", 0) > time.time()
        budget.append({
            "model": model, "used": used, "limit": llm_budget.DAILY_TOKEN_LIMIT,
            "left": max(0, llm_budget.DAILY_TOKEN_LIMIT - used), "blocked": blocked,
            "minute_left": state.get("remaining"),
        })
    left = {b["model"]: b["left"] for b in budget}

    # ---- what one capture / question costs, per model (from real requests) ----
    req_action, req_tokens = {}, defaultdict(Counter)
    for e in in_range:
        req = (e.get("detail") or {}).get("req")
        if not req:
            continue
        if e["kind"] == "usage" and e["name"] in ACTIONS:
            req_action[req] = ACTIONS[e["name"]]
        elif e["kind"] == "llm":
            req_tokens[req][e["model"]] += e["tokens"] or 0
    capacity = []
    for action in ("capture", "question"):
        reqs = [req_tokens[r] for r, a in req_action.items() if a == action and req_tokens[r]]
        if not reqs:
            capacity.append({"action": action, "samples": 0, "avg_tokens": {}, "left_today": None})
            continue
        avg = {m: round(sum(r[m] for r in reqs) / len(reqs)) for m in {m for r in reqs for m in r}}
        left_today = min((left.get(m, 0) // t for m, t in avg.items() if t), default=None)
        capacity.append({"action": action, "samples": len(reqs), "avg_tokens": avg, "left_today": left_today})

    # ---- notes: how many were sent, how many went through, and why the others did not ----
    sent = sum(1 for e in in_range if e["kind"] == "usage" and e["name"] == "interactions_logged")
    saved = sum(1 for e in in_range if e["kind"] == "usage" and e["name"] == "capture_saved")
    failed_notes = [e for e in in_range if e["kind"] == "usage" and e["name"] == "capture_failed"]
    notes_outcome = {
        "sent": sent, "saved": saved, "failed": len(failed_notes),
        # sent before outcomes were recorded (or still being processed): neither saved nor failed is known
        "unknown": max(0, sent - saved - len(failed_notes)),
        "reasons": [{"reason": r, "count": c} for r, c in Counter((e.get("detail") or {}).get("reason") or "error" for e in failed_notes).most_common()],
    }

    # ---- the backup AI (NVIDIA): how often Groq could not take a note, and what happened to it instead ----
    used = [e for e in in_range if e["kind"] == "llm" and (e.get("detail") or {}).get("fallback")]
    failed = [e for e in in_range if e["kind"] == "limit" and e["name"] == "nvidia_fallback_failed"]
    fallback = {
        "enabled": nvidia_client.available(),
        "notes": sum(1 for e in used if e["name"] == "extraction"),
        # every step the backups took over (note reading, answers, the safety check, ...), by name
        "steps": [{"step": n, "count": c} for n, c in Counter(e["name"] for e in used).most_common()],
        "calls": len(used),
        "failed": len(failed),
        "logged": sum(1 for e in in_range if e["kind"] == "usage" and e["name"] == "interactions_logged"),
        "groq_refused": sum(1 for e in in_range if e["kind"] == "limit" and e["name"] in ("groq_tokens_per_minute", "groq_tokens_per_day")),
        "tokens": sum(e["tokens"] or 0 for e in used),
        "last_used": max((e["created_at"] for e in used), default=None),
        "last_failed": max((e["created_at"] for e in failed), default=None),
        "last_failure": next(((e.get("detail") or {}).get("message") or (e.get("detail") or {}).get("error") for e in reversed(failed)), None),
        "models": [{"model": m, "notes": n} for m, n in Counter(e["model"] for e in used).most_common()],
    }

    # ---- per feature ----
    feats = defaultdict(lambda: {"calls": 0, "tokens": 0, "ms": []})
    for e in in_range:
        if e["kind"] in ("llm", "cohere"):
            f = feats[(e["kind"], e["name"], e["model"] or "cohere")]
            f["calls"] += 1
            f["tokens"] += e["tokens"] or 0
            if e["duration_ms"] is not None:
                f["ms"].append(e["duration_ms"])
    features = sorted(
        ({"kind": k, "feature": n, "model": m, "calls": v["calls"], "tokens": v["tokens"],
          "avg_tokens": round(v["tokens"] / v["calls"]) if v["calls"] else 0,
          "median_ms": round(median(v["ms"])) if v["ms"] else None}
         for (k, n, m), v in feats.items()),
        key=lambda f: -f["tokens"],
    )

    # ---- per user ----
    users = defaultdict(lambda: {"captures": 0, "captures_saved": 0, "captures_failed": 0, "questions": 0, "tokens": 0, "requests": 0, "errors": 0,
                                 "limits": 0, "last_seen": None, "by_feature": Counter()})
    active_ids = set()   # people who actually used the app in this period (see _is_activity)
    for e in in_range:
        uid = e.get("user_id")
        if not uid or uid in hidden:
            continue
        u = users[uid]
        if _is_activity(e):
            active_ids.add(uid)
            u["last_seen"] = max(u["last_seen"] or "", e["created_at"])
        if e["kind"] == "usage":
            key = {"interactions_logged": "captures", "capture_saved": "captures_saved", "capture_failed": "captures_failed",
                   "ai_questions_asked": "questions"}.get(e["name"])
            if key:
                u[key] += 1
        elif e["kind"] == "llm":
            u["tokens"] += e["tokens"] or 0
            u["by_feature"][e["name"]] += e["tokens"] or 0
        elif e["kind"] == "request":
            u["requests"] += 1
        elif e["kind"] == "error":
            u["errors"] += 1
        elif e["kind"] == "limit":
            u["limits"] += 1
    period = entitlements._current_period()
    user_rows = []
    for uid, u in users.items():
        monthly = {}
        for resource, action in ACTIONS.items():
            try:
                monthly[action] = {"used": db.get_usage_count(uid, resource, period),
                                   "cap": None}
            except Exception:
                monthly[action] = None
        user_rows.append({"user_id": uid, "email": label(uid), **u, "monthly": monthly,
                          "by_feature": dict(u["by_feature"].most_common(6)), "storage": storage.get(uid)})
    user_rows.sort(key=lambda r: -r["tokens"])

    # ---- accounts that did nothing in this period ----
    inactive = sorted(
        ({"user_id": uid, "email": a["email"], "joined": a["created_at"][:10] or None,
          "last_sign_in": a["last_sign_in_at"], "storage": storage.get(uid),
          "days_since_joined": _days_ago(a["created_at"], now), "days_since_sign_in": _days_ago(a["last_sign_in_at"], now)}
         for uid, a in accounts.items() if uid not in users),
        key=lambda r: r["last_sign_in"] or "",
    )

    # ---- limits ----
    lim = defaultdict(lambda: {"count": 0, "last": None, "users": Counter()})
    for e in in_range:
        if e["kind"] == "limit":
            l = lim[e["name"]]
            l["count"] += 1
            l["last"] = e["created_at"]
            if e.get("user_id") and e["user_id"] not in hidden:
                l["users"][label(e["user_id"])] += 1
    limits = sorted(
        ({"name": n, "count": v["count"], "last": v["last"], "info": LIMIT_INFO.get(n, ""),
          "top_users": [u for u, _ in v["users"].most_common(3)]} for n, v in lim.items()),
        key=lambda l: -l["count"],
    )

    # ---- errors ----
    errors = [
        {"at": e["created_at"], "where": e["name"], "error_id": e["error_id"], "status": e["status"],
         "type": (e.get("detail") or {}).get("type"), "message": (e.get("detail") or {}).get("message"),
         "user": label(e.get("user_id")) if e.get("user_id") else None}
        for e in reversed(in_range) if e["kind"] == "error"
    ][:50]

    # ---- what stopped people, in plain words; and what the app handled by itself ----
    issues = _issues(in_range, hidden, label)
    handled_counts = Counter(e["name"] for e in in_range if e["kind"] == "limit" and e["name"] in _HANDLED)
    handled = [{"title": _HANDLED[n], "count": c} for n, c in handled_counts.most_common()]

    # ---- per day (calendar days in the admin's timezone, quiet days included) ----
    daily = {(local_start + timedelta(days=i)).date().isoformat(): {"active": set(), "notes": 0, "todos": 0, "items": 0, "questions": 0, "problems": 0}
             for i in range((local_now.date() - local_start.date()).days + 1)}
    for e in in_range:
        d = daily.get(local_day(e["created_at"]))
        if d is None:
            continue
        uid = e.get("user_id")
        if _is_activity(e) and uid and uid not in hidden:
            d["active"].add(uid)
        if e["kind"] == "usage" and e["name"] == "ai_questions_asked":
            d["questions"] += 1
        elif note_rows is None and e["kind"] == "usage" and e["name"] == "capture_saved":
            d["notes"] += 1
        elif _is_problem(e):
            d["problems"] += 1
    for r in note_rows or []:
        if (d := daily.get(local_day(r["created_at"]))) is not None:
            d["notes"] += 1
    for r in task_rows or []:
        if (d := daily.get(local_day(r["created_at"]))) is not None:
            d["items" if r.get("list_id") else "todos"] += 1

    requests = [e for e in in_range if e["kind"] == "request"]
    slow = sorted((e["duration_ms"] or 0 for e in requests), reverse=True)

    # ---- the few numbers an owner reads first ----
    failed_notes_real = [e for e in failed_notes if (e.get("detail") or {}).get("reason") != "cancelled by the person"]
    summary = {
        "accounts": len(accounts),
        "active": len(active_ids),
        "new_signups": sum(1 for a in accounts.values() if a["created_at"] and a["created_at"] >= since.isoformat()),
        "notes_sent": sent, "notes_saved": len(note_rows) if note_rows is not None else saved, "notes_failed": len(failed_notes_real),
        "todos_saved": sum(1 for r in task_rows if not r.get("list_id")) if task_rows is not None else None,
        "list_items_saved": sum(1 for r in task_rows if r.get("list_id")) if task_rows is not None else None,
        "questions": sum(1 for e in in_range if e["kind"] == "usage" and e["name"] == "ai_questions_asked"),
        "stopped_people": len({e["user_id"] for e in in_range if e.get("user_id") and e["user_id"] not in hidden and _is_problem(e)}),
        "problems": sum(1 for e in in_range if _is_problem(e)),
    }

    # ---- people: who used the app in this period (and what they did), then who did not ----
    def stored_of(uid):
        st = storage.get(uid)
        if not st:
            return None
        return {"notes": st.get("notes") or 0, "tasks": st.get("tasks") or 0,
                "kb": round(((st.get("note_bytes") or 0) + (st.get("task_bytes") or 0) + (st.get("document_bytes") or 0) + (st.get("index_bytes") or 0)) / 1024)}

    problems_by_user = Counter(e["user_id"] for e in in_range if e.get("user_id") and _is_problem(e))
    people = []
    for uid, a in accounts.items():
        u = users.get(uid)
        is_active = uid in active_ids
        people.append({
            "email": a["email"], "active": is_active,
            "joined": a["created_at"][:10] or None,
            "last_seen": u["last_seen"] if is_active else None,
            "last_sign_in": a["last_sign_in_at"],
            "notes": u["captures"] if u else 0, "questions": u["questions"] if u else 0,
            "problems": problems_by_user.get(uid, 0),
            "stored": stored_of(uid),
        })
    people.sort(key=lambda r: (not r["active"], -(parse_ts(r["last_seen"]).timestamp() if r["last_seen"] else 0),
                               -(parse_ts(r["last_sign_in"]).timestamp() if r["last_sign_in"] else 0)))
    return {
        "days": days,
        "since": since.isoformat(),
        "summary": summary,
        "people": people[:300],
        "issues": issues,
        "handled": handled,
        "generated_at": now.isoformat(),
        "persisted": persisted,
        "data_health": {**observability.health(), "events_counted": len(events),
                        "latest_event_at": events[-1]["created_at"] if events else None},
        "budget": budget,
        "capacity": capacity,
        "fallback": fallback,
        "notes_outcome": notes_outcome,
        "features": features,
        "users": user_rows,
        "inactive": inactive,
        "storage": {"available": storage_ok, **{k: sum(r.get(k) or 0 for r in storage.values()) for k in (
            "notes", "note_bytes", "tasks", "task_bytes", "documents", "document_bytes", "index_chunks", "index_bytes")}},
        "accounts": len(accounts),
        "hidden_accounts": len(hidden),
        "limits": limits,
        "errors": errors,
        "daily": [{"day": k, "active": len(v["active"]), "notes": v["notes"], "todos": v["todos"], "items": v["items"],
                   "questions": v["questions"], "problems": v["problems"]} for k, v in sorted(daily.items())],
        "setup": {"push": push_notify.configured()},
        "totals": {
            "requests": len(requests),
            "failed_requests": sum(1 for e in requests if (e["status"] or 0) >= 500),
            "p95_ms": slow[len(slow) // 20] if slow else None,
            "active_users": len(active_ids),
        },
    }


@router.get("/overview")
def overview(days: int = 7, tz: int = 0, _: str = Depends(require_admin)):
    return _overview(max(1, min(days, RETENTION_DAYS)), tz)


def _users_table(include_test: bool = False) -> list:
    """One row per real account, for the Excel export."""
    now = datetime.now(timezone.utc)
    accounts = db.get_all_users()
    try:
        events = db.get_app_events((now - timedelta(days=RETENTION_DAYS)).isoformat())
    except Exception:
        events = [e for e in observability.recent_events()]
    try:
        notes = db.get_note_dates()
    except Exception:
        notes = []
    try:
        storage = {r["user_id"]: r for r in db.get_storage_by_user()}
        storage_ok = True
    except Exception:
        storage, storage_ok = {}, False
    # Outcomes (saved / didn't go through) are recorded only since they were introduced; "sent" goes back 30 days. So the
    # sent notes are split at the moment tracking began, and only the later ones can be compared with saved / failed.
    tracking_since = min((e["created_at"] for e in events if e["kind"] == "usage" and e["name"] in ("capture_saved", "capture_failed")), default=None)
    seen_days, last_event, counts = defaultdict(set), {}, defaultdict(Counter)
    for e in events:
        uid = e.get("user_id")
        if not uid or e["kind"] in ("refused", "client_error"):
            continue
        seen_days[uid].add(_day(e["created_at"]))
        last_event[uid] = max(last_event.get(uid, ""), e["created_at"])
        if e["kind"] == "usage" and e["name"] in ACTIONS:
            counts[uid][ACTIONS[e["name"]]] += 1
        elif e["kind"] == "usage" and e["name"] in ("capture_saved", "capture_failed"):
            counts[uid][e["name"]] += 1
        if e["kind"] == "usage" and e["name"] == "interactions_logged" and tracking_since and e["created_at"] >= tracking_since:
            counts[uid]["sent_tracked"] += 1
        elif e["kind"] == "llm":
            counts[uid]["tokens"] += e["tokens"] or 0
    # Days they used the app, for good: the permanent per-day record (schema.sql section 49) plus what the 30 days of events
    # and the saved notes still show - so history from before that table existed is not lost.
    try:
        ever = defaultdict(set)
        for r in db.get_activity_days():
            ever[r["user_id"]].add(str(r["day"])[:10])
    except Exception:
        ever = defaultdict(set)
    note_days, last_note = defaultdict(set), {}
    for n in notes:
        uid, at = n.get("user_id"), n.get("created_at") or ""
        if uid and at:
            note_days[uid].add(_day(at))
            last_note[uid] = max(last_note.get(uid, ""), at)
    for uid, days_ in note_days.items():
        ever[uid] |= days_
    for uid, days_ in seen_days.items():
        ever[uid] |= days_
    rows = []
    for uid, a in accounts.items():
        if not include_test and is_test_account(a["email"]):
            continue
        used = [t for t in (last_event.get(uid), last_note.get(uid)) if t]
        last_used = max(used) if used else None
        idle = _days_ago(last_used or a["last_sign_in_at"], now)
        signed_in = a["last_sign_in_at"]
        if not signed_in:
            status = "Never signed in"
        elif idle is None or idle >= 30:
            status = "Inactive (30+ days)"
        elif idle >= 8:
            status = "Quiet (8-30 days)"
        else:
            status = "Active (last 7 days)"
        st = storage.get(uid) or {}
        age = _days_ago(a["created_at"], now)
        rows.append({
            "email": a["email"], "status": status,
            "joined": a["created_at"][:10] or None,
            "days_as_member": age + 1 if age is not None else None,     # joined on the 1st, today the 14th: 14 days
            "last_sign_in": (signed_in or "")[:10] or None, "days_since_sign_in": _days_ago(signed_in, now),
            "last_used": (last_used or "")[:10] or None, "days_since_last_use": _days_ago(last_used, now) if last_used else None,
            "days_used": len(ever.get(uid, ())), "days_with_a_note": len(note_days.get(uid, ())),
            # No row at all means nothing is stored for them (they have none, or deleted them): 0, not blank.
            "notes": st.get("notes", 0 if storage_ok else len(note_days.get(uid, ()))), "tasks": st.get("tasks", 0 if storage_ok else None),
            "captures_30": counts[uid]["capture"],
            "tracking_since": (tracking_since or "")[:10] or None,
            "sent_before_tracking": counts[uid]["capture"] - counts[uid]["sent_tracked"], "sent_tracked": counts[uid]["sent_tracked"],
            "saved_30": counts[uid]["capture_saved"], "failed_30": counts[uid]["capture_failed"],
            "in_progress": max(0, counts[uid]["sent_tracked"] - counts[uid]["capture_saved"] - counts[uid]["capture_failed"]),
            "questions_30": counts[uid]["question"], "tokens_30": counts[uid]["tokens"],
            "stored_kb": round(((st.get("note_bytes") or 0) + (st.get("task_bytes") or 0) + (st.get("document_bytes") or 0) + (st.get("index_bytes") or 0)) / 1024) if st else None,
        })
    order = {"Active (last 7 days)": 0, "Quiet (8-30 days)": 1, "Inactive (30+ days)": 2, "Never signed in": 3}
    rows.sort(key=lambda r: (order[r["status"]], r["days_since_last_use"] if r["days_since_last_use"] is not None else 10**6))
    return rows


XLSX_COLUMNS = [
    ("Email", "email", 34), ("Status", "status", 24),
    ("Joined", "joined", 12), ("Days as a member (the day joined counts as day 1)", "days_as_member", 16),
    ("Last login (a fresh sign-in; the app keeps you signed in, so this can be older than your last use)", "last_sign_in", 22), ("Days since last login", "days_since_sign_in", 12),
    ("Last used the app (any activity)", "last_used", 16), ("Days since last use", "days_since_last_use", 12),
    ("Days used (all time)", "days_used", 12), ("Days a note was saved (all time)", "days_with_a_note", 16),
    ("Notes stored now", "notes", 10), ("To-dos stored now", "tasks", 10),
    ("Notes sent (last 30 days)", "captures_30", 12),
    ("...sent before result tracking began (result unknown)", "sent_before_tracking", 18), ("...sent since result tracking began", "sent_tracked", 16),
    ("...of those: saved", "saved_30", 12), ("...of those: did not go through", "failed_30", 14), ("...of those: no result (cancelled / in progress)", "in_progress", 16),
    ("Questions asked (last 30 days)", "questions_30", 13),
    ("AI tokens (last 30 days)", "tokens_30", 12), ("Stored (KB)", "stored_kb", 10),
]


def users_workbook(rows: list) -> bytes:
    from io import BytesIO

    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    def sheet(ws, title, data):
        ws.title = title
        ws.append([c[0] for c in XLSX_COLUMNS])
        for r in data:
            ws.append([r[c[1]] for c in XLSX_COLUMNS])
        for i, (_, _, width) in enumerate(XLSX_COLUMNS, 1):
            ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = width
        for cell in ws[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="3B3A36")
            cell.alignment = Alignment(wrap_text=True, vertical="center")
        ws.row_dimensions[1].height = 42
        ws.freeze_panes = "B2"
        ws.auto_filter.ref = ws.dimensions
    sheet(wb.active, "All users", rows)
    sheet(wb.create_sheet(), "Inactive", [r for r in rows if r["status"].startswith(("Inactive", "Never"))])
    since = next((r["tracking_since"] for r in rows if r.get("tracking_since")), None)
    about = wb.create_sheet("About these columns")
    about.column_dimensions["A"].width = 120
    for line in [
        "Notes sent: every time a note was sent in the last 30 days, counted when it was sent - even if it was deleted later.",
        f"Result tracking began {since}: from then on each note also records whether it was saved or did not go through (and why)." if since
        else "Result tracking has not recorded anything yet.",
        "So only the notes sent since tracking began can be compared with saved / did not go through; earlier ones have no recorded result.",
        "No result (cancelled / in progress): sent since tracking began but neither saved nor failed - e.g. the person pressed Stop.",
        "Notes stored now / To-dos stored now: what exists in the database today (deleted notes are not counted).",
        "Last login is a fresh sign-in; Last used the app is any activity. The app keeps people signed in, so use can be later than login.",
        "Days used (all time): days with any activity, kept permanently (and rebuilt from older records and saved notes where possible).",
    ]:
        about.append([line])
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


@router.get("/users.xlsx")
def users_xlsx(include_test: bool = False, _: str = Depends(require_admin)):
    from fastapi.responses import Response

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return Response(
        users_workbook(_users_table(include_test)),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="myconfia-users-{stamp}.xlsx"'},
    )


MONTHS_SHOWN = 24


def _monthly(tz: int = 0) -> dict:
    """Month by month, for good: built from the data itself (accounts, notes, to-dos, the per-day "used the app" record and
    the monthly question counters), none of which is deleted after 30 days like the detailed events are. `tz` as in _overview.
    Problems are not here: those details are only kept for 30 days (see Overview)."""
    now = datetime.now(timezone.utc)
    offset = timedelta(minutes=max(-840, min(840, int(tz or 0))))
    this_month = (now + offset).strftime("%Y-%m")
    try:
        accounts = db.get_all_users()
    except Exception:
        accounts = {}
    real = {uid: a for uid, a in accounts.items() if not is_test_account(a["email"])}
    month_of = lambda ts: (parse_ts(ts) + offset).strftime("%Y-%m")

    def read(fn, *args):
        try:
            return fn(*args)
        except Exception:
            return None   # that table is not available (a migration has not been run): its columns show a dash
    notes = read(db.get_note_dates)
    tasks = read(db.get_tasks_since, "1970-01-01T00:00:00+00:00")
    days = read(db.get_activity_days)
    asked = read(db.get_monthly_usage, "ai_questions_asked")

    joined = Counter(month_of(a["created_at"]) for a in real.values() if a["created_at"])
    note_count = Counter(month_of(n["created_at"]) for n in notes or [] if n.get("user_id") in real and n.get("created_at"))
    todo_count = Counter(month_of(t["created_at"]) for t in tasks or [] if t.get("user_id") in real and not t.get("list_id") and t.get("created_at"))
    item_count = Counter(month_of(t["created_at"]) for t in tasks or [] if t.get("user_id") in real and t.get("list_id") and t.get("created_at"))
    asked_count = Counter()
    for r in asked or []:
        if r.get("user_id") in real:
            asked_count[str(r["period"])[:7]] += r.get("count") or 0
    active = defaultdict(set)
    for r in days or []:
        if r.get("user_id") in real:
            active[str(r["day"])[:7]].add(r["user_id"])

    seen = set(joined) | set(note_count) | set(todo_count) | set(item_count) | set(asked_count) | set(active) | {this_month}
    first = min(seen)
    months, key = [], first
    while key <= this_month:
        months.append(key)
        year, month = int(key[:4]), int(key[5:])
        key = f"{year + (month == 12)}-{1 if month == 12 else month + 1:02d}"
    rows = []
    for i, m in enumerate(months):
        before = active.get(months[i - 1], set()) if i else set()
        mine = active.get(m, set())
        rows.append({
            "month": m, "partial": m == this_month,
            "accounts": sum(c for k, c in joined.items() if k <= m),
            "new_signups": joined.get(m, 0),
            "active": len(mine) if days is not None else None,
            "came_back": len(mine & before) if days is not None else None,
            "was_active_before": len(before) if days is not None else None,
            "notes": note_count.get(m, 0) if notes is not None else None,
            "todos": todo_count.get(m, 0) if tasks is not None else None,
            "list_items": item_count.get(m, 0) if tasks is not None else None,
            "questions": asked_count.get(m, 0) if asked is not None else None,
        })
    return {"months": list(reversed(rows))[:MONTHS_SHOWN], "generated_at": now.isoformat()}


@router.get("/monthly")
def monthly(tz: int = 0, _: str = Depends(require_admin)):
    return _monthly(tz)


def _feedback(days: int) -> dict:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    try:
        rows = db.get_feedback(since.isoformat(), include_snoozes=True)
    except Exception:   # schema.sql section 47 not applied yet
        return {"available": False, "days": days}
    try:
        all_users = db.get_all_users()
        emails = {uid: a["email"] for uid, a in all_users.items()}
    except Exception:
        all_users, emails = {}, {}
    # Why is there so little feedback? People are only asked after their 5th saved note (feedback.py), so say how many
    # people have got that far - and how many were asked and said "Not now".
    real = {uid for uid, a in all_users.items() if not is_test_account(a["email"])}
    try:
        notes_per_person = Counter(n["user_id"] for n in db.get_note_dates() if n.get("user_id") in real)
    except Exception:
        notes_per_person = Counter()
    asking = {
        "after_notes": MIN_BEFORE_ASKING,
        "accounts": len(real),
        "reached": sum(1 for c in notes_per_person.values() if c >= MIN_BEFORE_ASKING),
        "not_now": sum(1 for r in rows if r["kind"] == "snooze"),
    }
    rows = [r for r in rows if r["kind"] != "snooze"]
    ratings = [r for r in rows if r["kind"] == "rating" and r.get("rating")]
    counts = Counter(r["rating"] for r in ratings)
    weeks: dict = defaultdict(list)
    for r in ratings:
        d = parse_ts(r["created_at"]).date()
        weeks[(d - timedelta(days=d.weekday())).isoformat()].append(r["rating"])
    reasons = Counter(t for r in rows for t in (r.get("tags") or []))
    return {
        "available": True,
        "days": days,
        "asking": asking,
        "ratings": {
            "count": len(ratings),
            "average": round(sum(r["rating"] for r in ratings) / len(ratings), 2) if ratings else None,
            "counts": {str(n): counts.get(n, 0) for n in (1, 2, 3, 4)},
            "weekly": [{"week": w, "count": len(v), "average": round(sum(v) / len(v), 2)} for w, v in sorted(weeks.items())],
        },
        "by_rating": {str(n): [{"user": emails.get(r["user_id"], r["user_id"]), "at": r["created_at"], "message": r.get("message")}
                               for r in ratings if r["rating"] == n] for n in (4, 3, 2, 1)},
        "reasons": [{"tag": t, "count": c} for t, c in reasons.most_common()],
        "open_issues": sum(1 for r in rows if r["kind"] == "issue" and r["status"] == "new"),
        "items": [
            {
                "id": r["id"], "at": r["created_at"], "kind": r["kind"], "rating": r.get("rating"), "tags": r.get("tags") or [],
                "message": r.get("message"), "screen": r.get("screen"), "status": r["status"],
                "user": emails.get(r["user_id"], r["user_id"]), "context": r.get("context") or {},
            }
            for r in rows[:100]
        ],
    }


@router.get("/feedback")
def feedback(days: int = 30, _: str = Depends(require_admin)):
    return _feedback(max(1, min(days, 3650)))


@router.patch("/feedback/{feedback_id}")
def set_feedback_status(feedback_id: int, body: dict, _: str = Depends(require_admin)):
    status = (body or {}).get("status")
    if status not in ("new", "seen", "fixed"):
        raise HTTPException(400, "status must be new, seen or fixed")
    db.update_feedback_status(feedback_id, status)
    return {"ok": True}


# Sources that are the owner looking at their own page (open the link with ?src=me): never counted.
_OWN_SOURCES = {"me", "test", "owner"}
_FUNNEL_STEPS = ("landing", "try", "cta", "login", "signup_start")


def _funnel(events: list, real: dict, now: datetime) -> dict:
    """How many different people got how far: opened the landing page, tapped a button, opened sign-in, started signing up, and
    how many real accounts were made. Per day for a week, in total for 30 days, and by where the link was shared."""
    ticks = [e for e in events if e["kind"] == "funnel" and e["name"] in _FUNNEL_STEPS
             and (e.get("detail") or {}).get("src", "") not in _OWN_SOURCES and (e.get("detail") or {}).get("v")]

    def distinct(rows, step):
        return len({(r["detail"]["v"]) for r in rows if r["name"] == step})

    def accounts_since(iso):
        return sum(1 for a in real.values() if (a["created_at"] or "") >= iso)

    since30 = (now - timedelta(days=30)).isoformat()
    totals = {step: distinct(ticks, step) for step in _FUNNEL_STEPS}
    totals["accounts"] = accounts_since(since30)
    days = []
    for back in range(6, -1, -1):
        day = (now - timedelta(days=back)).date().isoformat()
        rows = [e for e in ticks if e["created_at"][:10] == day]
        days.append({"day": day, **{step: distinct(rows, step) for step in _FUNNEL_STEPS},
                     "accounts": sum(1 for a in real.values() if (a["created_at"] or "")[:10] == day)})
    by_src = defaultdict(list)
    for e in ticks:
        by_src[e["detail"].get("src") or "(no source)"].append(e)
    sources = sorted(({"src": k, "landing": distinct(v, "landing"), "cta": distinct(v, "cta"), "signup_start": distinct(v, "signup_start")}
                      for k, v in by_src.items()), key=lambda r: -r["landing"])[:12]
    first = min((e["created_at"] for e in ticks), default=None)
    return {"totals": totals, "days": days, "sources": sources, "since": first}


def _launch(tz: int = 0) -> dict:
    """The launch tab: who has taken a free seat, how they are getting on, who is waiting, and anyone not accounted for. Every
    person who signs up lands in exactly one list here, so nobody can go missing. Test accounts are left out of all of it."""
    now = datetime.now(timezone.utc)
    tz = max(-840, min(840, int(tz or 0)))
    offset = timedelta(minutes=tz)
    local_start = (now + offset).replace(hour=0, minute=0, second=0, microsecond=0)
    today_from = (local_start - offset).isoformat()
    try:
        accounts = db.get_all_users()
    except Exception:
        accounts = {}
    hidden = {uid for uid, a in accounts.items() if is_test_account(a["email"])}
    real = {uid: a for uid, a in accounts.items() if uid not in hidden}
    problem = None
    try:
        claims = db.get_seat_claims()
    except Exception as e:  # noqa: BLE001
        claims, problem = [], f"The seat table could not be read ({str(e)[:120]}). Run scripts/migration_53_seats.sql in the Supabase SQL editor."
    try:
        wait = db.get_waitlist()
    except Exception as e:  # noqa: BLE001
        wait = []
        problem = problem or f"The waitlist table could not be read ({str(e)[:120]}). Run scripts/migration_53_seats.sql in the Supabase SQL editor."
    claim_of = {c["user_id"]: c for c in claims}
    cap = seats.cap()
    used = sum(1 for c in claims if c["kind"] == "new")
    began = max((c["claimed_at"] for c in claims if c["kind"] == "existing"), default=None)   # when the accounts that were already in were recorded

    try:
        storage = {r["user_id"]: r for r in db.get_storage_by_user()}
    except Exception:
        storage = {}
    try:
        last_day, days_used = {}, defaultdict(int)
        for r in db.get_activity_days():
            d = str(r["day"])[:10]
            days_used[r["user_id"]] += 1
            last_day[r["user_id"]] = max(last_day.get(r["user_id"], ""), d)
    except Exception:
        last_day, days_used = {}, defaultdict(int)
    events, _ = _events(now - timedelta(days=RETENTION_DAYS))
    asked, trouble = Counter(), Counter()
    for e in events:
        uid = e.get("user_id")
        if not uid:
            continue
        if e["kind"] == "usage" and e["name"] == "ai_questions_asked":
            asked[uid] += 1
        if _is_problem(e):
            trouble[uid] += 1

    def person(uid, a, extra=None):
        st = storage.get(uid) or {}
        notes, todos = st.get("notes") or 0, st.get("tasks") or 0
        row = {"email": a["email"], "joined": a["created_at"] or None, "last_sign_in": a["last_sign_in_at"],
               "last_used": last_day.get(uid), "days_used": days_used.get(uid, 0), "notes": notes, "todos": todos,
               "questions": asked.get(uid, 0), "problems": trouble.get(uid, 0), "activated": notes > 0}
        return {**row, **(extra or {})}

    holders = []
    hidden_seats = 0
    for c in sorted((c for c in claims if c["kind"] == "new"), key=lambda c: c["claimed_at"]):
        a = accounts.get(c["user_id"])
        if a is None or c["user_id"] in hidden:
            hidden_seats += 1
            continue
        holders.append(person(c["user_id"], a, {"seat": len(holders) + 1 + hidden_seats, "claimed_at": c["claimed_at"]}))
    # Accounts made since the launch began that did not take a seat: put on the waitlist, invited, or never opened the app.
    waiting = {(w["email"] or "").lower() for w in wait}
    others = []
    for uid, a in real.items():
        c = claim_of.get(uid)
        if c and c["kind"] in ("new", "existing"):
            continue
        if began and (a["created_at"] or "") < began and not c:
            continue
        if c and c["kind"] == "invited":
            state = "Invited (on the list)"
        elif (a["email"] or "").lower() in waiting:
            state = "On the waitlist"
        else:
            state = "Signed up, has not opened the app yet"
        others.append(person(uid, a, {"state": state}))
    others.sort(key=lambda r: r["joined"] or "", reverse=True)
    emails = {(a["email"] or "").lower() for a in real.values()}
    waitlist = [{"email": w["email"], "at": w["created_at"], "source": w["source"], "has_account": (w["email"] or "").lower() in emails,
                 "admitted_at": w.get("admitted_at")}
                for w in sorted(wait, key=lambda w: w["created_at"], reverse=True)]
    return {
        "funnel": _funnel(events, real, now),
        "setup": {"ready": problem is None, "problem": problem, "enforced": seats.enforced(), "alert_email": bool(observability.alert_email())},
        "seats": {"cap": cap, "used": used, "left": max(0, cap - used), "open": used < cap},
        "began": began,
        "today": {"seats": sum(1 for h in holders if h["claimed_at"] >= today_from), "waitlist": sum(1 for w in wait if w["created_at"] >= today_from)},
        "totals": {"holders": len(holders), "activated": sum(1 for h in holders if h["activated"]), "waitlist": len(wait),
                   "existing": sum(1 for uid, c in claim_of.items() if c["kind"] == "existing" and uid not in hidden),
                   "hidden_test_seats": hidden_seats, "hidden_accounts": len(hidden)},
        "holders": holders,
        "others": others,
        "waitlist": waitlist,
        "generated_at": now.isoformat(),
    }


@router.get("/launch")
def launch(tz: int = 0, _: str = Depends(require_admin)):
    return _launch(tz)


class AdmitIn(BaseModel):
    email: str
    admitted: bool = True


@router.post("/launch/admit")
def launch_admit(body: AdmitIn, _: str = Depends(require_admin)):
    """Lets one person off the waitlist in (or takes it back). They get in even though the free seats are full, the next time they
    open the app, and it does not use up one of the counted seats."""
    if not db.set_waitlist_admitted(body.email, body.admitted):
        raise HTTPException(404, "That email is not on the waitlist.")
    return {"ok": True, "admitted": body.admitted}


class GrantIn(BaseModel):
    email: str = Field(min_length=5, max_length=200, pattern=r"^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$")
    until: Optional[date] = None
    note: str = Field("", max_length=200)
    plan: Literal["pro", "max", "tester"] = "tester"


def _billing_ready() -> None:
    if not db.billing_supported():
        raise HTTPException(503, "Run scripts/migration_58_billing.sql in the Supabase SQL editor to turn this on.")


@router.get("/grants")
def grants(_: str = Depends(require_admin)):
    """Who has everything free."""
    return {"ready": db.billing_supported(), "plans_on": plans.on(), "can_pay": billing.ready(),
            "grants": db.get_plan_grants() if db.billing_supported() else [], "can_choose": db.next_version_supported(),
            "asked": db.get_all_plan_interest() if db.next_version_supported() else []}


@router.post("/grants")
def give(body: GrantIn, admin_id: str = Depends(require_admin)):
    _billing_ready()
    db.set_plan_grant(body.email.strip(), body.until.isoformat() if body.until else None, body.note.strip(), verified_email(admin_id) or "", body.plan)
    entitlements.forget()
    return {"ok": True}


@router.delete("/grants/{grant_id}")
def take_back(grant_id: int, _: str = Depends(require_admin)):
    _billing_ready()
    db.delete_plan_grant(grant_id)
    entitlements.forget()
    return {"ok": True}


@router.post("/daily-report")
def daily_report(x_cron_secret: str = Header(None)):
    expected = os.environ.get("CRON_SECRET")
    if not expected or not hmac.compare_digest((x_cron_secret or "").encode(), expected.encode()):
        raise HTTPException(401, "Invalid cron secret")
    o = _overview(1, rolling=True)
    lines = [f"MyConfía - last 24 hours ({o['generated_at'][:16]} UTC)", ""]
    t = o["totals"]
    lines.append(f"Active users: {t['active_users']} · requests: {t['requests']} · failed: {t['failed_requests']}"
                 f" · p95 response: {t['p95_ms'] or '-'} ms")
    lines.append("")
    lines.append("AI budget used today (UTC):")
    for b in o["budget"]:
        lines.append(f"  {b['model']}: {b['used']:,} / {b['limit']:,} tokens")
    for c in o["capacity"]:
        if c["left_today"] is not None:
            lines.append(f"  ≈ {c['left_today']} more {c['action']}s possible today (avg {c['avg_tokens']} tokens each)")
    lines.append("")
    lines.append("Users:")
    for u in o["users"] or []:
        lines.append(f"  {u['email']}: {u['captures']} captures, {u['questions']} questions, {u['tokens']:,} tokens,"
                     f" {u['errors']} errors, {u['limits']} limit hits")
    if not o["users"]:
        lines.append("  (no activity)")
    lines.append("")
    lines.append("Limits hit:" if o["limits"] else "Limits hit: none")
    for l in o["limits"]:
        lines.append(f"  {l['name']} ×{l['count']} - {l['info']}")
    lines.append("")
    lines.append(f"Errors: {len(o['errors'])}")
    for e in o["errors"][:15]:
        lines.append(f"  [{e['error_id']}] {e['at'][11:16]} {e['where']}: {e['type']}: {e['message']}"
                     + (f" (user {e['user']})" if e["user"] else ""))
    if not o["persisted"]:
        lines += ["", "Note: app_event table missing - events are only kept in memory until schema.sql section 35 runs."]

    if differed := billing.reconcile():
        lines += ["", "Payments that differed from Razorpay:"] + [f"  {d}" for d in differed[:50]]

    sent = False
    to = observability.alert_email()
    if to:
        try:
            email_client.send_email(to, "[MyConfía] Daily report", "\n".join(lines))
            sent = True
        except Exception as e:
            observability.error("daily report email", e, alert_admin=False)
    try:
        db.delete_app_events_before((datetime.now(timezone.utc) - timedelta(days=RETENTION_DAYS)).isoformat())
    except Exception:
        pass
    return {"sent": sent, "to": to}
