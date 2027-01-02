"""
api/routers/settings.py — Per-account settings: theme/font-size
preference, usage mode (work/personal/both) and Terms of Service
acceptance. Stored server-side (not just
localStorage) so a choice made on the web app also applies on the
Android app, since both point at the same account. See db.py's
get_user_preference()/update_user_preference() and schema.sql section 18.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse

import billing
import db
import date_utils
import documents
import email_reminders
import google_link
import meetings
import people
import push_notify
from api.auth import get_current_user_id
from api.rate_limit import limiter
from api.schemas import EmailPrefUpdate, UserPreferenceUpdate

router = APIRouter()

_THEMES = {"dark", "light"}
_FONT_SIZES = {"small", "default", "large"}
_USAGE_MODES = {"work", "personal", "both"}


@router.get("")
def get_settings(user_id: str = Depends(get_current_user_id)):
    # `offline`: this server takes changes made with no internet, and takes each one once (sync.py). The phone keeps none without it.
    # `email`: what this person chose about emails, or null when this server can't send them (email_reminders.py).
    return _with_server(user_id, db.get_user_preference(user_id))


def _with_server(user_id: str, prefs: dict) -> dict:
    return {**prefs, "offline": db.offline_supported(), "email": email_reminders.public(user_id)}


@router.put("/email")
def update_email(body: EmailPrefUpdate, user_id: str = Depends(get_current_user_id)):
    if not db.email_reminders_supported():
        raise HTTPException(503, "Emails aren't set up on this server yet.")
    fields = {}
    if body.morning_on is not None:
        fields["morning_on"] = body.morning_on
    if body.morning_time is not None:
        valid = date_utils.to_valid_time(body.morning_time)
        if not valid:
            raise HTTPException(400, "Write the time like 07:30.")
        fields["morning_time"] = valid[:5]
    if body.timezone is not None:
        if not push_notify.valid_timezone(body.timezone):
            raise HTTPException(400, "That time zone isn't known.")
        fields["timezone"] = body.timezone
    if fields:
        db.set_email_pref(user_id, **fields)
    return email_reminders.public(user_id)


@router.post("/email/test")
@limiter.limit("5/hour")
def send_brief_now(request: Request, user_id: str = Depends(get_current_user_id)):
    """Today's brief, now, to the person's own confirmed address."""
    if not email_reminders.ready():
        raise HTTPException(503, "This copy of the app can't send emails.")
    try:
        sent = email_reminders.send_now(user_id)
    except Exception as e:  # noqa: BLE001
        print(f"[warn] a brief asked for now couldn't be sent: {type(e).__name__}")
        raise HTTPException(502, "The email couldn't be sent just now. Please try again later.") from e
    if not sent:
        raise HTTPException(409, "Confirm your email address first, then try again.")
    return {"ok": True}


@router.patch("")
def update_settings(body: UserPreferenceUpdate, user_id: str = Depends(get_current_user_id)):
    fields = {}
    if body.theme is not None:
        if body.theme not in _THEMES:
            raise HTTPException(400, f"theme must be one of {sorted(_THEMES)}")
        fields["theme"] = body.theme
    if body.font_size is not None:
        if body.font_size not in _FONT_SIZES:
            raise HTTPException(400, f"font_size must be one of {sorted(_FONT_SIZES)}")
        fields["font_size"] = body.font_size
    if body.usage_mode is not None:
        if body.usage_mode not in _USAGE_MODES:
            raise HTTPException(400, f"usage_mode must be one of {sorted(_USAGE_MODES)}")
        fields["usage_mode"] = body.usage_mode
    if not fields:
        return _with_server(user_id, db.get_user_preference(user_id))
    return _with_server(user_id, db.update_user_preference(user_id, **fields))


@router.post("/accept-terms")
def accept_terms(user_id: str = Depends(get_current_user_id)):
    return _with_server(user_id, db.update_user_preference(user_id, terms_accepted_at=datetime.now(timezone.utc).isoformat()))


@router.post("/complete-tour")
def complete_tour(user_id: str = Depends(get_current_user_id)):
    """Marks the onboarding tour as seen - called whether the user finished
    it or hit Skip, same binary semantics as accept_terms() above."""
    return _with_server(user_id, db.update_user_preference(user_id, tour_completed_at=datetime.now(timezone.utc).isoformat()))


@router.get("/export")
def export_data(user_id: str = Depends(get_current_user_id)):
    """Everything the user has stored, decrypted, as one JSON download -
    notes, tasks and list items, lists, initiatives, people and settings. Search vectors and other
    derived data are left out; they're rebuilt from these."""
    drop = {"embedding", "user_id"}
    clean = lambda rows: [{k: v for k, v in r.items() if k not in drop} for r in rows]
    tasks = [{k: v for k, v in t.items() if k not in ("interaction", "item_list", "reminded_key", "emailed_key")}
             for t in db.get_all_tasks_with_context(user_id)]
    body = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "email": db.get_user_email(user_id),
        "initiatives": clean(db.get_initiatives(user_id)),
        "notes": clean(db.get_all_interactions_with_context(user_id)),
        "lists": clean(db.get_lists(user_id)),
        "tasks": clean(tasks),
        "people": people.export(user_id),
        "documents": [documents.public(d) for d in db.get_documents(user_id)] if db.documents_supported() else [],
        "meetings": [{**meetings.public(user_id, m), "transcript": "\n\n".join(p["text"] or "" for p in db.get_meeting_pieces(user_id, m["id"]))}
                     for m in db.get_meetings(user_id)] if db.meetings_supported() else [],
        "chats": [{**{k: c.get(k) for k in ("title", "space_id", "updated_at")}, "messages": (db.get_conversation(user_id, c["id"]) or {}).get("messages")} for c in db.get_conversations(user_id)] if db.next_version_supported() else [],
        "my_context": db.get_my_context(user_id) if db.next_version_supported() else {},
        "names_hidden_from_ai": [{"value": r["value"], "stand_in": r["alias"]} for r in db.get_name_aliases(user_id)] if db.next_version_supported() else [],
        "settings": {k: v for k, v in db.get_user_preference(user_id).items() if k not in drop},
    }
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return JSONResponse(body, headers={"Content-Disposition": f'attachment; filename="myconfia-export-{stamp}.json"'})


@router.delete("/account", status_code=204)
def delete_account(user_id: str = Depends(get_current_user_id)):
    """Play Store's required account-and-data deletion action (Google's
    "Account Deletion" policy: any app that supports creating an account
    must let a user delete it, and everything tied to it). `user_id` is
    the caller's own verified id from their session token - there is no
    way to pass a different id here, so this can only ever delete your
    own account. See db.delete_account() for what actually gets removed
    (everything, via cascading foreign keys - one call covers it)."""
    try:
        billing.before_account_deletion(user_id)
    except Exception as e:
        raise HTTPException(503, "Your payment plan couldn't be cancelled just now, so nothing was deleted. Please try again in a moment.") from e
    try:
        documents.remove_all_files(user_id)     # stored files don't go with the rows on their own
    except Exception as e:
        raise HTTPException(503, "Your files couldn't be removed just now, so nothing was deleted. Please try again in a moment.") from e
    if db.google_supported():
        for grant in db.get_google_grants(user_id):
            google_link.disconnect(user_id, grant["feature"])        # so Google forgets us too
    db.delete_account(user_id)
