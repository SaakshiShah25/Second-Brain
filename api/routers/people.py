"""
api/routers/people.py — The People screen: everyone, one person's page (facts, notes, to-dos, dates), adding,
renaming, merging and removing people, and answering "which Priya?" / "add Ravi?". The rules live in people.py.
Removing a person never removes notes or to-dos.
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException

import agent
import db
import llm_budget
import meetings
import moderation
import people
import quick_answers
import people_brief
import privacy
import search_index
from groq import RateLimitError
from api.auth import get_current_user_id
from api.routers import ask as ask_router
from api.schemas import (PendingAnswer, PersonAsk, PersonCreate, PersonFactCreate, PersonFactEdit, PersonMerge, PersonUnlink,
                         PersonUpdate)

router = APIRouter()

NOT_SET_UP = "People isn't available yet."


def _ready() -> None:
    if not db.people_supported():
        raise HTTPException(503, NOT_SET_UP)


def _person(user_id: str, person_id: int) -> dict:
    _ready()
    person = db.get_person(user_id, person_id)
    if not person:
        raise HTTPException(404, "That person no longer exists.")
    return person


def _name(raw: str) -> str:
    name = people.clean_name(raw)
    if not name:
        raise HTTPException(400, "Write the person's name.")
    return name


@router.get("")
def list_people(user_id: str = Depends(get_current_user_id)):
    if not db.people_supported():
        return {"supported": False, "people": [], "pending": []}
    coming = people_brief.next_up(user_id)
    return {"supported": True, "people": [{**p, "next": coming.get(p["id"])} for p in people.overview(user_id)],
            "pending": people.pending(user_id)}


@router.post("")
def create_person(body: PersonCreate, user_id: str = Depends(get_current_user_id)):
    _ready()
    name = _name(body.name)
    if any(p["name"].lower() == name.lower() for p in db.get_people(user_id)):
        raise HTTPException(409, f"You already have {name}.")
    return people.add_person(user_id, name, relation=body.relation.strip())


@router.post("/pending/{pending_id}")
def answer_pending(pending_id: int, body: PendingAnswer, user_id: str = Depends(get_current_user_id)):
    _ready()
    if body.action not in ("link", "create", "dismiss", "update"):
        raise HTTPException(400, "action must be link, create, dismiss or update")
    try:
        return people.resolve(user_id, pending_id, body.action, body.person_id)
    except LookupError as e:
        raise HTTPException(404, str(e))


@router.delete("/facts/{fact_id}")
def delete_fact(fact_id: int, user_id: str = Depends(get_current_user_id)):
    _ready()
    fact = next((f for f in db.get_facts(user_id) if f["id"] == fact_id), None)
    if fact:
        db.delete_facts(user_id, [fact_id])
        search_index.enqueue(user_id, "person", [fact["person_id"]])
    return {"ok": True}


@router.patch("/facts/{fact_id}")
def edit_fact(fact_id: int, body: PersonFactEdit, user_id: str = Depends(get_current_user_id)):
    _ready()
    done = people.edit_fact(user_id, fact_id, body.text, body.since)
    if not done:
        raise HTTPException(404, "That fact isn't there, or what was typed isn't valid (a date can't be in the future).")
    search_index.enqueue(user_id, "person", [done["person_id"]])
    return {"ok": True, "text": done["text"]}


@router.get("/memory")
def memory(user_id: str = Depends(get_current_user_id)):
    """You -> What I remember: every fact that is true now, by person."""
    return people.memory(user_id) if db.people_supported() else []


@router.get("/{person_id}")
def get_person(person_id: int, user_id: str = Depends(get_current_user_id)):
    _person(user_id, person_id)
    profile = people.profile(user_id, person_id)
    return {**profile, "upcoming": people_brief.upcoming(profile), "meetings": meetings.with_person(user_id, person_id)}


@router.get("/{person_id}/last-conversation")
def last_conversation(person_id: int, user_id: str = Depends(get_current_user_id)):
    """When the newest note about them was, and what it said about them. No AI call."""
    _person(user_id, person_id)
    return people_brief.last_conversation(user_id, person_id)


def _charge(user_id: str):
    """One of the day's AI answers, counted only when a model is really about to be called."""
    return lambda: ask_router._enforce(user_id, "ai_questions_asked")


def _busy() -> HTTPException:
    return HTTPException(429, llm_budget.BUSY_MESSAGE)


@router.post("/{person_id}/brief")
def brief(person_id: int, user_id: str = Depends(get_current_user_id)):
    """"Before you meet": a short summary and a few points, from what is saved. One model call, counted as one question;
    asking again while nothing has changed, or for someone with nothing saved, costs none."""
    _ready()
    try:
        with privacy.for_ai(user_id):
            said = people_brief.brief(user_id, person_id, before_model=_charge(user_id))
    except RateLimitError:
        raise _busy()
    except ValueError:
        raise HTTPException(502, "Couldn't write the summary just now - please try again.")
    if not said:
        raise HTTPException(404, "That person no longer exists.")
    return said


@router.post("/{person_id}/ask")
def ask_about(person_id: int, body: PersonAsk, user_id: str = Depends(get_current_user_id)):
    """A question about this one person, answered only from what is saved. The same safety check and daily allowance as a
    question in chat."""
    _person(user_id, person_id)
    question = " ".join(body.question.split())
    if quick := quick_answers.about_one(user_id, _person(user_id, person_id), question):      # a saved fact: no AI, nothing counted
        return {"answered": True, **quick}
    ask_router._require(user_id)
    checked = moderation.check(question)
    if not checked["safe"]:
        return {"answered": False, "answer": moderation.refusal(checked), "sources": []}
    _charge(user_id)()
    try:
        with privacy.for_ai(user_id):
            return agent.answer_about_person(user_id, person_id, question)
    except RateLimitError:
        raise _busy()


@router.patch("/{person_id}")
def update_person(person_id: int, body: PersonUpdate, user_id: str = Depends(get_current_user_id)):
    person = _person(user_id, person_id)
    fields = {k: (v or "").strip() for k, v in body.model_dump(exclude_unset=True).items()}
    if "name" in fields:
        fields["name"] = _name(fields["name"])
        if fields["name"].lower() != person["name"].lower():
            if any(p["name"].lower() == fields["name"].lower() and p["id"] != person_id for p in db.get_people(user_id)):
                raise HTTPException(409, f"You already have {fields['name']}. Use Merge if they're the same person.")
            # the old name stays as a nickname, so what is written with it still finds them
            fields["aliases"] = list(dict.fromkeys([*person["aliases"], person["name"]]))
    if fields:
        db.update_person(user_id, person_id, **fields)
        search_index.enqueue(user_id, "person", [person_id])
        search_index.enqueue(user_id, "note", [i for i, _ in db.get_note_links(user_id, person_id)])
        search_index.enqueue(user_id, "task", [i for i, _ in db.get_task_links(user_id, person_id)])
    return db.get_person(user_id, person_id)


@router.delete("/{person_id}")
def delete_person(person_id: int, only_if_unused: bool = False, user_id: str = Depends(get_current_user_id)):
    """`only_if_unused` is for Undo: a person that capture had just added goes only if nothing else points at them."""
    _ready()
    if only_if_unused and not people.is_unused(user_id, person_id):
        return {"ok": True, "kept": True}
    people.remove(user_id, person_id)
    return {"ok": True, "kept": False}


@router.post("/{person_id}/facts")
def add_fact(person_id: int, body: PersonFactCreate, user_id: str = Depends(get_current_user_id)):
    _person(user_id, person_id)
    value = " ".join(body.text.split())
    if not value:
        raise HTTPException(400, "Write something to remember.")
    today = date.today().isoformat()
    kind, said = people.typed_fact(value)
    if kind == "other":
        fact_id = db.add_fact(user_id, person_id, "other", value, observed_on=today)
    else:                            # "Lives in Bangalore": the city they have now, so the one before moves to Earlier
        added = people.remember(user_id, person_id, [{"type": kind, "value": said, "about": "self"}], None, today)
        fact_id = added[0]["id"] if added else None
    search_index.enqueue(user_id, "person", [person_id])
    return {"id": fact_id}


@router.post("/{person_id}/merge")
def merge_person(person_id: int, body: PersonMerge, user_id: str = Depends(get_current_user_id)):
    _person(user_id, person_id)
    try:
        return people.merge(user_id, person_id, body.into)
    except LookupError as e:
        raise HTTPException(400, str(e))


@router.post("/{person_id}/unlink")
def unlink(person_id: int, body: PersonUnlink, user_id: str = Depends(get_current_user_id)):
    """"That note wasn't about them": removes the link, and anything learned from those notes."""
    _person(user_id, person_id)
    learned = db.get_fact_ids_from_notes(user_id, body.note_ids)
    mine = {f["id"] for f in db.get_facts(user_id, person_id)}
    db.delete_facts(user_id, [i for i in learned if i in mine])
    db.unlink_person(user_id, person_id, note_ids=body.note_ids, task_ids=body.task_ids)
    search_index.enqueue(user_id, "person", [person_id])
    search_index.enqueue(user_id, "note", body.note_ids)
    search_index.enqueue(user_id, "task", body.task_ids)
    return {"ok": True}
