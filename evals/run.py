"""
evals/run.py - how good, how costly and how fast the app's memory is, measured on a made-up account (evals/world.py).

    python -m evals.run                    free: no AI at all. Is the right source among what is looked up first?
    python -m evals.run --live             asks the real models. Uses the Groq and Cohere allowance the live app shares.
    python -m evals.run --live --only hinglish,family --limit 10
    python -m evals.run --live --name after-graph
    python -m evals.run --pick             asks the real model only which tools it would use (about 260 tokens a question) and keeps that in evals/picks.json
    python -m evals.run --picks            free: the lookups again, with the tools the model picked there instead of the backup rules

A live run is saved question by question in evals/results/<name>.json and carries on from there when it is started
again (so a day's free allowance running out only pauses it); --fresh starts over. The keys are read from .env, and
only the AI keys: never the database.
"""

import argparse
import contextlib
import io
import json
import os
import re
import statistics
import time
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

from evals import world  # first: it cuts the real database off before the app is imported

import agent  # noqa: E402
import observability  # noqa: E402
import picker  # noqa: E402

HERE = Path(__file__).resolve().parent
AI_KEYS = ("GROQ_API_KEY", "COHERE_API_KEY", "NVIDIA_API_KEY")
NOT_FOUND = re.compile(r"couldn.t find|could not find|not saved|isn.t saved|no (?:record|information|mention)|don.t have|"
                       r"nothing (?:is |more )?saved|doesn.t (?:say|mention)|not mentioned|नहीं", re.I)


def plain(text) -> str:
    text = str(text or "").lower().replace("’", "'").replace("‑", "-")
    return re.sub(r"(?<=\d),(?=\d)", "", text)


def _spoken(iso: str) -> str:
    d = date.fromisoformat(iso)
    return f"{d.strftime('%B')} {d.day}"


def says(text: str, options: str) -> bool:
    for option in options.split("|"):
        option = re.sub(r"\{([+-]\d+)\}", lambda m: world.day(int(m.group(1))), option)                    # 2026-12-07
        option = re.sub(r"\{([+-]\d+)d\}", lambda m: _spoken(world.day(int(m.group(1)))), option)          # december 7
        option = re.sub(r"\{([+-]\d+)e\}", lambda m: " ".join(reversed(_spoken(world.day(int(m.group(1)))).split())), option)   # 7 december
        # a short number must stand alone: "3" is not in "13"
        if re.search(rf"(?<!\d){re.escape(plain(option))}(?!\d)" if option[:1].isdigit() else re.escape(plain(option)), plain(text)):
            return True
    return False


def check_answer(q: dict, answer: str) -> list:
    """What is wrong with the answer; empty when it is right."""
    if q.get("not_found"):
        return [] if NOT_FOUND.search(answer) else ["answered something that was never saved"]
    return ([f"does not say {o!r}" for o in q.get("say", []) if not says(answer, o)]
            + [f"says {o!r}" for o in q.get("not_say", []) if says(answer, o)])


def found_all(q: dict, seen, refs: dict) -> bool:
    """The right source was there: every one for a list ("say" has several parts), any one for a single fact."""
    wanted = [refs[k] in seen for k in q.get("from", [])]
    if not wanted:
        return True               # "nothing is due" has no source
    return all(wanted) if len(q.get("say", [])) > 1 and q["group"] in ("todo", "two_people") else any(wanted)


@contextlib.contextmanager
def metered():
    """Collects what the block spent: tokens (and how many Groq re-used), calls, the models, and every source it looked at."""
    spent = {"tokens": 0, "cached": 0, "calls": 0, "cohere": 0, "models": [], "seen": set()}
    record, run_class = observability.record, agent._Run

    def counted(kind, name, **k):
        if kind == "llm" and k.get("tokens"):
            spent["tokens"] += k["tokens"]
            spent["cached"] += (k.get("detail") or {}).get("cached") or 0
            spent["calls"] += 1
            spent["models"].append(k.get("model"))
        spent["cohere"] += kind == "cohere"

    class Watched(run_class):
        def cite(self, *a, **k):
            ref = super().cite(*a, **k)
            spent["seen"].add(ref)
            return ref

    observability.record, agent._Run = counted, Watched
    started = time.perf_counter()
    try:
        with contextlib.redirect_stdout(io.StringIO()):   # the app's own progress lines
            yield spent
    finally:
        observability.record, agent._Run = record, run_class
        spent["seconds"] = round(time.perf_counter() - started, 2)


# ---------------------------------------------------------------- free: only the lookups

def _gathered(question: str, before: list) -> tuple:
    """(answer without AI or None, what the writer would be given): the newer way (lookups.py), all of agent.run with a writer that writes nothing."""
    shown = []

    def write(rt, _question, _convo, pack, *_a, **_k):
        shown.append(pack)
        rt.missing = ""
        return {"answer": "", "sources": []}
    writer, agent._write = agent._write, write
    try:
        out = agent.run(world.USER, question, before)
    finally:
        agent._write = writer
    return (None if shown else out), "\n\n".join(shown)


def look_up(question: str, before: list = ()) -> dict:
    """What the app gathers before any AI is asked, with keyword search only."""
    with metered() as spent:
        if agent.lookups.enabled():
            quick, evidence = _gathered(question, before)
        else:
            rt = agent._Run(world.USER, world.db.get_people(world.USER), question)
            quick = agent.quick_answers.answer(world.USER, question)
            evidence = "" if quick else "\n\n".join(agent._brief(n, rt.call(n, a)) for n, a in agent._obvious_calls(
                question, rt.known, agent._meant(world.USER, question, rt.known)))[:agent.BRIEF_CHARS]
        for source in (quick or {}).get("sources", []):
            spent["seen"].add(source["ref"])
    return {**spent, "quick": bool(quick), "evidence_tokens": len(evidence) // 4, "shown": evidence + ((quick or {}).get("answer") or "")}


@contextlib.contextmanager
def picking(first: list):
    """The first try uses these picks: no model is asked."""
    ready, choose = picker.ready, picker.choose
    picker.ready, picker.choose = (lambda: True), (lambda *_a, **_k: [picker.Pick(*p) for p in first])
    try:
        yield
    finally:
        picker.ready, picker.choose = ready, choose


def record_picks(questions: list, pause: float = 2.2) -> None:
    """Asks the real model for the first pick of every question that code can't answer alone, and keeps it. Carries on where it stopped."""
    path = HERE / "picks.json"
    kept = json.loads(path.read_text()) if path.exists() else {}
    choose, spent = picker.choose, []

    def ask_once(*a, **k):
        if not picks:
            time.sleep(pause)
            for _ in range(6):                     # refused in a busy moment: wait and ask again
                if got := choose(*a, **k):
                    picks.extend(got)
                    break
                agent.llm_chain.nvidia_client._cooling.clear()
                time.sleep(4)
        return picks
    for q in questions:
        if q["id"] in kept:
            continue
        picks: list = []
        picker.choose = ask_once
        try:
            with metered() as cost:
                _gathered(q["ask"], q.get("before") or [])
        finally:
            picker.choose = choose
        if picks:
            kept[q["id"]] = [list(p) for p in picks]
            spent.append(cost["tokens"])
            path.write_text("{\n" + ",\n".join(f" {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in kept.items()) + "\n}\n")
            print(f"{q['id']:<11} {q['ask'][:60]:<60} -> {'; '.join(p.said() for p in picks)}", flush=True)
    print(f"{len(spent)} asked, {statistics.mean(spent) if spent else 0:.0f} tokens each")


def offline(questions: list, refs: dict, picks: dict = None) -> list:
    rows = []
    for q in questions:
        if q.get("not_found"):
            continue
        with picking(picks[q["id"]]) if picks and q["id"] in picks else contextlib.nullcontext():
            got = look_up(q["ask"], q.get("before") or [])
        rows.append({"id": q["id"], "group": q["group"], "ask": q["ask"], "source": found_all(q, got["seen"], refs),
                     "held": all(says(got["shown"], w) for w in q["say"] if not re.search(r"^(?:yes|nothing)\b", w)),
                     "evidence_tokens": got["evidence_tokens"], "quick": got["quick"], "seconds": got["seconds"]})
    return rows


# ---------------------------------------------------------------- live: the whole way, with the real models

def ask(q: dict, refs: dict) -> dict:
    with metered() as spent:
        out = agent.run(world.USER, q["ask"], q.get("before") or [])
    wrong = check_answer(q, out["answer"])
    seen = spent.pop("seen") | {s["ref"] for s in out.get("sources") or []}
    return {"id": q["id"], "group": q["group"], "ask": q["ask"], "right": not wrong, "wrong": wrong, "answer": out["answer"],
            "source": None if q.get("not_found") else found_all(q, seen, refs), **spent}


def check_note(case: dict, extracted: dict) -> list:
    import api.routers.capture as capture
    import extraction
    from date_utils import resolve_relative_phrase

    groups = extraction.note_groups(case["text"], extracted)
    items = [i for g in groups for i in capture._parse_items(g)]
    everything = json.dumps(groups, ensure_ascii=False)
    items = [{**i, "description": f"{i['description']} {i.get('detail') or ''}"} for i in items]
    wrong = []
    if "keep" in case and bool(extracted.get("keep_note")) != case["keep"]:
        wrong.append(f"keep_note should be {case['keep']}")
    for want in case.get("todos", []):
        item = next((i for i in items if says(i["description"], want["has"])), None)
        if not item:
            wrong.append(f"no item for {want['has']!r}")
            continue
        due = resolve_relative_phrase(item.get("due_date")) if item.get("due_date") else None
        if "due" in want and due != world.day(want["due"]):
            wrong.append(f"{want['has']!r} due {due}, not {world.day(want['due'])}")
        if "weekday" in want and (not due or date.fromisoformat(due).weekday() != want["weekday"]):
            wrong.append(f"{want['has']!r} due {due}: the wrong weekday")
        if "month_day" in want and (due or "")[5:] != want["month_day"]:
            wrong.append(f"{want['has']!r} due {due}, not {want['month_day']}")
        if "time" in want and str(item.get("due_time") or "")[:5] != want["time"]:
            wrong.append(f"{want['has']!r} at {item.get('due_time')}, not {want['time']}")
        for field in ("list", "priority", "repeat"):
            if field in want and str(item.get(field) or "").lower() != want[field]:
                wrong.append(f"{want['has']!r}: {field} is {item.get(field)!r}, not {want[field]!r}")
    wrong += [f"does not keep {s!r}" for s in case.get("summary", []) if not says(everything, s)]
    wrong += [f"says {s!r}" for s in case.get("not", []) if says(everything, s)]
    names = {str(g.get("initiative") or g.get("suggested_initiative")) for g in groups}
    return wrong + [f"not filed under {s}" for s in case.get("spaces", []) if s not in names]


def read_note(case: dict) -> dict:
    import extraction
    import gate
    import note_reader

    spaces, lists = [i["name"] for i in world.db.get_initiatives(world.USER)], ["Movies", "Books", "Groceries"]
    with metered() as spent:
        if gate.new_flow():     # as api/routers/capture.py does it
            look = gate.look(case["text"], spaces, world.db.get_people(world.USER), lists, note=True)
            extracted = extraction.quick_extract(case["text"], lists) or note_reader.read(world.USER, case["text"], spaces, lists, look=look)[0]
        else:
            extracted = extraction.extract_info(case["text"], initiative_names=spaces, list_names=lists)
    wrong = check_note(case, extracted)
    spent.pop("seen")
    return {"id": case["id"], "group": "reading notes", "ask": case["text"], "right": not wrong, "wrong": wrong, "source": None, **spent}


# ---------------------------------------------------------------- the report

def share(rows: list, key: str) -> str:
    known = [r[key] for r in rows if r.get(key) is not None]
    return f"{sum(known)}/{len(known)} ({100 * sum(known) // len(known)}%)" if known else "-"


def report(rows: list, live: bool) -> str:
    groups = defaultdict(list)
    for r in rows:
        groups[r["group"]].append(r)
    questions = [r for r in rows if r["group"] != "reading notes"]
    if live:
        lines = ["| Group | Right answer | Right source looked at | Tokens each | AI calls each | Seconds (middle) |", "|---|---|---|---|---|---|"]
        for name, rs in [*groups.items(), ("**All questions**", questions)]:
            if rs:
                lines.append(f"| {name} | {share(rs, 'right')} | {share(rs, 'source')} | {statistics.mean(r['tokens'] for r in rs):,.0f} | "
                             f"{statistics.mean(r['calls'] for r in rs):.1f} | {statistics.median(r['seconds'] for r in rs):.1f} |")
        total, cached = sum(r["tokens"] for r in rows), sum(r["cached"] for r in rows)
        lines += ["", f"{total:,} tokens in all, {cached:,} of them re-used by Groq at half price. "
                      f"At most one AI call: {share([{'one': r['calls'] <= 1} for r in questions], 'one')} of questions. "
                      f"Models: {', '.join(sorted({m for r in rows for m in r['models'] if m}))}."]
    else:
        lines = ["| Group | Right source among the first lookups | Answer in what the writer is given | Answered with no AI | Evidence, in tokens (about) |", "|---|---|---|---|---|"]
        for name, rs in [*groups.items(), ("**All**", rows)]:
            lines.append(f"| {name} | {share(rs, 'source')} | {share(rs, 'held')} | {share(rs, 'quick')} | {statistics.mean(r['evidence_tokens'] for r in rs):,.0f} |")
    bad = [r for r in rows if r.get("right") is False or (not live and not (r["source"] and r["held"]))]
    if bad:
        lines += ["", "Missed:"] + [f"- `{r['id']}` {r['ask']}" + (f" -> {'; '.join(r['wrong'])}" if r.get("wrong") else "") for r in bad]
    return "\n".join(lines)


def _load_keys(env_file: str) -> None:
    from dotenv import dotenv_values

    values = dotenv_values(env_file)
    for key in AI_KEYS:
        if values.get(key) and not os.environ.get(key):
            os.environ[key] = values[key]
    if not os.environ.get("GROQ_API_KEY"):
        raise SystemExit(f"No GROQ_API_KEY in {env_file}. Use --env <file>.")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--live", action="store_true", help="ask the real models (uses the shared daily allowance)")
    p.add_argument("--pick", action="store_true", help="ask the real model which tools it would use, and keep that")
    p.add_argument("--picks", action="store_true", help="free: look up with the tools kept by --pick")
    p.add_argument("--only", default="", help="groups, comma-separated (for example: hinglish,family,notes)")
    p.add_argument("--ids", default="", help="only these, comma-separated (note-15,todo-06): to check a fix quickly")
    p.add_argument("--limit", type=int, default=0, help="at most this many new questions in this run")
    p.add_argument("--name", default=f"{date.today().isoformat()}", help="the name the result is saved under")
    p.add_argument("--fresh", action="store_true", help="forget the saved answers of this name")
    p.add_argument("--env", default=str(world.ROOT / ".env"))
    args = p.parse_args()

    only = {g.strip() for g in args.only.split(",") if g.strip()}
    questions = [q for q in json.loads((HERE / "questions.json").read_text()) if not only or q["group"] in only]
    notes = [n for n in json.loads((HERE / "notes.json").read_text()) if not only or "notes" in only]
    if args.ids:
        ids = set(args.ids.split(","))
        questions, notes = [q for q in questions if q["id"] in ids], [n for n in notes if n["id"] in ids]
    if args.live or args.pick:
        _load_keys(args.env)
    else:
        for key in AI_KEYS:
            os.environ.pop(key, None)
    _store, refs = world.build()
    with contextlib.redirect_stdout(io.StringIO()):
        world.index()

    if args.pick:
        record_picks(questions)
        return
    if not args.live:
        print(report(offline(questions, refs, json.loads((HERE / "picks.json").read_text()) if args.picks else None), live=False))
        return

    path = HERE / "results" / f"{args.name}.json"
    path.parent.mkdir(exist_ok=True)
    rows = [] if args.fresh or not path.exists() else json.loads(path.read_text())
    have, new = {r["id"] for r in rows}, 0
    for case, run in [(q, lambda c: ask(c, refs)) for q in questions] + [(n, read_note) for n in notes]:
        if case["id"] in have or (args.limit and new >= args.limit):
            continue
        try:
            row = run(case)
        except Exception as e:  # noqa: BLE001 - out of allowance, most likely: keep what there is and say so
            print(f"\nStopped at {case['id']}: {type(e).__name__}: {str(e)[:160]}\nRun the same command again later to carry on.\n")
            break
        rows.append(row)
        new += 1
        path.write_text(json.dumps(rows, indent=1, ensure_ascii=False))
        print(f"{'ok ' if row['right'] else 'NO '} {row['id']:<11} {row['tokens']:>6} tokens {row['seconds']:>5}s  {case.get('ask') or case['text']}"[:140])
    print("\n" + report(rows, live=True) if rows else "Nothing was run.")


if __name__ == "__main__":
    main()
