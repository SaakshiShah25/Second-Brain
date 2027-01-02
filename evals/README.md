# Is the memory getting better?

124 questions and 20 notes about a **made-up account** (`world.py`), asked through the app's own code. The database is
pretend and held in memory, so nobody's data is read or changed.

| Run | What it tells you | Cost |
|---|---|---|
| `python -m evals.run` | Is the right note, person or to-do among what the app looks up first (no AI, keyword search only)? | Free, two seconds. Also runs in CI (`tests/test_evals.py`) |
| `python -m evals.run --picks` | The same, with the tools the real model picked (kept in `picks.json`) instead of the backup rules | Free. Also in CI |
| `python -m evals.run --pick` | Asks the real model which tools it would use for the questions not in `picks.json` yet. Delete that file after changing `picker.PROMPT` | NVIDIA only, about 300 tokens a question |
| `python -m evals.run --live` | Right answers, tokens (and how many Groq re-used), AI calls and seconds, per group | Uses the **same Groq and Cohere daily allowance as the live app**. Try `--limit 5` first |

A live run is saved after every question in `results/<name>.json`. If the day's allowance runs out, run the same command
again later: it carries on. `--only hinglish,family,notes` picks groups, `--name after-graph` keeps results apart,
`--env <file>` says where the AI keys are (only the AI keys are read from it).

The groups: plain facts, recall, to-dos and lists, Hinglish, Hindi, typos, two people called Priya, family words
(maasi, bhabhi), things that changed, things never said, notes with
hidden instructions in them, and `fresh`: 26 questions written after the memory graph was, to check it wasn't only fitted to the first set.

**The rule:** if a change lowers these numbers it doesn't ship, however much it saves. When it raises them, raise `FLOOR`
in `tests/test_evals.py`.

## Results (live, 27 December 2026)

| | Right | Tokens each | AI calls each | Seconds (middle) |
|---|---|---|---|---|
| Baseline, 62 questions | 59 (95%) | 2,580 | 1.5 | 2.6 |
| Memory graph, the same 62 | 62 (100%) | 660 | 0.7 | 1.3 |
| Memory graph, all 92 | 91 (99%) | 864 | 0.8 | 1.3 |
| Baseline, 10 notes | 10 | 5,922 | 1.0 | 3.2 |
| Memory graph, the same 10 | 10 | 2,813 | 1.2 | 2.0 |
| Memory graph, all 20 | 20 | 1,891 | 1.1 | 1.8 |

26 of the 92 questions are answered with no AI at all. What is still costly is a question about something never saved
(about 4,000 tokens), because it looks further before saying so.

Read these with care: it is one made-up account, wrong answers seen along the way were fixed and asked again, and which model
answers depends on what each has left that minute. The one wrong answer ("What should I buy?" did not look at the
grocery list) was fixed afterwards and checked with the free run only. A short note is read by a small model that varies from run to
run: over three rounds 52 of 54 were right, and both misses (a birthday's date or yearly repeat) are now set in code.

Answering from whole entries (`lookups.py`, 29 December, Nemotron Super only, search by words only): 106 of the 107 questions that got an
answer were right, about 1,100 tokens and one AI call each. The wrong one worked out an age from the date of the next birthday; that date is now
given to the AI in words, and it was right when asked again. One more (typo-01) got no answer because NVIDIA was busy. The wording of the instructions and the second look were
changed a little afterwards; about 20 questions were asked again, not all of them.

Questions about a day (30 December, group `day`): the to-dos of that day are read from the table by date, however it is asked. 17 of 17 to-do and day questions right with Nemotron Super; the older way looks up the right to-do for 4 of the 8 new ones.

Tool picking (30 December, `picker.py`, Nemotron Super only, search by words only): 20 of 20 answers right, 8 of them about something never saved. About 1,320 tokens and two AI
calls when the first try is enough (without the safety check), 1,900 to 2,700 for something never saved. One answer was wrong at first (an open to-do was not taken as "not done yet") and was asked
again after the fix. With a wrong first pick forced on 8 questions, 7 were still right; the eighth said nothing is urgent after looking at the film list only. NVIDIA refused most calls that day, so the
other questions were not asked again. `picks.json` holds 45 real first picks, some made with a slightly earlier wording of the instructions; questions without one use the backup rules.

Free run: right source among the first lookups 50 of 57 before, 112 of 114 now with the backup rules and 114 of 114 with the picks (harder ones were added), with about 185 tokens of evidence instead of 580.

Running parts at the same time is quicker (`--ids` or `--only`, each with its own `--name`), but more than three at once uses up
the models' per-minute allowance and a part stops early. It says "Stopped at"; run it again to carry on.
