"""
api/auth.py — verifies the Supabase-issued access token on every
protected request and resolves it to a user id.

Rather than decoding the JWT ourselves (which would mean handling
Supabase's JWT secret/JWKS and keeping it in sync with whatever signing
algorithm the project uses), this hands the token to Supabase's own Auth
server via supabase-py's `auth.get_user(jwt)` - it validates the token
and returns the user it belongs to, or raises if the token is missing/
expired/invalid. One extra network round-trip per request, but no
crypto/key-management code to get wrong.

Who gets in: people on ALLOWED_EMAILS (comma-separated addresses, or "@company.com" for a whole domain) and accounts that
already existed always do. Everyone else takes one of the free seats (seats.py: the first SEAT_CAP new people); when those
are gone they get a 403 "waitlist" on every request and are put on the waitlist. If the seat tables are not set up yet
(migration 53) or SEAT_CAP=0, the old rule applies: with ALLOWED_EMAILS set every other account gets a 403 "invite_only";
unset = open to anyone (dev). The app runs on shared free-tier AI quotas, which is why it is limited at all.
"""

import os
import time

from fastapi import Header, HTTPException
from supabase_auth.errors import AuthApiError

import db
import seats
from test_accounts import is_test_account


def _allowlist() -> list:
    raw = os.environ.get("ALLOWED_EMAILS", "")
    return [e.strip().lower() for e in raw.split(",") if e.strip()]


def is_invited(email) -> bool:
    allowed = _allowlist()
    if not allowed:
        return True
    email = (email or "").lower()
    return any(email == a or (a.startswith("@") and email.endswith(a)) for a in allowed)


# People already let in, remembered for this server's life (a seat is never taken back), and people just turned away, remembered
# for a moment so a full app does not ask the database on every request.
_admitted: set = set()
_turned_away: dict = {}
TURNED_AWAY_SECONDS = 30


def allowed_now(user_id: str, email) -> bool:
    """Read-only: may this account use the app right now? (For places that must not take a seat, like the Claude connection.)"""
    if user_id in _admitted:
        return True
    if _allowlist() and is_invited(email):
        return True
    if seats.enforced():
        try:
            return bool(db.get_seat_claim(user_id))
        except Exception:  # noqa: BLE001 - seat tables not set up: the old rule below
            pass
    return is_invited(email)


def _let_in(user_id: str, email) -> None:
    """Lets the person in, or raises 403 ("waitlist" when the free seats are gone, "invite_only" under the old rule)."""
    if user_id in _admitted:
        return
    allowlist = _allowlist()
    invited = bool(allowlist) and is_invited(email)
    if seats.enforced():
        turned = _turned_away.get(user_id)
        if turned and time.time() - turned < TURNED_AWAY_SECONDS:
            raise HTTPException(403, "waitlist")
        try:
            if seats.admit(user_id, email, invited=invited):
                if len(_admitted) > 5000:
                    _admitted.clear()
                _admitted.add(user_id)
                return
            _turned_away[user_id] = time.time()
            raise HTTPException(403, "waitlist")
        except seats.Unavailable as e:
            import observability

            observability.alert("seats-unavailable", "Free seats are not working",
                                f"The seat tables could not be used ({str(e)[:160]}). Run scripts/migration_53_seats.sql in the Supabase SQL editor. "
                                "Until then the app uses the invite list only, and the seat cap is not applied.")
    if not is_invited(email):
        import observability

        observability.record("limit", "not_invited", user_id=user_id, detail={"email": email})
        observability.alert(f"invite:{email}", "Someone not on the invite list tried to sign in",
                            f"{email} signed in but isn't in ALLOWED_EMAILS, so they see the "
                            "'not on the list yet' screen. Add them to ALLOWED_EMAILS on Render to let them in.")
        raise HTTPException(403, "invite_only")
    _admitted.add(user_id)


def _verify(token: str):
    """Asks Supabase who this token belongs to. "Invalid or expired session" (401) is only said when
    Supabase itself rejects the token. If we simply could not reach Supabase (a stale connection after the
    free server slept, a network blip), the session is not at fault: retry once on a fresh connection, and
    if that fails too say so honestly (503) instead of logging a valid user out."""
    for attempt in (1, 2):
        try:
            return db.get_client().auth.get_user(token)
        except AuthApiError as e:
            if e.status is not None and e.status < 500:
                raise HTTPException(401, "Invalid or expired session")
            err = e  # Supabase had a problem of its own: treated like a connection failure
        except Exception as e:  # noqa: BLE001 - network errors, timeouts, closed connections...
            err = e
        if attempt == 1:
            db.reset_client()
    import observability

    observability.record("error", "auth_check_unreachable", detail={"type": type(err).__name__, "message": str(err)[:160]})
    raise HTTPException(503, "Couldn't verify your login just now - please try again in a moment.")


# The email Supabase just verified for each user's token, kept so a check that needs the email (the admin page) does
# not depend on a second lookup through the Auth admin API. Always written by the request that is being served.
_verified_email: dict = {}


def verified_email(user_id: str):
    return _verified_email.get(user_id)


def get_current_user_id(authorization: str = Header(None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing or invalid Authorization header")
    token = authorization.removeprefix("Bearer ")

    response = _verify(token)
    if not response or not response.user:
        raise HTTPException(401, "Invalid or expired session")

    if len(_verified_email) > 500:
        _verified_email.clear()
    _verified_email[response.user.id] = (response.user.email or "").lower()

    _let_in(response.user.id, response.user.email)

    return response.user.id
