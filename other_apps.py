"""
other_apps.py - looking through the person's Gmail, Slack and Google Drive from here.

Each is connected separately and can only be read. What a search finds is shown and forgotten: it is not stored, not sent to an AI, and not open
to a connected Claude or ChatGPT. Only what the person saves becomes a note or a to-do, and is then treated like any other.
Set-up: PRODUCTION_SETUP.md, "Gmail, Slack and Drive".
"""

import base64
import html
import os
import re
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import quote, urlencode

import requests

import access
import db
import google_link
import mcp_tokens as tokens
from google_link import NotConnected, Trouble

MAIL = "https://gmail.googleapis.com/gmail/v1/users/me/messages"
SLACK_AUTH = "https://slack.com/oauth/v2/authorize"
SLACK_API = "https://slack.com/api"
FOUND = 12
LONGEST = 12_000            # characters of one message that are brought over
SOURCES = ("gmail", "slack", "drive")


# ---------------------------------------------------------------- Slack: connecting

def slack_ready() -> bool:
    return bool(os.environ.get("SLACK_CLIENT_ID") and os.environ.get("SLACK_CLIENT_SECRET") and _slack_back() and tokens.enabled()) and db.next_version_supported()


def _slack_back() -> str:
    site = (os.environ.get("FRONTEND_URL", "").split(",")[0] or "").strip().rstrip("/")
    return f"{site}/slack-connected" if site else ""


def slack_start(user_id: str) -> str:
    state = tokens.sign({"typ": "slack-state", "sub": user_id, "jti": tokens.new_id()}, google_link.STATE_TTL)
    return f"{SLACK_AUTH}?{urlencode({'client_id': os.environ['SLACK_CLIENT_ID'], 'user_scope': 'search:read', 'redirect_uri': _slack_back(), 'state': state})}"


def slack_finish(user_id: str, code: str, state: str) -> None:
    claims = tokens.verify(state, "slack-state")
    if not claims or claims["sub"] != user_id or not tokens.use_once(claims["jti"], google_link.STATE_TTL):
        raise Trouble("That Slack sign-in has expired. Please start again.")
    body = _slack("oauth.v2.access", data={"code": code, "redirect_uri": _slack_back(), "client_id": os.environ["SLACK_CLIENT_ID"], "client_secret": os.environ["SLACK_CLIENT_SECRET"]})
    person = body.get("authed_user") or {}
    if not person.get("access_token"):
        raise Trouble("Slack says the permission wasn't given, so nothing was connected.")
    db.save_slack_grant(user_id, access_token=person["access_token"], team=(body.get("team") or {}).get("name") or "Slack", slack_user=person.get("id"))


def slack_disconnect(user_id: str) -> None:
    grant = db.get_slack_grant(user_id)
    if grant:
        try:
            _slack("auth.revoke", token=grant["access_token"])
        except (Trouble, NotConnected):
            pass                    # ours is forgotten either way
        db.delete_slack_grant(user_id)


def _slack(method: str, token: Optional[str] = None, data: Optional[dict] = None) -> dict:
    try:
        resp = requests.post(f"{SLACK_API}/{method}", data=data or {}, headers={"Authorization": f"Bearer {token}"} if token else {}, timeout=15)
        body = resp.json()
    except (requests.RequestException, ValueError) as e:
        raise Trouble("Slack didn't answer. Please try again.") from e
    if resp.status_code == 429:
        raise Trouble("Slack asks us to wait a minute before searching again.")
    if not body.get("ok"):
        if body.get("error") in ("invalid_auth", "token_revoked", "token_expired", "account_inactive", "not_authed"):
            raise NotConnected
        raise Trouble("Slack didn't accept that. Please try again.")
    return body


# ---------------------------------------------------------------- looking

def status(user_id: str) -> dict:
    google = google_link.status(user_id)
    slack = db.get_slack_grant(user_id) if db.next_version_supported() else None
    can = google["ready"] and db.next_version_supported()
    return {"gmail": {"ready": can, "on": google["gmail"], "who": google["gmail_email"]}, "drive": {"ready": can, "on": google["drive_search"], "who": google["drive_search_email"]},
            "slack": {"ready": slack_ready(), "on": bool(slack), "who": (slack or {}).get("team")}}


def search(user_id: str, source: str, said: str) -> list:
    """The best matches; with nothing typed, the latest. [{"source", "id", "title", "who", "date", "text", "url"}]"""
    return {"gmail": _mails, "slack": _messages, "drive": _files}[source](user_id, " ".join(said.split())[:200])


def _mails(user_id: str, said: str) -> list:
    found = google_link._get(user_id, "gmail", MAIL, q=said or "in:inbox category:primary", maxResults=FOUND).json().get("messages") or []
    token = google_link._access(user_id, "gmail")

    def one(m: dict) -> Optional[dict]:
        try:
            resp = requests.get(f"{MAIL}/{quote(m['id'])}", params={"format": "metadata", "metadataHeaders": ["Subject", "From"]}, headers={"Authorization": f"Bearer {token}"}, timeout=15)
            return _mail(resp.json()) if resp.ok else None
        except (requests.RequestException, ValueError):
            return None

    with access.Pool(max_workers=6) as pool:
        got = [m for m in pool.map(one, found) if m]
    if found and not got:
        raise Trouble("Gmail didn't answer properly. Please try again.")
    return got


def _header(mail: dict, name: str) -> str:
    return next((str(h["value"]) for h in (mail.get("payload") or {}).get("headers") or [] if h.get("name", "").lower() == name), "")


def _mail(m: dict) -> dict:
    who = re.sub(r"\s*<[^>]*>$", "", _header(m, "from")).strip(' "')
    return {"source": "gmail", "id": m["id"], "title": _header(m, "subject") or "(no subject)", "who": who, "date": _when(int(m.get("internalDate") or 0) / 1000),
            "text": html.unescape(m.get("snippet") or ""), "url": f"https://mail.google.com/mail/#all/{m.get('threadId') or m['id']}"}


def _when(seconds: float) -> Optional[str]:
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat() if seconds else None


def _messages(user_id: str, said: str) -> list:
    grant = db.get_slack_grant(user_id)
    if not grant:
        raise NotConnected
    try:
        body = _slack("search.messages", token=grant["access_token"], data={"query": said or "to:me", "count": FOUND, "sort": "score" if said else "timestamp"})
    except NotConnected:
        db.delete_slack_grant(user_id)              # taken away on Slack's side
        raise
    return [_message(m) for m in (body.get("messages") or {}).get("matches") or []]


def _message(m: dict) -> dict:
    channel = m.get("channel") or {}
    where = "Direct message" if channel.get("is_im") else f"#{channel.get('name')}" if channel.get("name") else "Slack"
    return {"source": "slack", "id": str(m.get("iid") or m.get("ts")), "title": where, "who": m.get("username") or "", "date": _when(float(m.get("ts") or 0)),
            "text": _plain_slack(m.get("text") or "")[:LONGEST], "url": m.get("permalink") or ""}


def _plain_slack(text: str) -> str:
    """Slack writes <@U1|asha>, <#C1|general>, <https://x|words> and &amp;."""
    text = re.sub(r"<([@#!])?([^>|]+)(?:\|([^>]*))?>", lambda m: ("" if not m.group(1) else "#" if m.group(1) == "#" else "@") + (m.group(3) or ("someone" if m.group(1) == "@" else m.group(2))), text)
    return html.unescape(text).strip()


def _files(user_id: str, said: str) -> list:
    safe = said.replace("\\", "\\\\").replace("'", "\\'")
    q = "trashed = false and mimeType != 'application/vnd.google-apps.folder'" + (f" and (name contains '{safe}' or fullText contains '{safe}')" if said else "")
    params = {"q": q, "pageSize": FOUND, "fields": "files(id,name,mimeType,modifiedTime,webViewLink,owners(displayName))"}
    if not said:
        params["orderBy"] = "viewedByMeTime desc"           # Google refuses an order together with a search in the text
    return [{"source": "drive", "id": f["id"], "title": f.get("name") or "File", "who": next((o.get("displayName") for o in f.get("owners") or []), "") or "", "date": f.get("modifiedTime"),
             "text": "", "url": f.get("webViewLink") or f"https://drive.google.com/file/d/{f['id']}/view"} for f in google_link._get(user_id, "drive_search", google_link.FILES_URL, **params).json().get("files") or []]


# ---------------------------------------------------------------- the whole of one, to save it

def whole(user_id: str, source: str, item_id: str) -> str:
    """The text of an email or a Google Doc, for a note. "" when there is none to bring over (a picture, a PDF): the link is what is kept."""
    if not re.fullmatch(r"[\w-]{5,200}", item_id):
        raise Trouble("That isn't there any more.")
    if source == "gmail":
        return _body((google_link._get(user_id, "gmail", f"{MAIL}/{item_id}", format="full").json()).get("payload") or {})[:LONGEST]
    if source == "drive":
        kind = google_link._get(user_id, "drive_search", f"{google_link.FILES_URL}/{item_id}", fields="mimeType").json().get("mimeType")
        if kind == "application/vnd.google-apps.document":
            resp = google_link._get(user_id, "drive_search", f"{google_link.FILES_URL}/{item_id}/export", mimeType="text/plain")
            return resp.content.decode("utf-8-sig", "replace").strip()[:LONGEST]
    return ""


def _body(part: dict) -> str:
    """The plain wording of an email, or its page with the tags taken off."""
    plain, page = [], []

    def walk(p: dict) -> None:
        data = (p.get("body") or {}).get("data")
        if data and not p.get("filename"):
            text = base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", "replace")
            (plain if p.get("mimeType") == "text/plain" else page if p.get("mimeType") == "text/html" else []).append(text)
        for child in p.get("parts") or []:
            walk(child)

    walk(part)
    text = "\n".join(plain) if plain else html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"(?i)<(?:br|/p|/div|/tr|/li)[^>]*>", "\n", re.sub(r"(?is)<(style|script|head)\b.*?</\1>", "", "\n".join(page)))))
    text = re.sub(r"[ \t\xa0]+", " ", text.replace("\r", ""))
    return re.sub(r"\n\s*\n\s*(?:\n\s*)+", "\n\n", text).strip()
