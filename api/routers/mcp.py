"""
api/routers/mcp.py - the MCP endpoint: POST /mcp (see mcp_server.py), the front door for "Connect MyConfía to Claude".

Who is calling is settled here, before any tool runs:
  * a MyConfía access token that Claude got by signing in through api/routers/mcp_oauth.py, or
  * a normal MyConfía (Supabase) session token - handy for Claude Code and testing:
        claude mcp add --transport http confia https://<backend>/mcp --header "Authorization: Bearer <token>"
Anything else gets 401 with a pointer to the sign-in details, which is how Claude knows to start the OAuth flow.
"""

import json
import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

import connections
import db
import mcp_server
import mcp_tokens as tokens
import observability
from api.auth import allowed_now, get_current_user_id
from api.routers.mcp_oauth import _client_name, base_url

router = APIRouter()

MAX_BODY = 200_000


def _unauthorized(request: Request, bad_token: bool) -> JSONResponse:
    meta = f"{base_url(request)}/.well-known/oauth-protected-resource/mcp"
    header = f'Bearer resource_metadata="{meta}"' + (', error="invalid_token"' if bad_token else "")
    return JSONResponse({"error": "invalid_token" if bad_token else "unauthorized", "error_description": "Sign in to MyConfía to use this."},
                        status_code=401, headers={"WWW-Authenticate": header})


# Whether an account is still allowed in (ALLOWED_EMAILS), remembered for a few minutes so a token isn't a network
# round trip on every call. A person removed from the list loses access to Claude within this time.
_invited: dict = {}
INVITE_CACHE_SECONDS = 300


def _still_invited(user_id: str) -> bool:
    hit = _invited.get(user_id)
    if hit and time.time() - hit[1] < INVITE_CACHE_SECONDS:
        return hit[0]
    try:
        ok = allowed_now(user_id, db.get_user_email(user_id))
    except Exception:  # noqa: BLE001 - can't check right now: don't lock a signed-in person out for it
        return True
    _invited[user_id] = (ok, time.time())
    return ok


# The moment a person last pressed "Disconnect Claude", remembered briefly (same reason as the invite check).
_revoked: dict = {}
REVOKE_CACHE_SECONDS = 30


def _revoked_at(user_id: str) -> int:
    hit = _revoked.get(user_id)
    if hit and time.time() - hit[1] < REVOKE_CACHE_SECONDS:
        return hit[0]
    try:
        at = db.get_mcp_revoked_at(user_id)
    except Exception:  # noqa: BLE001
        at = 0
    _revoked[user_id] = (at, time.time())
    return at


def forget(user_id: str) -> None:
    """Called right after a disconnect so it takes effect on this server instantly, not after the cache runs out."""
    _revoked.pop(user_id, None)


def is_revoked(claims: dict) -> bool:
    return int(claims.get("iat", 0)) < _revoked_at(claims["sub"])


def _user_for(request: Request):
    """(user_id, connection, None) or (None, None, the 401/403 response). The connection says what may be seen (connections.py); it is None
    for the person's own session, and before migration 60."""
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        return None, None, _unauthorized(request, bad_token=False)
    token = auth[7:].strip()
    claims = tokens.verify(token, "mcp-access")
    if claims:
        if claims.get("aud") != f"{base_url(request)}/mcp":
            return None, None, _unauthorized(request, bad_token=True)  # a token meant for some other server
        if is_revoked(claims):
            return None, None, _unauthorized(request, bad_token=True)  # the person disconnected Claude
        if not _still_invited(claims["sub"]):
            return None, None, JSONResponse({"error": "forbidden", "error_description": "This account isn't on the MyConfía invite list."}, status_code=403)
        try:
            connection = connections.for_token(claims, _client_name(claims))
        except connections.Unavailable:
            return None, None, JSONResponse({"error": "unavailable", "error_description": "MyConfía couldn't check what this connection may see. Please try again."}, status_code=503)
        if connections.is_revoked(connection, claims):
            return None, None, _unauthorized(request, bad_token=True)  # this one was disconnected
        return claims["sub"], connection, None
    try:  # a plain MyConfía session token
        return get_current_user_id(f"Bearer {token}"), None, None
    except HTTPException as e:
        if e.status_code == 401:
            return None, None, _unauthorized(request, bad_token=True)
        return None, None, JSONResponse({"error": "forbidden" if e.status_code == 403 else "unavailable", "error_description": str(e.detail)}, status_code=e.status_code)


@router.post("")
async def mcp_post(request: Request):
    if not tokens.enabled():
        raise HTTPException(404, "Claude connection isn't set up on this server.")
    user_id, connection, problem = await run_in_threadpool(_user_for, request)
    observability.set_user(user_id)            # names_hidden.py goes by it
    if problem is not None:
        return problem
    raw = await request.body()
    if len(raw) > MAX_BODY:
        return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Request too large"}}, status_code=413)
    try:
        payload = json.loads(raw)
    except ValueError:
        return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}, status_code=400)
    if isinstance(payload, list):  # a batch
        answers = [a for a in [await mcp_server.handle(m, user_id, connection) for m in payload[:20]] if a is not None]
        return JSONResponse(answers) if answers else Response(status_code=202)
    answer = await mcp_server.handle(payload, user_id, connection)
    return JSONResponse(answer) if answer is not None else Response(status_code=202)


@router.get("")
@router.delete("")
async def mcp_other():
    """This server doesn't push messages or keep sessions; the spec allows saying so."""
    return Response(status_code=405, headers={"Allow": "POST"})
