"""
api/schemas.py — Pydantic request models for the FastAPI backend.

Response bodies mostly pass through the plain dicts db.py already returns
(Supabase rows) rather than re-modeling every field - only request bodies
need real validation here.
"""

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

# Generous caps on every field that ends up inside an LLM prompt - not
# about legitimate use (even a long rambling voice transcript is nowhere
# near these), but a cheap, free mitigation against two real things: a
# giant payload run up against Groq's shared per-account rate/cost
# budget, and "burying" a prompt-injection attempt inside enough padding
# that it's more likely to slip past both moderation.py and the model's
# own attention. NOTE_MAX_LEN covers actual note/question content;
# the same reason applies to anything else that reaches a prompt.
NOTE_MAX_LEN = 20_000
QUERY_MAX_LEN = 2_000


class CaptureRequest(BaseModel):
    raw_text: str = Field(..., max_length=NOTE_MAX_LEN)
    # Opt-in device location (see ChatInput.tsx's location toggle) - None
    # unless the user tapped "Add my location" for this specific note.
    geo_lat: Optional[float] = None
    geo_lng: Optional[float] = None


class AskRequest(BaseModel):
    query: str = Field(..., max_length=QUERY_MAX_LEN)
    # Recent chat turns as [{"role": "user"|"assistant", "content": str}, ...] -
    # same shape the frontend already needs to render the conversation.
    history: list[dict[str, Any]] = []


class ChatRequest(BaseModel):
    """One unified chat input - api/routers/chat.py classifies it as
    capture or ask and delegates to the matching flow (see that module's
    docstring). Superset of CaptureRequest/AskRequest's fields."""
    text: str = Field(..., max_length=NOTE_MAX_LEN)
    history: list[dict[str, Any]] = []
    geo_lat: Optional[float] = None
    geo_lng: Optional[float] = None
    # The category the user picked for THIS note in the input bar. When set it is
    # used as-is instead of the model's guess; null/absent means "decide for me".
    initiative_id: Optional[int] = None
    # Asked or said inside a space (its own chat): what is saved goes there, and a question looks there first.
    space_id: Optional[int] = None
    # "Save it as a note instead" after the app mistook a to-do for a request to the assistant:
    # skips intent classification and logs the text as a note (moderation still applies).
    as_note: bool = False
    # The Today screen's box: save whatever was typed or said (tasks and notes), never answer a question. Skips the
    # model call that decides note-or-question; an obvious question (matched by rules) is told to go to Home instead.
    # Commands to the app ("create a list...") are still carried out.
    save_only: bool = False
    # The date on the phone (YYYY-MM-DD). The server's clock is UTC, so without it "today" is a day off for part of every day.
    today: Optional[str] = Field(None, max_length=10)
    # Made by the app for each message, so it can ask what became of it when the connection dropped (sent.py).
    id: Optional[str] = Field(None, pattern=r"^[0-9a-f-]{16,40}$")


class InteractionUpdate(BaseModel):
    date: Optional[str] = None
    location: Optional[str] = None
    appearance: Optional[str] = None
    summary: Optional[str] = None
    raw_text: Optional[str] = None
    decisions: Optional[list[str]] = None
    concerns: Optional[list[str]] = None
    initiative_id: Optional[int] = None
    draft: bool = False              # saved while still being written: kept as it is, nothing reads it yet
    was: Optional[str] = None        # the wording before the first of those saves, so what is remembered can follow the whole edit


class NoteCreate(BaseModel):
    raw_text: str
    initiative_id: Optional[int] = None


class TaskOrder(BaseModel):
    ids: list[int]


class TaskStatusUpdate(BaseModel):
    status: Optional[str] = None  # "open" | "done"
    owner: Optional[str] = None  # "me" | "them"
    # Edits to the task itself. A field sent as null clears it (e.g. remove the time);
    # a field left out is untouched - so these are read with exclude_unset.
    description: Optional[str] = Field(None, max_length=3000)  # room for a pasted link, which is taken out of it (at most 500 are kept)
    due_date: Optional[str] = Field(None, max_length=10)   # YYYY-MM-DD
    due_time: Optional[str] = Field(None, max_length=8)    # HH:MM
    # Options the user sets on a task (needs scripts/migration_38_task_options.sql).
    priority: Optional[str] = Field(None, max_length=10)       # "high" | "normal" | "low"
    remind_on: Optional[str] = Field(None, max_length=10)      # YYYY-MM-DD, null clears the reminder
    remind_time: Optional[str] = Field(None, max_length=8)     # HH:MM that day; null = the default, 9 AM (needs migration 41)
    remind_before: Optional[int] = None                         # minutes before the due time to remind; null clears it (needs migration 45)
    remind_email: Optional[bool] = None                         # the reminder also goes out by email (needs migration 66)
    initiative_id: Optional[int] = None                         # move the task to another category; null = Others
    # Lists and repeats (needs scripts/migration_40_lists.sql).
    list_id: Optional[int] = None                          # null = the main Tasks list
    repeat: Optional[str] = Field(None, max_length=20)     # daily | weekdays | weekly | monthly | yearly | hours:N
    detail: Optional[str] = Field(None, max_length=3000)
    link: Optional[str] = Field(None, max_length=2000)     # the address that goes with it; null takes it off


class TaskCreate(BaseModel):
    """An item typed straight into a list (the quick-add box), no capture involved."""
    description: str = Field(..., max_length=3000)         # a link pasted in it is taken out (at most 500 are kept)
    list_id: Optional[int] = None
    due_date: Optional[str] = Field(None, max_length=10)
    due_time: Optional[str] = Field(None, max_length=8)
    repeat: Optional[str] = Field(None, max_length=20)
    initiative_id: Optional[int] = None                    # the category it belongs to; null = Others


class ListCreate(BaseModel):
    name: str = Field(..., max_length=40)
    emoji: Optional[str] = Field(None, max_length=8)
    initiative_id: Optional[int] = None                    # the space it lives in (needs migration 43)


class ListUpdate(BaseModel):
    name: Optional[str] = Field(None, max_length=40)
    emoji: Optional[str] = Field(None, max_length=8)
    initiative_id: Optional[int] = None


class PushKeys(BaseModel):
    p256dh: str = Field(..., max_length=200)
    auth: str = Field(..., max_length=100)


class PushSubscribeRequest(BaseModel):
    """What the browser's PushManager.subscribe() returns, plus the device's IANA time zone."""
    endpoint: str = Field(..., max_length=1000)
    keys: PushKeys
    timezone: str = Field("UTC", max_length=64)


class PushUnsubscribeRequest(BaseModel):
    endpoint: str = Field(..., max_length=1000)


class PushPrefsRequest(BaseModel):
    """One device's reminder choices. Any field left out stays as it was."""
    endpoint: str = Field(..., max_length=1000)
    morning_on: Optional[bool] = None
    morning_time: Optional[str] = Field(None, max_length=8)   # "HH:MM", the device's local time
    evening_on: Optional[bool] = None
    evening_time: Optional[str] = Field(None, max_length=8)
    alarm_style: Optional[bool] = None


class UserPreferenceUpdate(BaseModel):
    theme: Optional[str] = None                        # 'dark' | 'light'
    font_size: Optional[str] = None                     # 'small' | 'default' | 'large'
    usage_mode: Optional[str] = None                    # 'work' | 'personal' | 'both'


class EmailPrefUpdate(BaseModel):
    morning_on: Optional[bool] = None
    morning_time: Optional[str] = Field(None, max_length=8)
    timezone: Optional[str] = Field(None, max_length=64)


class PersonCreate(BaseModel):
    name: str = Field(..., max_length=60)
    relation: str = Field("", max_length=40)


class PersonUpdate(BaseModel):
    name: Optional[str] = Field(None, max_length=60)
    relation: Optional[str] = Field(None, max_length=40)
    role: Optional[str] = Field(None, max_length=80)
    company: Optional[str] = Field(None, max_length=80)


class PersonFactCreate(BaseModel):
    text: str = Field(..., max_length=200)


class PersonFactEdit(BaseModel):
    text: Optional[str] = Field(None, max_length=200)
    since: Optional[str] = Field(None, max_length=10)    # YYYY-MM-DD; "" = back to the day it was noted


class PersonAsk(BaseModel):
    question: str = Field(..., min_length=2, max_length=300)


class PersonMerge(BaseModel):
    into: int


class PersonUnlink(BaseModel):
    note_ids: list[int] = []
    task_ids: list[int] = []


class PendingAnswer(BaseModel):
    action: str = Field(..., max_length=10)     # "link" | "create" | "dismiss" | "update"
    person_id: Optional[int] = None


class InitiativeCreate(BaseModel):
    name: str
    color: Optional[str] = None


class InitiativeUpdate(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None
    privacy: Optional[Literal["smart", "private"]] = None      # privacy.py


class ConnectionChoice(BaseModel):
    """What a connected app may see and do (connections.py). Only what is sent changes."""
    all_spaces: Optional[bool] = None
    spaces: Optional[list[int]] = Field(None, max_length=500)
    others: Optional[bool] = None
    can_write: Optional[bool] = None
    documents: Optional[bool] = None
    paused: Optional[bool] = None
