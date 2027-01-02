"""Documents (documents.py): kept encrypted, filed by the person's choice, and found by "my passport and my mom's PAN card"."""
import io
import zipfile
from datetime import date, timedelta

import pytest
from fastapi import HTTPException

import db
import documents
import now_cards
import quick_answers
import search_index
from api.routers import chat
from api.routers import documents as router
from api.schemas import ChatRequest
from test_people import U, world  # noqa: F401 - `world` is a fixture

TODAY = date.today()


def day(n):
    return (TODAY + timedelta(days=n)).isoformat()


@pytest.fixture
def ready(world, monkeypatch):                                                       # noqa: F811
    for seen in (db._documents_seen, db._links_seen, db._boards_seen):
        monkeypatch.setitem(seen, "ok", True)
    monkeypatch.delenv("DOCUMENT_AI_KEY", raising=False)

    def no_ai(*_a, **_k):
        raise AssertionError("no AI may be asked here")
    monkeypatch.setattr(documents.llm_budget, "chat", no_ai)
    monkeypatch.setattr(documents.requests, "post", no_ai)
    return world


def add(words, name="IMG_4021.jpg", data=b"secret bytes", mime="image/jpeg", locked=True, **more):
    return documents.add(U, data, mime, name, words, locked, **more)


def family():
    return (db.create_person(U, "Sunita", relation="Mother")["id"], db.create_person(U, "Rohan", relation="Friend")["id"])


def test_the_sentence_from_the_plan(ready):
    family()
    mine, _hers = add("my passport"), add("mom's passport")
    pan, _my_pan = add("mom's PAN card"), add("my pan card")
    found = documents.request(U, "my passport and my mom's PAN card")
    assert [(g["label"], g["best"], g["state"]) for g in found["groups"]] == [("Passport", mine["id"], "ok"), ("Sunita's PAN card", pan["id"], "ok")]
    assert found["answer"] == "Here are both."
    assert [m["id"] for g in found["groups"] for m in g["matches"]] == [mine["id"], pan["id"]]       # nobody else's is offered


@pytest.mark.parametrize("text, labels", [
    ("can you send me my passport, aadhaar and driving license", ["Passport", "Aadhaar card", "Driving licence"]),
    ("mummy ka pan card dikhao", ["Sunita's PAN card"]),
    ("Rohan's passport", ["Rohan's Passport"]),
    ("mom and Rohan's passport", ["Sunita's Passport", "Rohan's Passport"]),
    ("show my passport size photo and aadhar card", ["Passport-size photo", "Aadhaar card"]),
])
def test_ways_of_asking(ready, text, labels):
    family()
    add("my passport")
    assert [g["label"] for g in documents.request(U, text)["groups"]] == labels


@pytest.mark.parametrize("text", [
    "renew my passport", "my passport expires in June", "Rohan lost his passport", "buy a photo frame", "apply for a pan card for Mom",
    "passport photos to be taken tomorrow", "call the insurance company", "report", "photo", "I met Rohan about the contract",
])
def test_other_messages_are_left_alone(ready, text):
    family()
    assert documents.request(U, text) is None


def test_missing_and_expired_are_said(ready):
    old = add("my passport")
    documents.update(U, old, {"expiry_date": day(-10)})
    found = documents.request(U, "my passport and pan card")
    assert [g["state"] for g in found["groups"]] == ["expired", "missing"]
    assert found["answer"] == "Here is 1 of 2. Passport has expired. I don't have PAN card yet."


@pytest.mark.parametrize("words, title, kind", [
    ("sem2 marksheet", "Sem 2 marksheet", "marksheet"), ("my Sem 4 mark sheet", "Sem 4 mark sheet", "marksheet"), ("marksheet of 10th class", "Marksheet of 10th class", "marksheet"),
    ("B.Tech degree certificate", "B.Tech degree certificate", "degree"), ("HDFC bank statement Jul 2026", "HDFC bank statement Jul 2026", "bank"),
    ("my marksheet", "Marksheet", "marksheet"), ("this is the scanned copy of my passport", "Passport", "passport"), ("mummy ka pan card", "PAN card", "pan"),
    ("Mom's old US visa", "Old US visa", "visa"), ("passport expires 4 March 2031", "Passport", "passport"), ("PAN card ABCDE1234F for tax", "PAN card ••••234F for tax", "pan"),
])
def test_it_is_called_what_the_person_called_it(ready, words, title, kind):
    doc = add(words)
    assert (doc["title"], doc["doc_type"]) == (title, kind)


def test_two_of_a_kind_can_be_told_apart(ready):
    two, four = add("sem2 marksheet"), add("sem4 marksheet")
    assert (two["category"], two["owner"]) == ("Education", "Me")
    for text, best in (("sem 2 marksheet", two), ("my sem4 marksheet", four), ("marksheet of sem 2", two), ("semester 4 marksheet", four)):
        found = documents.request(U, text)["groups"]
        assert [g["best"] for g in found] == [best["id"]] and len(found[0]["matches"]) == 1, text
    both = documents.request(U, "sem 2 and sem 4 marksheet")["groups"]
    assert [g["best"] for g in both] == [two["id"], four["id"]]
    assert {m["id"] for m in documents.request(U, "my marksheets")["groups"][0]["matches"]} == {two["id"], four["id"]}
    assert add("sem 6", "marksheet.pdf")["title"] == "Sem 6 marksheet"                         # the file's name says what it is
    assert documents.update(U, add("degree"), {"title": "Sem 1 marksheet"})["doc_type"] == "marksheet"


def test_a_locked_file_goes_to_no_ai_and_is_unreadable_in_storage(ready, monkeypatch):
    indexed = []
    monkeypatch.setattr(search_index, "enqueue", lambda *a, **k: indexed.append(a))
    doc = add("my passport valid till 4 March 2031", locked=True)
    assert doc["locked"] and doc["title"] == "Passport" and doc["expiry_date"] == "2031-03-04"
    assert indexed == [] and doc.get("renew_task_id") is None
    assert all(b"secret" not in blob for blob in ready.storage.files.values()) and ready.storage.files
    row = ready.tables["document"][0]
    assert "Passport" not in str(row) and "IMG_4021" not in str(row)
    assert search_index._build(U) == []
    assert db.get_client().tables.get("task", []) == []


def test_read_and_file_a_word_file(ready, monkeypatch):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", "<w:t>Lease between Asha and Mr Rao. Account 123456789012.</w:t>")
    asked = []

    class Reply:
        class choices:                                                               # noqa: N801
            pass
    Reply.choices = [type("C", (), {"message": type("M", (), {"content": (
        '{"title": "Lease with Mr Rao", "type": "rent", "category": "Home", "expiry_date": "%s", "text": "Account 1234 5678 9012, notice two months", "tags": ["lease"]}' % day(200))})})]
    monkeypatch.setattr(documents.llm_budget, "chat", lambda *a, **k: asked.append(k["messages"]) or Reply)
    doc = add("", "scan1.docx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", locked=False)
    assert (doc["title"], doc["doc_type"], doc["category"]) == ("Lease with Mr Rao", "rent", "Home")
    assert "Lease between Asha" in asked[0][1]["content"]
    assert "5678" not in doc["extracted_text"] and "••••9012" in doc["extracted_text"]
    chunk = search_index._build(U, {"document": {doc["id"]}})[0]
    assert "notice two months" in chunk["text"]
    # locking it later forgets what was read
    doc = documents.update(U, doc, {"locked": True})
    assert doc["extracted_text"] == "" and search_index._build(U, {"document": {doc["id"]}}) == []


def test_photos_are_not_sent_without_the_paid_key(ready):
    assert add("", "passport_asha.jpg", locked=False)["title"] == "Passport"            # `ready` fails the test if any AI is asked


def test_an_expiry_date_makes_and_moves_one_renewal(ready):
    mom, _r = family()
    doc = add("mom's passport", locked=False)
    doc = documents.update(U, doc, {"expiry_date": day(400)})
    task = db.get_task(U, doc["renew_task_id"])
    assert (task["description"], task["due_date"], task["remind_on"]) == ("Renew Sunita's Passport", day(400), day(220))
    assert db.get_task_links(U, mom) == [(task["id"], mom)]
    doc = documents.update(U, doc, {"expiry_date": day(500)})
    assert [t["due_date"] for t in db.get_all_tasks_with_context(U)] == [day(500)]
    doc = documents.update(U, doc, {"expiry_date": None})
    assert db.get_all_tasks_with_context(U) == [] and doc["renew_task_id"] is None


def test_home_says_a_document_is_about_to_expire(ready):
    documents.update(U, add("my driving licence"), {"expiry_date": day(12)})
    card = now_cards.cards(U)[0]
    assert (card["kind"], card["title"], card["why"]) == ("document", "Driving licence", "Expires in 12 days")
    now_cards.put_away(U, "document", card["id"], "later")
    assert now_cards.cards(U) == []


def test_when_does_it_expire(ready):
    family()
    documents.update(U, add("my passport"), {"expiry_date": "2031-03-04"})
    documents.update(U, add("mom's passport"), {"expiry_date": "2029-01-02"})
    assert quick_answers.answer(U, "When does my passport expire?")["answer"] == "**Passport** is valid until **4 March 2031**."
    assert "2 January 2029" in quick_answers.answer(U, "till when is mom's passport valid?")["answer"]
    assert quick_answers.answer(U, "When does my visa expire?") is None


def test_checklists(ready):
    add("my passport")
    found = documents.request(U, "visa documents")
    assert found["bundle"] == "Visa documents" and found["answer"].startswith("**Visa documents**: 1 of 8 ready. Still missing: Passport-size photo")
    router.add_bundle(router.Bundle(title="Goa bike rental", items=[{"type": "licence", "label": "Driving licence"}, {"type": "passport", "label": "Passport"}]), U)
    mine = router.bundles(U)["bundles"][0]
    assert (mine["ready"], mine["total"], [g["state"] for g in mine["groups"]]) == (1, 2, ["missing", "ok"])
    assert documents.request(U, "Goa bike rental documents") or documents.request(U, "show Goa bike rental", sure=True)["bundle"] == "Goa bike rental"


def test_the_zip_has_readable_names_and_the_real_files(ready):
    family()
    a, b, c = add("my passport", data=b"one"), add("mom's pan card", data=b"two"), add("my passport", data=b"three")
    with zipfile.ZipFile(io.BytesIO(router.as_zip(router.Ids(ids=[a["id"], b["id"], c["id"]]), U).body)) as z:
        assert {n: z.read(n) for n in z.namelist()} == {"Passport.jpg": b"one", "Sunita's PAN card.jpg": b"two", "Passport (2).jpg": b"three"}


def test_nobody_else_can_open_or_change_it(ready):
    doc = add("my passport")
    for call in (lambda: router.file_of(doc["id"], "someone-else"), lambda: router.remove(doc["id"], "someone-else"),
                 lambda: router.thumbnail(doc["id"], "someone-else"), lambda: router.as_zip(router.Ids(ids=[doc["id"]]), "someone-else"),
                 lambda: router.edit(doc["id"], router.DocumentEdit(title="x"), "someone-else")):
        with pytest.raises(HTTPException) as e:
            call()
        assert e.value.status_code == 404


def test_a_saved_web_page_is_only_ever_downloaded(ready):
    doc = add("notes", "page.html", b"<script>steal()</script>", "text/html")
    r = router.file_of(doc["id"], U)
    assert r.media_type == "application/octet-stream" and r.headers["content-disposition"].startswith("attachment")
    assert "storage_path" not in documents.public(doc) and "extracted_text" not in documents.public(doc)


def test_deleting_removes_the_file(ready):
    doc = add("my passport")
    router.remove(doc["id"], U)
    assert ready.storage.files == {} and db.get_documents(U) == []
    add("my passport")
    documents.remove_all_files(U)
    assert ready.storage.files == {}


def test_in_chat(ready):
    add("my passport")
    reply = chat._without_ai(U, ChatRequest(text="show my passport"))
    assert reply["intent"] == "ask" and reply["documents"]["groups"][0]["label"] == "Passport"
    assert chat._document_reply(U, ChatRequest(text="show my passport", save_only=True)) is None


def test_before_the_migration_nothing_changes(world, monkeypatch):                    # noqa: F811
    monkeypatch.setattr(db, "documents_supported", lambda: False)
    assert documents.request(U, "my passport") is None and router.list_documents(U)["ready"] is False
    with pytest.raises(HTTPException) as e:
        router.search(router.Words(text="passport"), U)
    assert e.value.status_code == 503


@pytest.mark.parametrize("text, shown", [
    ("Aadhaar 1234 5678 9012", "Aadhaar ••••9012"), ("PAN ABCDE1234F", "PAN ••••234F"), ("Passport Z1234567", "Passport ••••4567"),
    ("DL MH12 20110012345", "DL ••••2345"), ("valid till 2031-03-04, year 2026", "valid till 2031-03-04, year 2026"),
    ("Rent 45000 a month for 2025-26", "Rent 45000 a month for 2025-26"), ("dated 04-03-2031", "dated 04-03-2031"),
])
def test_id_numbers_are_masked(text, shown):
    assert documents._masked(text) == shown
