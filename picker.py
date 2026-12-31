"""
picker.py - Which tools will find the answer? One small call: the question goes in, one or two tools come out. The tools are plain code over
the person's own data (agent.py runs them); nothing found, or an answer that lacks something, gets one more pick and no third.

The model only says which tool, and copies out who, which days and what about. It never works out a date and never decides who somebody is:
"my manager" and "next Friday" are looked up by code (quick_answers.who_is_meant, lookups.due, lookups.period).

`by_rules` is the backup when no model can be asked: what the wording makes obvious, and always a search, because rules miss wordings.
PICK_TOOLS=off uses only that.
"""

import json
import os
from typing import NamedTuple, Optional

import date_utils
import llm_chain

TOOLS = ("todos", "person", "people", "list", "days", "search")
MOST = 2                 # tools for one try
KEPT = 500

# The wording is tested (evals/picks.json): what each tool is for, in the words people ask with.
PROMPT = """Pick the tools that will find the answer to a question about the user's own notes and to-dos.
todos: what they have to do, owe, planned or may forget, what is due or urgent, how a day ahead looks, if they are free, if a to-do was done
person: a detail about one person: who they are, birthday, job, city, family, health, likes
people: which people fit a description: who lives in a city or works somewhere
list: what is on one of their lists
days: all that already happened in a period ("what did I do last week")
search: anything else: what someone said or decided, what happened, a price, place, password, advice
Mostly one; two only when both are needed. Copy from the question, only if it is there: "who" as written, "when" in English, "about": the topic in a few words, or the list's name.
JSON only: {"use": [{"tool": "search", "who": "my manager", "about": "concern"}]}"""


class Pick(NamedTuple):
    tool: str
    who: str = ""
    when: str = ""
    about: str = ""

    def said(self) -> str:
        more = ", ".join(f"{k}: {v}" for k, v in (("who", self.who), ("when", self.when), ("about", self.about)) if v)
        return f"{self.tool} ({more})" if more else self.tool


_picked: dict = {}       # what was picked before for exactly this: asking again is not paid for twice


def ready() -> bool:
    return os.environ.get("PICK_TOOLS", "on").strip().lower() != "off" and any(llm_chain.available(r) for r in llm_chain.PICK)


def read(text: str) -> list:
    """The picks in the model's JSON; [] when there is no usable one."""
    try:
        rows = json.loads(text).get("use")
    except (json.JSONDecodeError, TypeError, AttributeError):
        return []
    out = []
    for row in rows if isinstance(rows, list) else [rows]:
        row = {"tool": row} if isinstance(row, str) else row
        if not isinstance(row, dict) or str(row.get("tool") or "").strip().lower() not in TOOLS:
            continue
        pick = Pick(str(row["tool"]).strip().lower(), *(" ".join(str(row.get(k) or "").split())[:80] for k in ("who", "when", "about")))
        if pick not in out:
            out.append(pick)
    return out[:MOST]


def choose(user_id: str, question: str, before: str = "", lists=(), tried=(), lacking: str = "", wider: bool = False) -> list:
    """The tools for `question`; [] when no model can say. `before`: the question before it, when this one leans on that. `tried`: the picks of
    the first try, which didn't have it all. `wider`: they looked in one space only, now everything is looked at."""
    if not ready():
        return []
    said = [f"Before it they asked: {before[:200]}"] if before else []
    if lists:
        said.append("Their lists: " + ", ".join(list(lists)[:20]))
    said.append(f"Question: {question}")
    if tried:
        said.append("Already tried: " + "; ".join(p.said() for p in tried) + (". That was in one space only; now everything is looked at." if wider else ".")
                    + (f" Still lacking: {lacking}." if lacking else " It was not there.")
                    + (" Pick what fits best now." if wider else ' Pick another tool that may have it. Only if none could: search, with other words in "about".'))
    asked = "\n".join(said)
    key = (user_id, date_utils.users_today(), asked)
    if key in _picked:
        return _picked[key]
    try:
        resp = llm_chain.complete("pick", llm_chain.PICK, [{"role": "system", "content": PROMPT}, {"role": "user", "content": asked}],
                                  temperature=0, json_mode=True, max_tokens=150, validate=lambda r: bool(read(r.choices[0].message.content)))
    except Exception as e:  # noqa: BLE001 - the rules pick then
        print(f"[warn] no model could pick the tools: {type(e).__name__}")
        return []
    if picks := read(resp.choices[0].message.content):
        if len(_picked) >= KEPT:
            _picked.pop(next(iter(_picked)))
        _picked[key] = picks
    return picks


def by_rules(names: list, todos: bool, days, lacking: Optional[str] = None) -> list:
    """Without a model: the people named, the to-dos when the wording or a day asks for them, and always a search. Second try: a search for what is lacking."""
    if lacking is not None:
        return [Pick("search", about=lacking)]
    return ([Pick("person")] if names else []) + ([Pick("todos")] if todos or days else []) + [Pick("search")]
