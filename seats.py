"""
seats.py - the free-seat cap and the waitlist.

The first SEAT_CAP (default 25) NEW people to open the app get a free seat. People who were already in (existing
accounts, the ALLOWED_EMAILS list) and our own test accounts never take one. When the seats are gone a newcomer is
told so, and their email goes on the waitlist - nobody is lost. SEAT_CAP=0 turns the cap off.

Every account has a row in seat_claim saying how it got in (schema.sql section 53), and taking a seat happens inside the
database under a lock (claim_seat), so two people signing up at once can never both get the last one. Until that
migration has been run none of this can work; then the app behaves exactly as before (invite list, or open) and the
admin page's Launch tab says so.
"""

import os
import re
import threading
import time

import db
import observability
from test_accounts import is_test_account

DEFAULT_CAP = 25
STATUS_SECONDS = 15


class Unavailable(Exception):
    """The seat tables are not there (migration 53 not run) or the database could not be reached."""


def cap() -> int:
    try:
        return max(0, int(os.environ.get("SEAT_CAP", str(DEFAULT_CAP)) or 0))
    except ValueError:
        return DEFAULT_CAP


def enforced() -> bool:
    return cap() > 0


_status: dict = {"at": 0.0, "value": None}
_lock = threading.Lock()


def status(fresh: bool = False) -> dict:
    """What the landing page shows: {"configured", "cap", "used", "left", "open"}. `configured` False = no cap is being applied
    (turned off, or migration 53 not run yet), so the page shows its normal button and no counter."""
    with _lock:
        hit = _status["value"]
        if hit is not None and not fresh and time.time() - _status["at"] < STATUS_SECONDS:
            return hit
    if not enforced():
        value = {"configured": False, "cap": 0, "used": 0, "left": 0, "open": True}
    else:
        try:
            used = db.count_new_seats()
            value = {"configured": True, "cap": cap(), "used": used, "left": max(0, cap() - used), "open": used < cap()}
        except Exception:  # noqa: BLE001 - table missing or database unreachable: say nothing rather than guess
            value = {"configured": False, "cap": cap(), "used": 0, "left": 0, "open": True}
    with _lock:
        _status.update(at=time.time(), value=value)
    return value


def forget_status() -> None:
    with _lock:
        _status.update(at=0.0, value=None)


def admit(user_id: str, email, *, invited: bool) -> bool:
    """Lets a signed-in person in, taking a free seat if they need one. True = in; False = the seats are gone (they have been
    put on the waitlist). Raises Unavailable when the seat tables cannot be used."""
    email = (email or "").strip().lower()
    kind = "test" if is_test_account(email) else "invited" if invited else "new"
    try:
        result = db.claim_seat(user_id, email, kind, cap())
    except Exception as e:  # noqa: BLE001 - migration 53 not run, or the database is down
        raise Unavailable(str(e)) from e
    if not result or not isinstance(result, dict):
        raise Unavailable("claim_seat returned nothing")
    if result.get("ok"):
        if result.get("new") and result.get("kind") == "new":
            forget_status()
            _announce_seat(user_id, email, int(result.get("used") or 0))
        return True
    # Full. But someone you let in from the admin page (Launch > Waitlist) gets in anyway - without taking one of the counted seats.
    try:
        if db.is_waitlist_admitted(email):
            again = db.claim_seat(user_id, email, "invited", cap())
            if isinstance(again, dict) and again.get("ok"):
                observability.record("usage", "waitlist_admitted", user_id=user_id, detail={"email": email})
                return True
    except Exception as e:  # noqa: BLE001 - then they simply stay on the waitlist; the admin can see it
        observability.record("error", "waitlist_admit_failed", user_id=user_id, detail={"type": type(e).__name__, "message": str(e)[:160]})
    forget_status()
    join_waitlist(email, "signed_in")
    observability.record("limit", "waitlist_blocked", user_id=user_id, detail={"email": email})
    return False


def _announce_seat(user_id: str, email: str, used: int) -> None:
    """Records that a seat was taken, and emails ALERT_EMAIL when the last one goes. Background; never fails a sign-in."""
    def run():
        try:
            left = max(0, cap() - used)
            observability.record("usage", "seat_taken", user_id=user_id, detail={"seat": used, "left": left})
            # The "New signup: ..." email already says who arrived, so only the moment that matters gets its own: the last seat going.
            if left == 0:
                observability.alert("seats-full", f"All {cap()} free seats are taken",
                                    "The landing page now shows the waitlist form instead of the free-trial button.")
        except Exception as e:  # noqa: BLE001
            print(f"[warn] seat alert failed: {e}")

    threading.Thread(target=run, daemon=True, name="seat-alert").start()


_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")


def valid_email(email) -> bool:
    e = (email or "").strip()
    return len(e) <= 254 and bool(_EMAIL.match(e))


def join_waitlist(email: str, source: str = "landing") -> bool:
    """Saves an address. True if it was new. Never raises: a failed save is recorded (so it can be found) and reported False."""
    email = (email or "").strip().lower()
    try:
        added = db.add_waitlist(email, source)
    except Exception as e:  # noqa: BLE001
        observability.record("error", "waitlist_save_failed", detail={"type": type(e).__name__, "message": str(e)[:160], "email": email})
        return False
    if added:
        observability.record("usage", "waitlist_join", detail={"source": source})
    return added
