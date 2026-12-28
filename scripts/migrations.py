"""
scripts/migrations.py — Which database migrations have run, and which are still to be run.

    venv/bin/python scripts/migrations.py

Only reads. Each scripts/migration_*.sql is run by hand in the Supabase SQL editor; from 55 on it records itself in
`schema_migration`. Number 42 (the reminder schedule) and 50 are never recorded automatically: 42 lives in Supabase's
own cron schema, and 50 belongs to work that isn't on this branch.
"""

import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))

FIRST_SELF_RECORDING = 55
NOT_RECORDED = {"migration_42_reminder_cron"}


def files() -> list:
    """[(number, name)] of every migration file, in order."""
    names = [f[:-4] for f in os.listdir(HERE) if re.fullmatch(r"migration_\d+.*\.sql", f)]
    return sorted((int(re.match(r"migration_(\d+)", n).group(1)), n) for n in names)


def main() -> None:
    from dotenv import load_dotenv

    load_dotenv()
    import db

    try:
        rows = db.get_client().table("schema_migration").select("name, applied_at").execute().data
    except Exception:
        raise SystemExit("There is no record yet: run scripts/migration_55_jobs.sql in the Supabase SQL editor first.")
    done = {r["name"]: str(r["applied_at"])[:10] for r in rows}
    for _, name in files():
        state = f"recorded {done[name]}" if name in done else "can't tell" if name in NOT_RECORDED else "NOT RUN"
        print(f"{state:>20}  {name}")


if __name__ == "__main__":
    main()
