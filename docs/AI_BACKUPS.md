# AI backups: what each step falls back to

Every step that calls an AI model has a list of models, tried in order. If one is out of budget,
rate limited, down or gives an unusable answer, the next one takes over, and the person only sees an
error when **every** model for that step is used up. The lists live in `llm_chain.py`; everything
here was tested live on 2026-12-15 with the app's real prompts.

## What each step falls back to

| Step | 1st | 2nd | 3rd | 4th | 5th | 6th | 7th |
|---|---|---|---|---|---|---|---|
| **First look at a message** (`gate.py`: safe? note or question? what is in a small note? Since 2026-12-29) | NVIDIA pplx-decider | then the two rows below | | | | | |
| **Safety check** (fails closed: if all fail, the message is refused, never waved through) | Groq safeguard-20b | Groq gpt-oss-20b | NVIDIA qwen4-35b | Groq qwen3.8-27b | NVIDIA minimax-m3.1-flash | | |
| **Note or question?** (rules answer most messages with no model; if all fail it is treated as a note) | Groq gpt-oss-20b | NVIDIA qwen4-35b | Groq qwen3.8-27b | | | | |
| **Reading a note** (`note_reader.py`; a small simple note is saved by code, with no model) | NVIDIA nemotron-3.5-super | NVIDIA nemotron-lightning, then: | | | | | |
| **Reading a note, the older way** (`CAPTURE_FLOW=off`), and the backups of the row above | Groq gpt-oss-120b (up to 60% of its day) | NVIDIA qwen4-35b | Groq qwen3.8-27b | NVIDIA nemotron-lightning | Groq gpt-oss-20b | NVIDIA minimax | NVIDIA Kimi K3.1 Pro (last resort) |
| **Planning a search** (only with `ANSWER_FLOW=off`; needs tool calls, so Groq only; skipped if none is free, the first search still runs) | Groq gpt-oss-20b | Groq qwen3.8-27b | | | | | |
| **Picking the tools for a question** (`picker.py`, since 2026-12-30; if it can't be asked, code rules pick) | NVIDIA nemotron-3.5-super | | | | | | |
| **Writing an answer** (`agent.py` with `lookups.py`, since 2026-12-29) | NVIDIA nemotron-3.5-super | then the row below | | | | | |
| **Writing an answer, the older way** (`ANSWER_FLOW=off`, the fixed pipeline, a question on a person's page), and the backups of the row above | Groq gpt-oss-120b | Groq gpt-oss-20b | NVIDIA qwen4-35b | Groq qwen3.8-27b | NVIDIA nemotron-lightning | NVIDIA minimax | |
| **Voice to text** | Groq whisper-large-v3-turbo | Groq whisper-large-v3 | | | | | |
| **Search by meaning** (Cohere) | Cohere | keyword search (no model) | | | | | |

If two people log a note in the same minute, the app first waits up to 8 seconds for the minute to
roll over (6 for answers), then moves down the list.

## Kimi (Moonshot)

* **On Groq:** not on this account's model list, so it cannot be used there.
* **On NVIDIA's free endpoint:** `moonshotai/kimi-k3.1-pro` exists, but one note took 33 s and 3 of 5 calls came back
  "overloaded" (503). It is kept only as the very last rung for reading notes, where it costs nothing unless
  six other models have already failed. It is not used for answers or the safety check (too slow for a chat).
* NVIDIA's `qwen/qwen4-35b-a3b` is the better backup: 1 to 4 s, valid JSON every time, reminders kept.
  `nemotron-3.5-lightning` missed 1 of 7 safety cases, so it is never used for the safety check. Nor for picking tools: it sent "Is Rohan vegetarian?" to the grocery list.

## What this does to capacity (free tiers only, estimates)

Groq's free account (checked from its response headers): **100 requests a day per model**, 8,000 tokens a minute, about
200,000 tokens a day. One note costs about 5.7k tokens, so each Groq model takes **about one note a minute and
roughly 20 to 35 a day**. Three Groq models plus NVIDIA's unpublished (forum-reported ~40 a minute) free allowance
means the free-tier ceiling is no longer the Groq number; it is whatever NVIDIA lets through.

| | Notes a day, free tiers | Why |
|---|---|---|
| Before backups on every step | about 35 to 50 | one model's daily tokens, and the safety check gave up first |
| With the backup chains | **hundreds, but unproven** | NVIDIA publishes no daily limit; the app keeps itself under 30 requests a minute there. Watch the admin page's Backup AI card to see the real number |
| Paid Groq (Developer tier, about 250k tokens a minute, no daily cap; check Groq's pricing page) | thousands | about a tenth of a cent a note at listed prices (unverified) |

Still without a backup: Cohere's embeddings (1,000 calls a month on the trial key; the app searches by keywords when it runs out).

## Privacy

NVIDIA's free endpoint sees every message (the first look) and every note that a model reads, except those of Private spaces, and the text of any other step Groq could not take.
NVIDIA publishes no commitment about free-tier data use: read its API terms before marketing "yours alone".
`NVIDIA_FALLBACK=off` removes every NVIDIA rung (the Groq-only rungs still work).
