"""
test_accounts.py - which accounts are ours, for testing, and so are never counted as real people.

Used by the admin page (every number leaves them out), the free-seat count (they never take a seat), and
scripts/clean_test_accounts.py. ".local" / ".test" / ".invalid" / example.com can never receive mail, so a person can
never confirm such an address; ADMIN_HIDE_EMAILS (comma-separated) marks any others by hand.
"""

import os

TEST_SUFFIXES = (".local", ".test", ".invalid", "@example.com", "@example.org")

# Accounts that are not real people and are not worth hiding by a rule.
NOT_REAL = {"sanketshah3@gmail.com"}


def is_test_account(email) -> bool:
    e = (email or "").strip().lower()
    if e in NOT_REAL:
        return True
    hidden = {x.strip().lower() for x in os.environ.get("ADMIN_HIDE_EMAILS", "").split(",") if x.strip()}
    return e.endswith(TEST_SUFFIXES) or e in hidden
