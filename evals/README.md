# Is the memory getting better?

62 questions and 10 notes about a **made-up account** (`world.py`), asked through the app's own code. The database is
pretend and held in memory, so nobody's data is read or changed.

| Run | What it tells you | Cost |
|---|---|---|
| `python -m evals.run` | Is the right note, person or to-do among what the app looks up first (no AI, keyword search only)? | Free, two seconds. Also runs in CI (`tests/test_evals.py`) |
| `python -m evals.run --live` | Right answers, tokens (and how many Groq re-used), AI calls and seconds, per group | Uses the **same Groq and Cohere daily allowance as the live app**. Try `--limit 5` first |

A live run is saved after every question in `results/<name>.json`. If the day's allowance runs out, run the same command
again later: it carries on. `--only hinglish,family,notes` picks groups, `--name after-graph` keeps results apart,
`--env <file>` says where the AI keys are (only the AI keys are read from it).

The groups: plain facts, recall, to-dos and lists, Hinglish, Hindi, typos, two people called Priya, family words
(maasi, bhabhi), things that changed, things never said, and notes with hidden instructions in them.

**The rule:** if a change lowers these numbers it doesn't ship, however much it saves. When it raises them, raise `FLOOR`
in `tests/test_evals.py`.

## Baseline

**27 December 2026, free run** (before the memory graph): right source among the first lookups **50 of 57 (87%)**, about
580 tokens of evidence per question. Missed: all 3 in Hindi script, 2 of 5 with typos, "What do I have to do this week?"
(no to-do word in it) and "What is my bhabhi's name?". Hinglish looks good here partly because the questions share words with the notes.

**Live run:** not done yet.
