"""
api/routers/chat.py — Unified chat endpoint: one message thread instead of
separate "Log a note" / "Ask a question" tabs. Every message passes
through two gates before reaching capture / the retrieval agent:

  1. moderation.py - a dedicated safety check. Blocks abusive/illegal/
     harmful content outright, before it can be logged as a "note" or
     answered as a "question" - safety is checked first and separately
     from scope, since a harmful request phrased as a first-person
     statement needs to be caught the same as one phrased as a question.
  2. intent.py - classifies what's left as "capture" (a note or to-do to
     log), "ask" (a question about the user's own notes/tasks), or
     "out_of_scope" (a general-purpose request this product isn't built
     to handle - a joke, a story, code, trivia). Only capture/ask reach
     the existing capture / agent code - this file is only a routing
     layer in front, none of the underlying extraction/retrieval logic is
     duplicated or changed.
"""

import asyncio
import json
import re
import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from groq import RateLimitError
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

import access
import agent
import boards
import commands
import date_utils
import db
import documents
import intent
import links
import llm_budget
import observability
import moderation
import people
import privacy
import quick_answers
import sent
import text_utils
from timing import step
from api.auth import get_current_user_id
from api.routers import ask as ask_router
from api.routers import capture as capture_router
from api.schemas import AskRequest, ChatRequest

router = APIRouter()

_OUT_OF_SCOPE_MESSAGE = (
    "That's not something I can help with here - I'm built specifically for logging and "
    "recalling your own notes and tasks. If you meant it as a note or a to-do for yourself, "
    "tap the button below."
)


_QUESTION_HERE_MESSAGE = (
    "That looks like a question - ask it on the Home tab. This box saves what you type or say as tasks and notes."
)


# "Tell me about Priya" reads like a request to an assistant, but about someone saved here it is a question.
_ABOUT_SOMEONE = re.compile(
    r"^\s*(?:please\s+)?(?:tell me (?:more )?about|what do (?:i|you) (?:know|have) (?:about|on)|anything (?:about|on)|"
    r"brief me on|catch me up on|remind me (?:about|who)|who(?:'s| is))\b", re.I)


def _asks_about_a_person(user_id: str, text: str) -> bool:
    if not _ABOUT_SOMEONE.match(text or "") or len(text) > 200:
        return False
    try:
        return db.people_supported() and bool(people.named_in_question(text, db.get_people(user_id)))
    except Exception:
        return False


def _route_without_model(body: ChatRequest, user_id: Optional[str] = None) -> Optional[str]:
    """Where a message goes when no model is needed to decide: "capture" (saved), or "question_here" (the Today box
    was given an obvious question). None means the usual model-assisted classification applies."""
    if body.as_note:      # "Save it as a note instead": no need to decide again
        return "capture"
    if user_id and _asks_about_a_person(user_id, body.text):
        return "question_here" if body.save_only else "ask"
    if body.save_only:    # the Today box: never answers; only an obvious question (by rules) is turned away
        return "question_here" if intent.fast_classify(body.text) == "ask" else "capture"
    if body.initiative_id is not None and intent.fast_classify(body.text) != "ask":
        return "capture"  # "@Work ...": the person named the space, so it is saved there without asking a model what it is
    return None


def _quick_reply(user_id: str, body: ChatRequest) -> Optional[dict]:
    """"When is Mom's birthday?" is looked up, not thought about: no AI is asked anything, so there is nothing to safety-check,
    classify or count towards the day's questions. None when it isn't that plain (quick_answers.py)."""
    if body.as_note or body.save_only:
        return None
    found = quick_answers.answer(user_id, body.text, space_id=body.space_id)
    if not found:
        return None
    observability.record("usage", "question_no_ai")
    return {"intent": "ask", "status": "answered", **found}


def _log_reply(user_id: str, body: ChatRequest) -> Optional[dict]:
    """"Dad's BP 130/85" goes straight onto that card (boards.read_log): no AI, no note."""
    if body.as_note:
        return None
    try:
        done = boards.log_from_text(user_id, body.text, body.space_id)
    except Exception as e:  # noqa: BLE001 - then it is an ordinary message
        print(f"[warn] couldn't read as a log: {type(e).__name__}")
        return None
    if not done:
        return None
    return {"intent": "command", "status": "answered", "changed": ["boards"], "space_id": done["card"].get("initiative_id"), "list_name": None,
            "answer": done["text"], "logged": {"log_id": done["log_id"], "card": done["card"]["title"]}}


def _document_reply(user_id: str, body: ChatRequest) -> Optional[dict]:
    """"My passport and my mom's PAN card" brings up the files themselves (documents.request), by rules."""
    if body.as_note or body.save_only:
        return None
    try:
        found = documents.request(user_id, body.text)
    except Exception as e:  # noqa: BLE001 - then it is an ordinary message
        print(f"[warn] couldn't look for documents: {type(e).__name__}")
        return None
    return {"intent": "ask", "status": "answered", "answer": found.pop("answer"), "sources": [], "documents": found} if found else None


def _link_reply(user_id: str, body: ChatRequest) -> Optional[dict]:
    """A pasted link, with or without a few words, goes on its list (links.save). One that comes with something to do is a to-do, and
    keeps its link there (links.attach)."""
    if body.as_note or not links.is_link_message(body.text) or links.is_todo(body.text) or not db.links_supported():
        return None
    try:
        done = links.save(user_id, body.text, body.initiative_id or body.space_id)
    except Exception as e:  # noqa: BLE001 - then it is saved as an ordinary note
        print(f"[warn] couldn't save the link: {type(e).__name__}")
        return None
    if not done:
        return None
    said = links.saved_reply(done)
    return {"intent": "command", "status": "answered", "changed": ["lists"], "answer": said["answer"], "link": {**said["link"], "known": done["known"]},
            "space_id": done["task"].get("initiative_id"), "list_name": done["list"]}


def _without_ai(user_id: str, body: ChatRequest) -> Optional[dict]:
    """What rules can do on their own, before any model is asked anything. `private` marks a reply that shows something out of a
    private space: the app leaves it out of the conversation it sends along with the next question."""
    closed = db.get_private_spaces(user_id)
    for attempt in (_link_reply, _document_reply, _quick_reply, _log_reply):
        if done := attempt(user_id, body):
            return {**done, "private": True} if closed and _shows_private(user_id, body, attempt, done, closed) else done
    return _private_reply(user_id, body) if closed else None


def _shows_private(user_id: str, body: ChatRequest, attempt, done: dict, closed) -> bool:
    if done["intent"] == "command":            # a link or a reading was saved: where?
        return done.get("space_id") in closed
    with privacy.for_ai(user_id):
        open_ = attempt(user_id, body)
    return open_ is None or open_.get("answer") != done["answer"] or open_.get("documents") != done.get("documents")


def _private_reply(user_id: str, body: ChatRequest) -> Optional[dict]:
    """A message for a private space: saved, carried out or looked up here, by rules. No AI is asked anything."""
    space_id = privacy.space_for(user_id, body.text, body.initiative_id or body.space_id)
    if space_id is None:
        return None
    with access.no_ai():
        if not body.as_note:
            cmd = commands.parse(body.text)
            if cmd and not (done := _run_command(user_id, cmd, space_id)).get("fallthrough"):
                if then := cmd.get("then"):
                    done["capture"] = capture_router.save_by_rules(user_id, then, space_id)
                return {**done, "private": True}
            if privacy.is_question(body.text):
                if body.save_only:
                    return _question_here_reply()
                found = privacy.look_up(user_id, space_id, body.text)
                return {"intent": "ask", "status": "answered", "answer": found["answer"], "sources": [], "private": True}
        return {"intent": "capture", **capture_router.save_by_rules(user_id, body.text, space_id), "private": True}


def _first_look(user_id: str, body: ChatRequest) -> tuple:
    """(what gate.look found, the command in the message, where rules alone send it). One small call answers "is it safe?", "a note or a
    question?" and, for a small note, what is in it."""
    cmd = None if body.as_note else commands.parse(body.text)
    route = _route_without_model(body, user_id)
    return capture_router.first_look(user_id, body.text, note=route == "capture" and not cmd, question=route in ("ask", "question_here")), cmd, route


def _smalltalk_reply(text: str) -> dict:
    return {"intent": "blocked", "status": "answered", "reason": "smalltalk", "answer": text}


def _question_here_reply() -> dict:
    return {"intent": "blocked", "status": "answered", "reason": "question", "answer": _QUESTION_HERE_MESSAGE}


def _blocked_reply(moderation_result: dict) -> dict:
    """The reply for a message the safety check refused. Two different cases: it
    was judged unsafe, or the check itself could not run (rate limit / outage) -
    in which case nothing is saved or answered and the user is asked to retry."""
    unavailable = bool(moderation_result.get("unavailable"))
    return {"intent": "blocked", "status": "answered", "reason": "unavailable" if unavailable else "unsafe",
            "answer": moderation.refusal(moderation_result)}


def _find_space(spaces: list, said: str):
    """The space the user named: an exact (case-insensitive) match, else the only one whose name contains it."""
    said = " ".join((said or "").lower().split())
    exact = [s for s in spaces if s["name"].strip().lower() == said]
    if exact:
        return exact[0]
    partial = [s for s in spaces if said and (said in s["name"].lower() or s["name"].lower() in said)]
    return partial[0] if len(partial) == 1 else None


# "add this task: Send the deck" -> "Send the deck": the words that only introduce what to add.
_WRAPPER = re.compile(
    r"^(?:also\s+)?(?:add|put|create)\s+(?:this|the|a|an|another|these)?\s*(?:task|to-?do|reminder|note)s?"
    r"(?:\s+(?:to|in|into|for|under)\s+(?:it|that|this|there|the\s+(?:new\s+)?(?:space|workspace)|(?:my\s+)?\w+\s+(?:space|workspace)))?\s*[:,\-]?\s*",
    re.I,
)


def _run_command(user_id: str, cmd: dict, picked_space_id) -> dict:
    """Carries out "create a reading list in Personal" / "create a space called Health" (commands.parse) and says what
    happened. `picked_space_id` is the space chosen in the input bar, used when the message names none."""
    spaces = db.get_initiatives(user_id)
    reply = {"intent": "command", "status": "answered", "changed": [], "space_id": None, "list_name": None}
    if cmd["kind"] == "delete_space":
        space = _find_space(spaces, cmd["name"])
        if not space:
            if not cmd.get("certain"):
                reply["fallthrough"] = True  # "delete the old files folder": no such space, so an ordinary message
                return reply
            names = ", ".join(f"**{s['name']}**" for s in spaces) or "none yet"
            reply["answer"] = f"I don't have a space called “{cmd['name']}”. Your spaces: {names}."
            return reply
        if privacy.is_private(user_id, space["id"]):
            reply["answer"] = (f"**{space['name']}** is Private. Delete it on the Spaces page: there you choose whether what is in it is deleted too, "
                               "or moved to Others, where AI may read it.")
            return reply
        # Never deleted from a sentence: the person is asked, and the app deletes only when they say yes.
        reply.update(
            answer=(f"Delete the space **{space['name']}**? Its notes, to-dos and lists are not deleted - they move to Others. "
                    "The space itself can't be brought back."),
            confirm={"action": "delete_space", "id": space["id"], "name": space["name"]},
        )
        return reply

    if cmd["kind"] == "create_space":
        try:
            made = db.create_initiative(user_id, cmd["name"][:40])
        except ValueError:
            reply["answer"] = f"You already have a space called **{cmd['name']}**."
            return reply
        reply.update(answer=f"Created the space **{made['name']}**. Anything about it that you log from now on can be filed there.",
                     changed=["initiatives"], space_id=made["id"])
        return reply

    space = None
    if cmd.get("space"):
        space = _find_space(spaces, cmd["space"])
        if not space:
            names = ", ".join(f"**{s['name']}**" for s in spaces) or "none yet"
            reply["answer"] = (f"I don't have a space called “{cmd['space']}”. Your spaces: {names}. "
                               f"Say “create a space called {cmd['space']}” first, or tell me one of these.")
            return reply
    elif picked_space_id:
        space = next((s for s in spaces if s["id"] == picked_space_id), None)

    lists = db.get_lists(user_id)
    existing = db.find_list(user_id, cmd["name"], space["id"] if space else None, lists=lists)
    note = ""
    if not existing and space and db.list_space_supported():
        # A list with the name and no space yet is adopted by the space it was asked for.
        loose = db.find_list(user_id, cmd["name"], None, lists=lists)
        if loose:
            db.update_list(user_id, loose["id"], initiative_id=space["id"])
            db.set_list_tasks_space(user_id, loose["id"], space["id"])
            existing, note = loose, f" I've put it in **{space['name']}**."
    if not existing and not space:
        # No space named: a list of that name in any space is the one meant.
        key = text_utils.list_key(cmd["name"])
        existing = next((l for l in lists if text_utils.list_key(l["name"]) == key), None)
    if existing:
        made = existing
        reply["answer"] = f"You already have **{existing['name']}**{'' if space or not existing.get('initiative_id') else ' in another space'}.{note}"
    else:
        title = cmd["name"][:40]
        made = db.create_list(user_id, title, text_utils.list_emoji(title), initiative_id=space["id"] if space else None)
        where = f" in **{space['name']}**" if space else ""
        reply["answer"] = f"Created **{made.get('emoji') or ''} {made['name']}**{where}. Say “add … to my {made['name'].lower()}” to fill it."
        if space and not db.list_space_supported():
            reply["answer"] += " (It isn't tied to one space.)"
    reply.update(changed=["lists"], space_id=(space["id"] if space else made.get("initiative_id")), list_name=made["name"])
    return reply


async def _handle_command(user_id: str, body: ChatRequest, request: Request, cmd: dict, on_stage=None) -> dict:
    """Runs a command, then - for "create a reading list in Personal and add Dune" - captures the rest of the message
    as usual, into the list that was just made (and its space)."""
    result = await run_in_threadpool(_run_command, user_id, cmd, body.initiative_id or body.space_id)
    if body.save_only and result.get("confirm"):
        # The Today box only saves: the confirmation for deleting a space lives in the Home chat.
        return {"intent": "blocked", "status": "answered", "reason": "out_of_scope",
                "answer": "Deleting a space is done on the Home tab - say it there and you'll be asked to confirm."}
    then = cmd.get("then")
    if then and cmd["kind"] == "create_space" and result.get("space_id"):
        # "Create a workspace named IBM and add this task: send the deck tomorrow": the task goes into the new space.
        then = _WRAPPER.sub("", then).strip() or None
        if then:
            result["capture"] = await capture_router._capture_text_core(
                user_id, then, body.geo_lat, body.geo_lng, request, on_stage=on_stage, initiative_id=result["space_id"])
    elif then and result.get("list_name"):
        if not re.search(r"\b(?:to|in|into)\b", then, re.I):
            then = f"{then} to my {result['list_name'].lower()}"
        captured = await capture_router._capture_text_core(
            user_id, then, body.geo_lat, body.geo_lng, request, on_stage=on_stage, initiative_id=result.get("space_id"))
        result["capture"] = captured
    return result


def _own_spaces(user_id: str, body: ChatRequest) -> None:
    """The space a message names must be this person's. Refused, not ignored: a Private space deleted meanwhile would otherwise send its
    message to the AI."""
    for space_id in {body.initiative_id, body.space_id} - {None}:
        if not db.get_initiative(user_id, space_id):
            raise HTTPException(404, "That space no longer exists. Pick another one and send it again.")


@router.post("")
async def chat(body: ChatRequest, request: Request, user_id: str = Depends(get_current_user_id)):
    await run_in_threadpool(_own_spaces, user_id, body)
    with date_utils.their_day(body.today):
        return await _chat(body, request, user_id)


async def _chat(body: ChatRequest, request: Request, user_id: str) -> dict:
    t_start = time.perf_counter()
    # A greeting is not a note ("Hi ssup" used to be saved under Others): answered at once, nothing saved, no model called.
    if not body.as_note and (hello := intent.smalltalk_reply(body.text)):
        return _smalltalk_reply(hello)
    if quick := await run_in_threadpool(_without_ai, user_id, body):
        return quick
    await run_in_threadpool(capture_router.stop_if_used_up, user_id, body.text)
    with step("first_look"):
        look, cmd, route = await run_in_threadpool(_first_look, user_id, body)
    if not look.verdict["safe"]:
        return _blocked_reply(look.verdict)

    # "Create a reading list in Personal" is an instruction to the app: do it, instead of logging it as a to-do.
    if cmd:
        result = await _handle_command(user_id, body, request, cmd)
        if not result.get("fallthrough"):
            return result

    with step("intent_classify"):
        detected = route or look.kind or await run_in_threadpool(intent.classify, body.text)

    if detected == "question_here":
        return _question_here_reply()

    if detected == "out_of_scope":
        print(f"[timing] chat_total: {time.perf_counter() - t_start:.2f}s")
        return {
            "intent": "blocked",
            "status": "answered",
            "reason": "out_of_scope",
            "answer": _OUT_OF_SCOPE_MESSAGE,
        }

    if detected == "capture":
        # Calls the core function directly, not the capture_text ROUTE -
        # the first look above already checked this exact text;
        # going through the route would run it again for no benefit. See
        # _capture_text_core's own docstring for why this can't just be a
        # bool kwarg on the route function instead.
        with step("capture_total"):
            try:
                result = await capture_router._capture_text_core(user_id, body.text, body.geo_lat, body.geo_lng, request,
                                                                 initiative_id=body.initiative_id or body.space_id, look=look)
            except capture_router.Unsafe as e:
                return _blocked_reply(e.verdict)
        print(f"[timing] chat_total: {time.perf_counter() - t_start:.2f}s")
        return {"intent": "capture", **result}

    with step("ask_total"):
        try:
            result = await run_in_threadpool(_answer_question, user_id, body)
        except RateLimitError:
            raise HTTPException(429, llm_budget.BUSY_MESSAGE)
    print(f"[timing] chat_total: {time.perf_counter() - t_start:.2f}s")
    return {"intent": "ask", **result}


def _answer_question(user_id: str, body: ChatRequest, on_stage=None) -> dict:
    """Questions go to the retrieval agent (agent.py); if it fails for any
    reason (rate limit, provider hiccup, missing search index) the previous
    fixed pipeline answers instead - a question always gets an answer.
    _ask_core, not the ask() route: moderation already ran on this text."""
    ask_router._enforce(user_id, "ai_questions_asked")
    with privacy.for_ai(user_id) as seen:
        try:
            with step("agent"):
                out = agent.run(user_id, body.text, body.history, on_stage, body.space_id)
        except HTTPException:
            raise
        except Exception as e:
            print(f"[warn] retrieval agent failed, using fixed pipeline: {e}")
            if on_stage:
                on_stage("thinking")
            out = ask_router._ask_core(user_id, AskRequest(query=body.text, history=body.history), enforce=False)
    return {**out, **_private_matches(user_id, body.text, seen)}


def _private_matches(user_id: str, question: str, seen: access.Pass) -> dict:
    """What the private spaces have with those words. The AI never saw it: the app shows it under the answer, as it was written. A
    connected app is not told (its own limits leave the private spaces out altogether)."""
    closed = db.get_private_spaces(user_id) if not access.limited() and seen.limited else ()
    found = privacy.find(user_id, question, closed, k=3) if closed else []
    return {"private_matches": found} if found else {}


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def _run_chat_pipeline(body: ChatRequest, request: Request, user_id: str, queue: "asyncio.Queue") -> None:
    """Does the exact same work as chat() above, but pushes a ("stage", name)
    onto `queue` before each major step instead of returning once at the
    end - run as a background task by chat_stream() below, concurrently
    with that endpoint's loop draining the queue, so stage events reach the
    client as they happen rather than all at once after the fact. Always
    finishes by pushing exactly one ("result", ...) or ("error", ...)."""
    stage = {"name": "moderating"}  # the step in progress - an error message says where it broke

    async def push_stage(name: str) -> None:
        stage["name"] = name
        await queue.put(("stage", name))

    try:
        if not body.as_note and (hello := intent.smalltalk_reply(body.text)):
            await queue.put(("result", _smalltalk_reply(hello)))
            return
        if quick := await run_in_threadpool(_without_ai, user_id, body):
            await queue.put(("result", quick))
            return
        await push_stage("moderating")
        await run_in_threadpool(capture_router.stop_if_used_up, user_id, body.text)
        look, cmd, route = await run_in_threadpool(_first_look, user_id, body)
        if not look.verdict["safe"]:
            await queue.put(("result", _blocked_reply(look.verdict)))
            return

        if cmd:
            await push_stage("saving")
            result = await _handle_command(user_id, body, request, cmd, on_stage=push_stage)
            if not result.get("fallthrough"):
                await queue.put(("result", result))
                return

        detected = route or look.kind
        if detected is None:
            await push_stage("classifying")
            detected = await run_in_threadpool(intent.classify, body.text)

        if detected == "question_here":
            await queue.put(("result", _question_here_reply()))
            return

        if detected == "out_of_scope":
            await queue.put((
                "result",
                {"intent": "blocked", "status": "answered", "reason": "out_of_scope", "answer": _OUT_OF_SCOPE_MESSAGE},
            ))
            return

        if detected == "capture":
            on_stage = push_stage

            result = await capture_router._capture_text_core(
                user_id, body.text, body.geo_lat, body.geo_lng, request, on_stage=on_stage,
                initiative_id=body.initiative_id or body.space_id, look=look,
            )
            await queue.put(("result", {"intent": "capture", **result}))
            return

        await push_stage("thinking")
        loop = asyncio.get_running_loop()

        def on_stage(name: str) -> None:  # called from the agent's worker thread
            stage["name"] = name
            loop.call_soon_threadsafe(queue.put_nowait, ("stage", name))

        result = await run_in_threadpool(_answer_question, user_id, body, on_stage)
        await queue.put(("result", {"intent": "ask", **result}))
    except capture_router.Unsafe as e:
        await queue.put(("result", _blocked_reply(e.verdict)))
    except HTTPException as e:
        if e.status_code >= 500 and e.status_code != 503:
            await queue.put(("error", _failure(stage["name"], e, str(e.detail), e.status_code)))
        else:
            if e.status_code in (429, 503):
                observability.record("limit", "ai_unavailable", status=e.status_code, detail={"stage": stage["name"]})
            await queue.put(("error", {"detail": e.detail, "status_code": e.status_code}))
    except RateLimitError:
        observability.record("limit", "ai_unavailable", status=429, detail={"stage": stage["name"]})
        await queue.put(("error", {"detail": llm_budget.BUSY_MESSAGE, "status_code": 429}))
    except Exception as e:
        await queue.put(("error", _failure(stage["name"], e, None, 500)))


# Where a chat request was when it failed, in the user's words.
_STAGE_WHERE = {
    "moderating": "checking your message",
    "classifying": "working out what your message is",
    "extracting": "reading your note",
    "saving": "saving your note",
    "thinking": "looking through your notes",
    "planning": "looking through your notes",
    "searching": "searching your notes",
    "reading_notes": "reading the relevant notes",
    "checking_tasks": "checking your tasks",
    "writing": "writing the answer",
}


def _failure(stage_name: str, exc, message, status: int) -> dict:
    where = _STAGE_WHERE.get(stage_name, "processing your message")
    error_id = observability.error(f"chat: {where}", exc, message=message, status=status)
    return {
        "detail": f"Something went wrong while {where}. We've been alerted (reference {error_id}) - "
                  "your text is back in the box if you want to try again.",
        "status_code": status,
        "error_id": error_id,
    }


class _Kept(asyncio.Queue):
    """The answer is also kept under the message's id, for a phone that lost its connection before it came."""

    def __init__(self, entry: dict):
        super().__init__()
        self.entry = entry

    def put_nowait(self, item):
        if item[0] in ("result", "error"):
            self.entry["reply"] = item
        super().put_nowait(item)


class _Carried:
    """The request of a message that is finished even if the phone is gone meanwhile (it asks later); only Stop ends it."""

    def __init__(self, request: Request):
        self._request = request

    def __getattr__(self, name):
        return getattr(self._request, name)

    async def is_disconnected(self) -> bool:
        return False


QUIET_SECONDS = 10     # a line with nothing on it for long is cut by phone networks: a mark every few seconds keeps it open


async def _chat_stream_body(body: ChatRequest, request: Request, user_id: str):
    entry = sent.begin(user_id, body.id) if body.id else None
    queue: asyncio.Queue = _Kept(entry) if entry else asyncio.Queue()
    with date_utils.their_day(body.today):       # the task keeps it
        task = asyncio.create_task(_run_chat_pipeline(body, _Carried(request) if entry else request, user_id, queue))
    if entry:
        entry["task"] = task
    waiting = None
    try:
        while True:
            waiting = waiting or asyncio.ensure_future(queue.get())
            done, _ = await asyncio.wait({waiting}, timeout=QUIET_SECONDS)
            if not done:
                yield ": still working\n\n"
                continue
            (kind, payload), waiting = waiting.result(), None
            yield _sse(kind, payload)
            if kind in ("result", "error"):
                break
    finally:
        # The client navigating away or hitting Stop closes the response
        # stream from fastapi's side - without this, the background task
        # above would keep running (and keep spending Groq/Gemini tokens)
        # for a request nobody's listening to anymore. With an id, the phone will ask for the answer:
        # a dropped connection must not lose a note, so it is finished, and Stop says so itself (stop below).
        if waiting:
            waiting.cancel()
        if not entry and not task.done():
            task.cancel()


@router.get("/sent/{message_id}")
async def what_became_of_it(message_id: str, user_id: str = Depends(get_current_user_id)):
    """For a phone whose connection dropped: the answer to a message it sent, waited for a little while it is being worked on.
    "unknown": it never got here, or that was too long ago to remember."""
    return await sent.reply(user_id, message_id, wait=20) or {"state": "unknown"}


@router.post("/sent/{message_id}/stop")
async def stop_it(message_id: str, user_id: str = Depends(get_current_user_id)):
    sent.stop(user_id, message_id)
    return {"ok": True}


@router.post("/stream")
async def chat_stream(body: ChatRequest, request: Request, user_id: str = Depends(get_current_user_id)):
    """Server-Sent Events version of chat() above, for the frontend's main
    send path - same moderation -> intent -> capture/ask logic (actually
    runs through it, via _run_chat_pipeline, not a reimplementation), but
    emits a `stage` event before each major step so the UI can show live
    progress ("Extracting the details...", "Saving...") instead of a bare
    spinner for however long extraction happens to take. Ends with exactly
    one `result` event (the same JSON body chat() would have returned) or
    one `error` event. chat() itself stays as-is for any other caller."""
    await run_in_threadpool(_own_spaces, user_id, body)
    return StreamingResponse(
        _chat_stream_body(body, request, user_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
