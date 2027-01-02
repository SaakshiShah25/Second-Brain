"""
google_link.py - Google Calendar (to look at) and files the person picks from their Drive.

Separate permissions, each asked for only when it is switched on:
  calendar   read events, change nothing. They are shown on Home and in the calendar and fill in who a meeting is with. Never stored, never sent to an AI or to
             a connected app; kept in memory for a few minutes.
  drive      Google's narrow `drive.file`: only the files the person picks, one by one, in Google's own window. The file stays in Drive. We
             keep its name, kind and size, and fetch it when it is opened. (Picking a folder isn't offered: Google doesn't say that it opens
             what is inside.)
  gmail, drive_search   to look through email and Drive from here (other_apps.py). Read only; nothing found is stored.

Signing in ends on our own site, where the person is signed in, and only then is the code used. So nobody can be tricked into linking their
Google to someone else's account. Set-up: PRODUCTION_SETUP.md, "Google and email".
"""

import base64
import hashlib
import json
import os
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from urllib.parse import quote, urlencode

import requests

import db
import mcp_tokens as tokens
import observability

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
FILES_URL = "https://www.googleapis.com/drive/v3/files"
SCOPES = {"calendar": "openid email https://www.googleapis.com/auth/calendar.events.readonly",
          "drive": "https://www.googleapis.com/auth/drive.file",          # must be asked for alone
          "gmail": "openid email https://www.googleapis.com/auth/gmail.readonly",
          "drive_search": "openid email https://www.googleapis.com/auth/drive.readonly"}
STATE_TTL = 900
CALENDAR_SECONDS = 300
MAX_PICKED = 30
IN_DRIVE = "gdrive:"          # document.storage_path of a file that stayed in Drive


class NotConnected(Exception):
    pass


class Trouble(Exception):
    """Google couldn't be reached, or said no. The message is for the person."""


def configured() -> bool:
    return bool(os.environ.get("GOOGLE_CLIENT_ID") and os.environ.get("GOOGLE_CLIENT_SECRET") and _back_to() and tokens.enabled())


def _back_to() -> str:
    site = (os.environ.get("FRONTEND_URL", "").split(",")[0] or "").strip().rstrip("/")
    return f"{site}/google-connected" if site else ""


# ---------------------------------------------------------------- connecting

def start(user_id: str, feature: str) -> str:
    """Google's page to send the person to."""
    params = {"client_id": os.environ["GOOGLE_CLIENT_ID"], "redirect_uri": _back_to(), "response_type": "code", "scope": SCOPES[feature],
              "access_type": "offline", "prompt": "consent", "state": tokens.sign({"typ": "google-state", "sub": user_id, "feature": feature, "jti": tokens.new_id()}, STATE_TTL)}
    if feature == "drive":
        params.update(trigger_onepick="true", allow_multiple="true")       # Google's picker, as part of the same page
    return f"{AUTH_URL}?{urlencode(params)}"


def _email_in(id_token: Optional[str]) -> Optional[str]:
    """The token came straight from Google over TLS, so its content is read without checking the signature again."""
    try:
        part = (id_token or "").split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))).get("email")
    except Exception:  # noqa: BLE001
        return None


def _token(data: dict) -> dict:
    try:
        resp = requests.post(TOKEN_URL, timeout=15, data={**data, "client_id": os.environ["GOOGLE_CLIENT_ID"], "client_secret": os.environ["GOOGLE_CLIENT_SECRET"]})
    except requests.RequestException as e:
        raise Trouble("Google didn't answer. Please try again.") from e
    if resp.status_code in (400, 401):
        raise NotConnected
    if not resp.ok:
        raise Trouble("Google didn't answer properly. Please try again.")
    return resp.json()


def finish(user_id: str, code: str, state: str, picked: str = "") -> dict:
    """Back from Google. {"feature", "added": how many files}"""
    claims = tokens.verify(state, "google-state")
    if not claims or claims["sub"] != user_id or not tokens.use_once(claims["jti"], STATE_TTL):
        raise Trouble("That Google sign-in has expired. Please start again.")
    feature = claims["feature"]
    try:
        body = _token({"code": code, "redirect_uri": _back_to(), "grant_type": "authorization_code"})
    except NotConnected as e:
        raise Trouble("Google didn't accept that sign-in. Please start again.") from e
    if SCOPES[feature].split()[-1] not in (body.get("scope") or "").split():
        raise Trouble("Google says the permission wasn't given, so nothing was connected.")
    old = db.get_google_grant(user_id, feature)
    refresh = body.get("refresh_token") or (old or {}).get("refresh_token")
    if not refresh:
        raise Trouble("Google didn't give lasting access. Remove MyConfía at myaccount.google.com/permissions and try again.")
    db.save_google_grant(user_id, feature, access_token=body["access_token"], refresh_token=refresh, expires_at=_until(body), email=_email_in(body.get("id_token")) or (old or {}).get("email"))
    forget_events(user_id)
    return {"feature": feature, "added": add_picked(user_id, picked) if feature == "drive" else 0}


def _until(body: dict) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=int(body.get("expires_in") or 3600))).isoformat()


_refreshing = threading.Lock()


def _access(user_id: str, feature: str) -> str:
    with _refreshing:
        grant = db.get_google_grant(user_id, feature)
        if not grant:
            raise NotConnected
        if datetime.fromisoformat(str(grant["expires_at"]).replace("Z", "+00:00")) > datetime.now(timezone.utc) + timedelta(seconds=60):
            return grant["access_token"]
        try:
            body = _token({"refresh_token": grant["refresh_token"], "grant_type": "refresh_token"})
        except NotConnected:
            db.delete_google_grant(user_id, feature)       # taken away on Google's side
            raise
        db.save_google_grant(user_id, feature, access_token=body["access_token"], refresh_token=body.get("refresh_token") or grant["refresh_token"], expires_at=_until(body), email=grant.get("email"))
        return body["access_token"]


def status(user_id: str) -> dict:
    ready = db.google_supported()
    on = {g["feature"]: g.get("email") for g in db.get_google_grants(user_id)} if ready else {}
    return {"ready": ready and configured(), "calendar": "calendar" in on, "drive": "drive" in on, "email": on.get("calendar"),
            "gmail": "gmail" in on, "gmail_email": on.get("gmail"), "drive_search": "drive_search" in on, "drive_search_email": on.get("drive_search")}


def status_ready() -> bool:
    return configured() and db.google_supported()


def disconnect(user_id: str, feature: str) -> None:
    grant = db.get_google_grant(user_id, feature)
    if grant:
        try:
            requests.post(REVOKE_URL, data={"token": grant["refresh_token"]}, timeout=10)
        except requests.RequestException:
            pass                # ours is forgotten either way
        db.delete_google_grant(user_id, feature)
    forget_events(user_id)


def _get(user_id: str, feature: str, url: str, timeout: int = 20, **params) -> requests.Response:
    try:
        resp = requests.get(url, params=params, headers={"Authorization": f"Bearer {_access(user_id, feature)}"}, timeout=timeout)
    except requests.RequestException as e:
        raise Trouble("Google didn't answer. Please try again.") from e
    if resp.status_code in (403, 404):
        raise Trouble("Google says this isn't there any more, or isn't open to MyConfía.")
    if not resp.ok:
        raise Trouble("Google didn't answer properly. Please try again.")
    return resp


# ---------------------------------------------------------------- calendar

_events: dict = {}         # user -> (when, events)


def _name_in(attendee: dict) -> str:
    said = " ".join(str(attendee.get("displayName") or "").split())
    if said and "@" not in said:
        return said[:60]
    local = re.sub(r"[\d._+-]+", " ", str(attendee.get("email") or "").split("@")[0]).strip()
    return local.title()[:60]


def _event(item: dict) -> Optional[dict]:
    begin, end = (item.get(k) or {} for k in ("start", "end"))
    if item.get("status") == "cancelled" or not begin.get("dateTime") or not end.get("dateTime"):
        return None                                                       # all-day things are not meetings
    if any(a.get("self") and a.get("responseStatus") == "declined" for a in item.get("attendees") or []):
        return None
    clock = lambda v: datetime.fromisoformat(v.replace("Z", "+00:00")).replace(tzinfo=None)      # noqa: E731 - as the calendar shows it
    return {"id": int(hashlib.sha256(str(item["id"]).encode()).hexdigest()[:12], 16), "title": " ".join(str(item.get("summary") or "Busy").split())[:120],
            "start": clock(begin["dateTime"]), "end": clock(end["dateTime"]), "place": " ".join(str(item.get("location") or "").split())[:80] or None,
            "with": [n for a in item.get("attendees") or [] if not a.get("self") and not a.get("resource") and (n := _name_in(a))][:20]}


def coming_up(user_id: str) -> list:
    """Today's and tomorrow's events with a time. [] when the calendar isn't connected or Google is slow: Home never waits for it long."""
    hit = _events.get(user_id)
    if hit and time.time() - hit[0] < CALENDAR_SECONDS:
        return hit[1]
    found: list = []
    try:
        if db.google_supported() and configured():
            now = datetime.now(timezone.utc)
            body = _get(user_id, "calendar", EVENTS_URL, timeout=4, timeMin=(now - timedelta(hours=3)).isoformat(), timeMax=(now + timedelta(hours=36)).isoformat(),
                        singleEvents="true", orderBy="startTime", maxResults=30).json()
            found = [e for e in map(_event, body.get("items") or []) if e]
    except NotConnected:
        pass
    except Exception as e:  # noqa: BLE001 - Home works without it
        observability.record("warn", "calendar_unavailable", user_id=user_id, detail={"type": type(e).__name__})
    if len(_events) > 2000:
        _events.clear()
    _events[user_id] = (time.time(), found)
    return found


_ranges: dict = {}         # (user, first day, last day, zone) -> (when, events)


def forget_events(user_id: str) -> None:
    _events.pop(user_id, None)
    for key in [k for k in list(_ranges) if k[0] == user_id]:
        _ranges.pop(key, None)


def _whole_day(item: dict) -> Optional[dict]:
    """A holiday, a trip: days without a time. Google gives the day after the last one as the end."""
    first, after = ((item.get(k) or {}).get("date") for k in ("start", "end"))
    if not first or item.get("status") == "cancelled" or any(a.get("self") and a.get("responseStatus") == "declined" for a in item.get("attendees") or []):
        return None
    last = max(date.fromisoformat(first), date.fromisoformat(after or first) - timedelta(days=1))
    return {"id": int(hashlib.sha256(str(item["id"]).encode()).hexdigest()[:12], 16), "title": " ".join(str(item.get("summary") or "Busy").split())[:120],
            "start": first, "end": last.isoformat(), "all_day": True, "place": " ".join(str(item.get("location") or "").split())[:80] or None, "with": []}


def between(user_id: str, first: date, last: date, zone: Optional[str] = None) -> list:
    """The events of some days, for the calendar page, by the clock of `zone`. Raises NotConnected or Trouble: here the person is looking, so it is said."""
    key = (user_id, first, last, zone)
    hit = _ranges.get(key)
    if hit and time.time() - hit[0] < CALENDAR_SECONDS:
        return hit[1]
    day = lambda d: datetime(d.year, d.month, d.day, tzinfo=timezone.utc)          # noqa: E731
    body = _get(user_id, "calendar", EVENTS_URL, timeout=8, timeMin=(day(first) - timedelta(days=1)).isoformat(), timeMax=(day(last) + timedelta(days=2)).isoformat(),
                singleEvents="true", orderBy="startTime", maxResults=1000, **({"timeZone": zone} if zone else {})).json()
    found = []
    for item in body.get("items") or []:
        if whole := _whole_day(item):
            found.append(whole)
        elif e := _event(item):
            found.append({**e, "start": e["start"].isoformat(timespec="minutes"), "end": e["end"].isoformat(timespec="minutes"), "all_day": False})
    found = [e for e in found if e["start"][:10] <= last.isoformat() and e["end"][:10] >= first.isoformat()]
    if len(_ranges) > 2000:
        _ranges.clear()
    _ranges[key] = (time.time(), found)
    return found


# ---------------------------------------------------------------- files that stay in Drive

def add_picked(user_id: str, picked: str) -> int:
    """Makes a document of each picked file: its name and kind, not its content. Nothing is read by an AI."""
    import documents

    if not db.documents_supported():
        raise Trouble("Documents aren't switched on yet.")
    ids = [i for i in dict.fromkeys((picked or "").split(",")) if re.fullmatch(r"[\w-]{10,200}", i)][:MAX_PICKED]
    have = {d["storage_path"] for d in db.get_documents(user_id)}
    added = 0
    for file_id in ids:
        if IN_DRIVE + file_id in have:
            continue
        info = _get(user_id, "drive", f"{FILES_URL}/{quote(file_id)}", fields="id,name,mimeType,size").json()
        if info.get("mimeType") == "application/vnd.google-apps.folder":
            continue
        documents.keep_elsewhere(user_id, IN_DRIVE + file_id, str(info.get("name") or "File"), str(info.get("mimeType") or "application/octet-stream"), int(info.get("size") or 0))
        added += 1
    return added


def read_file(user_id: str, path: str, mime_type: str, limit: int) -> bytes:
    """The file itself, now, from Drive. A Google Doc or Sheet comes as a PDF."""
    file_id = path.removeprefix(IN_DRIVE)
    try:
        if mime_type.startswith("application/vnd.google-apps."):
            resp = _get(user_id, "drive", f"{FILES_URL}/{quote(file_id)}/export", mimeType="application/pdf")
        else:
            resp = _get(user_id, "drive", f"{FILES_URL}/{quote(file_id)}", alt="media")
    except NotConnected as e:
        raise Trouble("This file is in your Google Drive, which isn't connected any more. Connect it again in Settings.") from e
    if len(resp.content) > limit:
        raise Trouble("This file is too big to open here. Open it in Google Drive.")
    return resp.content
