# MyConfía in Claude (MCP server)

MyConfía runs a [Model Context Protocol](https://modelcontextprotocol.io) server at **`<backend>/mcp`**. Add that address
to Claude as a custom connector and everything MyConfía does is available from the chat: see Today, add and tick to-dos,
set due dates and reminders, browse spaces, lists and notes, capture what you say, and ask questions of your notes.
Claude draws interactive screens (an "MCP App") for the things it shows - Today, a to-do with its due date and
reminder, spaces, what a capture saved, and an answer with its sources.

## Turn it on (once)

1. Run **`scripts/migration_48_mcp_revoke.sql`** (makes "Disconnect all" work) and **`scripts/migration_60_connections.sql`** (choosing what each app
   sees, pausing one, and the log) in the Supabase SQL editor.
2. Nothing to set for the signing key: it is derived from `ENCRYPTION_KEY` (or the Supabase service key) that the backend
   already has. (Optional: set `MCP_TOKEN_SECRET` to a 32+ character random value to use a secret of its own.)
   `FRONTEND_URL` must already be set (the approval page lives on the website).
   If the backend sits behind a custom domain, also set `PUBLIC_BASE_URL` to its public address.
3. Deploy the backend and the website.

## Connect Claude

In Claude: **Settings → Connectors → Add custom connector**, name it MyConfía and paste
`https://<your-backend>/mcp` (Settings → "Claude and ChatGPT" in the app shows and copies the address).
Claude sends you to the MyConfía site: sign in as usual (Google or email), choose which spaces it may see and
whether it may change anything, and press **Allow**. Done. ChatGPT and other clients that speak MCP connect the same way.

Claude Code or other clients that take a header can skip the sign-in with a normal session token:
`claude mcp add --transport http confia https://<backend>/mcp --header "Authorization: Bearer <access token>"`.

## How the sign-in works (and why it is safe)

OAuth 2.1 with PKCE and dynamic client registration, the standard for connectors:

| Step | Endpoint |
|---|---|
| Claude learns where to sign in | `GET /.well-known/oauth-protected-resource[/mcp]`, `GET /.well-known/oauth-authorization-server` |
| Claude registers itself | `POST /mcp/oauth/register` (only https redirect addresses, or http on localhost) |
| Claude sends you to sign in | `GET /mcp/oauth/authorize` → the website's `/connect-claude` page |
| You say Allow / Cancel | `POST /mcp/oauth/approve` (needs your normal MyConfía login) |
| Claude trades the one-time code | `POST /mcp/oauth/token` (code + PKCE verifier, or a refresh token) |
| You cut Claude off | `POST /mcp/oauth/disconnect` (Settings → Disconnect all; one app: `DELETE /api/connections/{id}`) |

* **No new password.** Approval happens on the MyConfía site, where you are already signed in; the backend never sees a password.
* **No token is stored.** Clients, codes and tokens are signed (HS256) with a key derived from a secret the backend already has (`ENCRYPTION_KEY`, else the Supabase service key; never Supabase's public anon key). Access tokens last 1 hour, refresh tokens 60 days (each usable once), one-time codes 2 minutes.
* **Bound tokens.** A code only works for the client and redirect address it was issued to, and only with the PKCE secret; an access token only works at this server (`aud`).
* **Same rules as the app.** The invite list (`ALLOWED_EMAILS`) is checked on every connection; the monthly AI limits apply to capture and questions; deleting anything needs an explicit `confirm`.
* **Disconnect really disconnects.** It stamps the account; every token issued before then stops working immediately and cannot be refreshed. Changing `ENCRYPTION_KEY` (or `MCP_TOKEN_SECRET`) signs everybody out of Claude at once - they just connect again.

## What an app may see

Each app has a row in `connection`: its spaces, whether things in no space, document names and changes are allowed, and whether it is paused.
`connections.view` turns that into a pass, and `access.py` applies it to **every** database call made while the tool runs: a row from a closed
space, or about a person who is only mentioned there, isn't there as far as the tool can tell. Tables the check doesn't know are refused.
Every use is written to `connection_log` before the answer leaves; if that fails, nothing is handed over. The log is encrypted and kept 90 days.
An app that connected before migration 60 gets a row with all spaces (documents off) the first time it is used. `tests/test_access.py` tries every
reading function and every tool from inside the limits.

## The tools

Reading: `show_today`, `list_tasks`, `show_task`, `list_spaces`, `open_space`, `list_notes`, `ask_confia`, `get_my_context`, `list_people`, `show_person`, `list_documents`,
`list_meetings`, `show_meeting`, `what_to_watch`
Writing: `add_task`, `update_task`, `complete_task`, `capture`, `add_note`, `update_note`, `create_space`, `rename_space`, `create_list`, `add_list_item`, `save_link`
Deleting (need `confirm: true`): `delete_task`, `delete_note`, `delete_list`, `delete_space`

A reminder always comes **before** the due date: `remind_before_minutes` (e.g. 10, 60, 1440) or a `remind_at` no later than the due moment - the same rule the app and the server enforce.

## Where the code is

* `api/routers/mcp.py` - the `/mcp` endpoint, auth, invite and disconnect checks
* `api/routers/mcp_oauth.py` - discovery, registration, approval, tokens, disconnect
* `mcp_server.py` - the JSON-RPC protocol (`initialize`, `tools/*`, `resources/*`, `prompts/*`), stateless
* `mcp_tools.py` - every tool, built on the app's own route functions
* `mcp_ui.py` - the interactive screens (one small web app, `ui://confia/...`)
* `mcp_tokens.py` - the signed tokens
* `connections.py`, `access.py` - each app's limits and log, and the check that applies them
* `frontend/src/pages/ConnectClaudePage.tsx`, `components/ClaudeSettings.tsx`, `components/connections/` - the approval page and the Settings controls

Tests: `python -m pytest tests/test_mcp.py tests/test_access.py`.
