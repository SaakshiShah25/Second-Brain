"""
Clears everything the test accounts (anything api/routers/admin.py's is_test_account() recognises: *.local, *.test,
example.com, ADMIN_HIDE_EMAILS, ...) have saved, so testing leaves nothing behind in the live database. The accounts
themselves stay, so the same test logins can be used again.

    python scripts/clean_test_accounts.py              # only COUNTS what would be removed
    python scripts/clean_test_accounts.py --delete     # removes it (cannot be undone)
    python scripts/clean_test_accounts.py --delete --accounts   # also deletes the test accounts themselves

Real people are never touched: the list of accounts comes from is_test_account(), and every delete is filtered by
those accounts' ids. Settings rows (user_preference) are left alone so a test login still opens normally.

Also removes the AI calls my own speed tests left with nobody attached (kind llm, no user, step "chat" or "llm_chain" -
no real feature uses those names).
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dotenv import load_dotenv  # noqa: E402

# This folder's .env, or - when run from a git worktree - the main checkout's (three folders up).
_here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for _env in (os.path.join(_here, ".env"), os.path.join(_here, "..", "..", "..", ".env")):
    load_dotenv(_env)

import db  # noqa: E402
from api.routers.admin import is_test_account  # noqa: E402

# Everything saved per person, in an order that satisfies the foreign keys (children before parents).
TABLES = [
    "interaction_person", "person_fact", "relationship", "key_date", "initiative_digest", "daily_brief",
    "search_chunk", "document", "drive_folder", "task", "interaction", "item_list", "initiative", "person",
    "organization", "client", "push_subscription", "feedback", "usage_counter", "user_activity_day", "app_event",
]
STRAY_STEPS = ("chat", "llm_chain")


def _count(query) -> int:
    return query.limit(1).execute().count or 0


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--delete", action="store_true", help="actually remove (default: only count)")
    ap.add_argument("--accounts", action="store_true", help="also delete the test accounts themselves")
    args = ap.parse_args()

    client = db.get_client()
    accounts = {uid: a["email"] for uid, a in db.get_all_users().items() if is_test_account(a["email"])}
    print(f"{len(accounts)} test accounts: {', '.join(sorted(accounts.values()))}")
    total = 0
    for table in TABLES:
        n = 0
        for uid in accounts:
            try:
                q = client.table(table).select("user_id", count="exact").eq("user_id", uid)
                found = _count(q)
            except Exception:
                found = 0   # table missing or has no user_id column
            if found and args.delete:
                client.table(table).delete().eq("user_id", uid).execute()
            n += found
        if n:
            print(f"  {table}: {n}")
        total += n
    stray = 0
    for step in STRAY_STEPS:
        q = client.table("app_event").select("id", count="exact").is_("user_id", "null").eq("kind", "llm").eq("name", step)
        found = _count(q)
        if found and args.delete:
            client.table("app_event").delete().is_("user_id", "null").eq("kind", "llm").eq("name", step).execute()
        stray += found
    if stray:
        print(f"  app_event (AI speed tests, nobody attached): {stray}")
    if args.delete and args.accounts:
        for uid in accounts:
            client.auth.admin.delete_user(uid)
        print(f"deleted {len(accounts)} test accounts")
    print(f"{'Removed' if args.delete else 'Would remove'} {total + stray} rows.")
    if not args.delete:
        print("Nothing was changed. Run again with --delete to remove them.")


if __name__ == "__main__":
    main()
