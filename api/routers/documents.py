"""
api/routers/documents.py - documents and their checklists (documents.py), and saved links (links.py).

File bytes always come back through here, decrypted, to the signed-in owner. There are no storage addresses to leak.
"""

import io
import mimetypes
import re
import zipfile
from datetime import date
from typing import Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import db
import documents
import google_link
import links
import search_index
from api.auth import get_current_user_id
from api.rate_limit import limiter
from date_utils import to_valid_date

router = APIRouter()
links_router = APIRouter()

_RUN = "Documents aren't available yet."
# Shown in the page itself; anything else is only ever downloaded, so a saved web page can't run as the app.
_SAFE_TO_SHOW = {"application/pdf", "image/png", "image/jpeg", "image/webp", "image/heic", "image/heif", "image/gif", "text/plain"}


class DocumentEdit(BaseModel):
    title: Optional[str] = Field(None, max_length=120)
    description: Optional[str] = Field(None, max_length=400)
    category: Optional[str] = None
    owner: Optional[str] = Field(None, max_length=60)
    expiry_date: Optional[str] = None       # "" clears it
    initiative_id: Optional[int] = None
    locked: Optional[bool] = None


class Ids(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=50)


class Words(BaseModel):
    text: str = Field(min_length=1, max_length=200)


class BundleItem(BaseModel):
    type: Optional[str] = Field(None, max_length=30)
    label: str = Field(min_length=1, max_length=60)
    owner: str = Field("Me", max_length=60)


class Bundle(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    items: list[BundleItem] = Field(min_length=1, max_length=30)


class SharedLink(BaseModel):
    text: str = Field(min_length=4, max_length=3000)
    title: str = Field("", max_length=400)
    space_id: Optional[int] = None


class Why(BaseModel):
    text: str = Field(max_length=300)


class LinkEdit(BaseModel):
    why: Optional[str] = Field(None, max_length=300)
    tags: Optional[list[str]] = Field(None, max_length=20)
    space_id: Optional[int] = None


def _ready() -> None:
    if not db.documents_supported():
        raise HTTPException(503, _RUN)


def _get(user_id: str, document_id: int) -> dict:
    _ready()
    doc = db.get_document(user_id, document_id)
    if not doc:
        raise HTTPException(404, "That document doesn't exist.")
    return doc


def _file_name(doc: dict) -> str:
    """ "Mom's PAN card.jpg", not "IMG_4021.jpg"."""
    ext = doc["file_name"].rsplit(".", 1)[-1] if "." in doc["file_name"] else (mimetypes.guess_extension(doc["mime_type"]) or "").lstrip(".")
    base = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", documents.named(doc)).strip(". ") or "document"
    return f"{base}.{ext}" if re.fullmatch(r"\w{1,8}", ext) else base


def _bytes(doc: dict) -> bytes:
    try:
        data = documents.bytes_of(doc)
    except google_link.Trouble as e:
        raise HTTPException(502, str(e)) from e
    if doc["mime_type"].startswith("application/vnd.google-apps."):
        doc["mime_type"], doc["file_name"] = "application/pdf", f"{doc['file_name']}.pdf"      # a Google Doc comes as a PDF
    return data


def _check_space(user_id: str, space_id) -> None:
    if space_id is not None and not db.get_initiative(user_id, space_id):
        raise HTTPException(400, "That space doesn't exist.")


@router.get("")
def list_documents(user_id: str = Depends(get_current_user_id)):
    if not db.documents_supported():
        return {"ready": False, "reads_pictures": False, "documents": []}
    return {"ready": True, "reads_pictures": documents.reads_pictures(), "documents": [documents.public(d) for d in db.get_documents(user_id)]}


@router.post("")
@limiter.limit("60/minute")
async def upload(request: Request, file: UploadFile, locked: bool = Form(True), words: str = Form(""), space_id: Optional[int] = Form(None),
                 user_id: str = Depends(get_current_user_id)):
    """One file. `locked` is the person's own choice for it, and the safe one when nothing is said."""
    await run_in_threadpool(_ready)
    data = await file.read(documents.MAX_FILE_BYTES + 1)
    if not data:
        raise HTTPException(400, "That file is empty.")
    if len(data) > documents.MAX_FILE_BYTES:
        raise HTTPException(413, "Files can be up to 15 MB.")
    await run_in_threadpool(_check_space, user_id, space_id)
    name = file.filename or "document"
    mime = file.content_type if file.content_type and file.content_type != "application/octet-stream" else mimetypes.guess_type(name)[0] or "application/octet-stream"
    try:
        return documents.public(await run_in_threadpool(documents.add, user_id, data, mime, name, words[:200], locked, space_id))
    except documents.Full as e:
        raise HTTPException(402, "Your document storage is full. Delete a file you no longer need, or move to a bigger plan.") from e


@router.post("/search")
def search(body: Words, user_id: str = Depends(get_current_user_id)):
    _ready()
    return documents.request(user_id, body.text, sure=True) or {"answer": "Nothing saved matches that.", "groups": []}


@router.post("/zip")
def as_zip(body: Ids, user_id: str = Depends(get_current_user_id)):
    out, used = io.BytesIO(), set()
    docs = [_get(user_id, i) for i in dict.fromkeys(body.ids)]
    if sum(d["size_bytes"] for d in docs) > 150 * 1024 * 1024:
        raise HTTPException(413, "That is too much for one ZIP. Choose fewer files.")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        for doc in docs:
            data = _bytes(doc)
            name = _file_name(doc)
            stem, dot, ext = name.rpartition(".")
            n = 2
            while name.lower() in used:
                name, n = (f"{stem} ({n}){dot}{ext}" if dot else f"{ext} ({n})"), n + 1
            used.add(name.lower())
            z.writestr(name, data)
    return Response(out.getvalue(), media_type="application/zip", headers={"Cache-Control": "no-store", "Content-Disposition":
                                                                           f'attachment; filename="MyConfia documents {date.today().isoformat()}.zip"'})


# ---- checklists (declared before /{document_id})

@router.get("/bundles")
def bundles(user_id: str = Depends(get_current_user_id)):
    """The person's checklists as they stand now, and the ready-made ones to start from."""
    if not db.documents_supported():
        return {"bundles": [], "templates": []}
    docs = db.get_documents(user_id)
    return {"bundles": [{"id": b["id"], **documents.checklist(b["title"], b["items"], docs)} for b in db.get_bundles(user_id)],
            "templates": [{"title": t, "items": [{"type": n, "label": documents.TYPES[n][0], "owner": "Me"} for n in needs]} for t, _w, needs in documents.BUNDLES.values()]}


@router.post("/bundles")
def add_bundle(body: Bundle, user_id: str = Depends(get_current_user_id)):
    _ready()
    if len(db.get_bundles(user_id)) >= 30:
        raise HTTPException(400, "That is a lot of checklists. Remove one first.")
    return db.add_bundle(user_id, body.title.strip(), [i.model_dump() for i in body.items])


@router.put("/bundles/{bundle_id}")
def edit_bundle(bundle_id: int, body: Bundle, user_id: str = Depends(get_current_user_id)):
    _ready()
    db.update_bundle(user_id, bundle_id, body.title.strip(), [i.model_dump() for i in body.items])
    return {"ok": True}


@router.delete("/bundles/{bundle_id}")
def remove_bundle(bundle_id: int, user_id: str = Depends(get_current_user_id)):
    _ready()
    db.delete_bundle(user_id, bundle_id)
    return {"ok": True}


# ---- one document

@router.get("/{document_id}/file")
def file_of(document_id: int, user_id: str = Depends(get_current_user_id)):
    return send_file(_get(user_id, document_id))


def send_file(doc: dict) -> Response:
    """Also used for a file in a shared space (api/routers/sharing.py), after its own check."""
    data = _bytes(doc)
    show = doc["mime_type"] in _SAFE_TO_SHOW
    return Response(data, media_type=doc["mime_type"] if show else "application/octet-stream", headers={
        "Content-Disposition": f"{'inline' if show else 'attachment'}; filename*=UTF-8''{quote(_file_name(doc))}",
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"})


@router.get("/{document_id}/thumbnail")
def thumbnail(document_id: int, user_id: str = Depends(get_current_user_id)):
    doc = _get(user_id, document_id)
    if not doc.get("thumb_path"):
        raise HTTPException(404, "No picture for this one.")
    return Response(documents.read_object(doc["thumb_path"]), media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})


@router.patch("/{document_id}")
def edit(document_id: int, body: DocumentEdit, user_id: str = Depends(get_current_user_id)):
    doc, fields = _get(user_id, document_id), body.model_dump(exclude_unset=True)
    if "category" in fields and fields["category"] not in documents.CATEGORIES:
        raise HTTPException(400, "Choose one of the categories.")
    if "title" in fields and not (fields["title"] or "").strip():
        raise HTTPException(400, "It needs a name.")
    if "expiry_date" in fields:
        if fields["expiry_date"] and not to_valid_date(fields["expiry_date"]):
            raise HTTPException(400, "That date can't be read. Pick it again.")
        fields["expiry_date"] = fields["expiry_date"] or None
    if "initiative_id" in fields:
        _check_space(user_id, fields["initiative_id"])
    return documents.public(documents.update(user_id, doc, fields) if fields else doc)


@router.delete("/{document_id}")
def remove(document_id: int, user_id: str = Depends(get_current_user_id)):
    documents.remove(user_id, _get(user_id, document_id))
    return {"ok": True}


# ---- links

@links_router.post("")
@limiter.limit("30/minute")
def save_link(request: Request, body: SharedLink, user_id: str = Depends(get_current_user_id)):
    if not db.links_supported():
        raise HTTPException(503, _RUN)
    _check_space(user_id, body.space_id)
    done = links.save(user_id, body.text, body.space_id, body.title)
    if not done:
        raise HTTPException(400, "There is no link in that.")
    return {**links.saved_reply(done), "known": done["known"]}


@links_router.post("/{task_id}/why")
def link_why(task_id: int, body: Why, user_id: str = Depends(get_current_user_id)):
    if not db.links_supported():
        raise HTTPException(503, _RUN)
    try:
        task = db.get_task(user_id, task_id)
    except Exception:  # noqa: BLE001 - not there, or not theirs
        raise HTTPException(404, "That item doesn't exist.")
    done = links.add_why(user_id, task, body.text)
    return {"link": links.card(done, None)}


@links_router.patch("/{task_id}")
def edit_link(task_id: int, body: LinkEdit, user_id: str = Depends(get_current_user_id)):
    """Why it was kept, its tags, or the space it is in. Only what is sent changes."""
    if not db.links_supported():
        raise HTTPException(503, _RUN)
    try:
        task = db.get_task(user_id, task_id)
    except Exception:  # noqa: BLE001 - not there, or not theirs
        task = None
    if not task or not task.get("link"):
        raise HTTPException(404, "That link doesn't exist.")
    said = body.model_dump(exclude_unset=True)
    changes = {}
    if "why" in said:
        changes["detail"] = " ".join((body.why or "").split()) or None
    if "tags" in said:
        seen = {}
        for tag in body.tags or []:
            tag = " ".join(tag.split()).lstrip("#")[:30]
            if tag:
                seen.setdefault(tag.lower(), tag)
        changes["link"] = {**task["link"], "tags": list(seen.values())}
    if "space_id" in said:
        _check_space(user_id, body.space_id)
        changes["initiative_id"] = body.space_id
        # Its list follows: the list of the same name in that space, made if there is none.
        source = db.get_list(user_id, task["list_id"]) if task.get("list_id") else None
        if source and (source.get("initiative_id") or None) != (body.space_id or None):
            target = db.find_list(user_id, source["name"], body.space_id) or db.create_list(user_id, source["name"], source.get("emoji"), initiative_id=body.space_id)
            changes["list_id"] = target["id"]
    if changes:
        db.update_task_fields(user_id, task_id, **changes)
        search_index.enqueue(user_id, "task", [task_id])
    return {"ok": True}
