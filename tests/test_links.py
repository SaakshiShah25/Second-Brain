"""Saved links (links.py): one watchlist, and a server that can't be talked into opening private addresses."""
import json
import socket

import pytest

import db
import links
import quick_answers
from api.routers import chat
from api.schemas import ChatRequest
from test_people import U, capture, world  # noqa: F401 - `world` is a fixture

PAGES = {
    "https://www.youtube.com/oembed": ("application/json", json.dumps({"title": "How to rest &amp; reset", "thumbnail_url": "https://i.ytimg.com/vi/abc/hq.jpg"})),
    "https://www.youtube.com/watch": ("text/html", '<title>x</title>"lengthSeconds":"754"'),
    "https://example.org/post": ("text/html", '<meta property="og:title" content="On sleep | example.org"><meta content="/a.jpg" property="og:image">'),
    "https://www.netflix.com/title/1": ("text/html", "<title>Netflix</title>"),
}


@pytest.fixture
def ready(world, monkeypatch):                                                       # noqa: F811
    monkeypatch.setitem(db._links_seen, "ok", True)
    monkeypatch.setattr(links, "fetch", lambda url, limit=0: next(((url, t, b.encode()) for u, (t, b) in PAGES.items() if url.startswith(u)), None))
    return world


def say(text, **more):
    return chat._link_reply(U, ChatRequest(text=text, **more))


def test_a_youtube_link_with_who_said_so(ready):
    rohan = db.create_person(U, "Rohan", relation="Friend")["id"]
    reply = say("https://youtu.be/abc?si=TRACK Rohan said watch this")
    card = reply["link"]
    assert reply["answer"] == "Saved to **To watch**."
    assert (card["title"], card["source"], card["minutes"], card["by"], card["why"]) == ("How to rest & reset", "YouTube", 13, "Rohan", "Rohan said watch this")
    assert card["url"] == "https://www.youtube.com/watch?v=abc" and card["image"].startswith("https://i.ytimg.com")
    assert db.get_task_links(U, rohan) == [(card["task_id"], rohan)]
    assert "youtube" not in str(ready.tables["task"]).lower()                         # kept encrypted
    again = say("https://www.youtube.com/watch?v=abc&feature=share")
    assert again["answer"] == "Already on **To watch**." and len(ready.tables["task"]) == 1


def test_where_links_go(ready):
    assert say("https://example.org/post")["list_name"] == "Articles"
    assert say("https://example.org/post?x=2")["link"]["title"] == "On sleep"
    netflix = say("https://www.netflix.com/title/1 Dark")
    assert (netflix["list_name"], netflix["link"]["title"]) == ("To watch", "Dark")   # it shows us nothing, so the words are the title
    assert say("https://www.amazon.in/dp/B0")["list_name"] == "To buy"


def test_movies_and_links_share_one_watchlist(ready):
    movies = db.create_list(U, "Movies")
    assert say("https://youtu.be/abc")["list_name"] == "Movies" and [x["id"] for x in db.get_lists(U)] == [movies["id"]]


def test_a_note_that_holds_a_link_is_still_a_note(ready):
    assert say("Met Priya today. " * 20 + "https://example.org/post") is None
    assert say("what is https://example.org/post about?") is None
    assert say("https://example.org/post", as_note=True) is None


def test_twenty_minutes(ready):
    say("https://youtu.be/abc")
    found = quick_answers.answer(U, "I have 20 minutes, what should I watch?")
    assert found["answer"].startswith("These fit in 20 minutes:\n- [How to rest & reset](https://www.youtube.com/watch?v=abc) (13 min, YouTube)")
    assert quick_answers.answer(U, "I have 5 minutes, what should I watch?")["answer"] == "Nothing saved fits in 5 minutes."


@pytest.mark.parametrize("address", ["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1", "192.168.1.1", "::ffff:10.0.0.1", "0.0.0.0", "100.64.0.1"])
def test_private_addresses_are_never_opened(monkeypatch, address):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port, **_: [(0, 0, 0, "", (address, port))])
    opened = []
    monkeypatch.setattr(links.urllib3, "HTTPSConnectionPool", lambda *a, **k: opened.append(a))
    monkeypatch.setattr(links.urllib3, "HTTPConnectionPool", lambda *a, **k: opened.append(a))
    assert links.fetch("https://looks-fine.example/") is None and links.fetch("http://looks-fine.example/") is None and opened == []


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://example.org/a", "https://example.org:8443/", "http://user:pw@example.org/", "https:///x"])
def test_only_ordinary_web_addresses(monkeypatch, url):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: pytest.fail("looked up"))
    assert links.fetch(url) is None


def test_a_redirect_is_checked_again(monkeypatch):
    seen = []
    monkeypatch.setattr(links, "_public_address", lambda host, port: seen.append(host) or ("93.184.216.34" if host == "example.org" else None))

    class Pool:
        def __init__(self, *_a, **_k): pass
        def close(self): pass
        def request(self, *_a, **_k):
            return type("R", (), {"status": 302, "headers": {"location": "http://metadata.internal/"}, "close": lambda self: None})()
    monkeypatch.setattr(links.urllib3, "HTTPSConnectionPool", Pool)
    assert links.fetch("https://example.org/") is None and seen == ["example.org", "metadata.internal"]


# ---------------------------------------------------------------- a link that comes with a to-do

FORM = "https://docs.google.com/forms/d/e/1FAIp/viewform?usp=share_link&token=A9"


@pytest.mark.parametrize("typed, words, detail", [
    (f"Fill the passport form {FORM}", "Fill the passport form", None),
    (f"Fill the passport form: {FORM} by Friday", "Fill the passport form by Friday", None),
    (f"Pay the bill at ({FORM}).", "Pay the bill.", None),
    (f"{FORM} submit before Monday", "submit before Monday", None),
    (FORM, "Open docs.google.com", None),
])
def test_a_link_typed_with_a_todo_is_taken_out_of_the_words(typed, words, detail):
    assert links.lift(typed) == (words, detail, FORM)


def test_a_link_in_the_details_leaves_the_rest_of_them():
    assert links.lift("Renew passport", f"Take the old one. Form here: {FORM}") == ("Renew passport", "Take the old one. Form", FORM)
    assert links.lift("Call Mom", "before 8") == ("Call Mom", "before 8", None)


@pytest.mark.parametrize("text, todo", [
    (f"Fill this form by Friday {FORM}", True), (f"please submit the documents {FORM}", True), (f"Remind me to pay the electricity bill {FORM}", True),
    (f"Passport form, due 5 Jan {FORM}", True), ("https://youtu.be/abc watch this by Friday", False), ("https://example.org/post", False),
    ("Rohan sent this article https://example.org/post", False), ("read this tomorrow https://example.org/post", False),
])
def test_something_to_do_is_not_put_on_a_reading_list(ready, text, todo):
    assert links.is_todo(text) is todo
    assert (say(text) is None) is todo


def test_a_link_in_a_message_goes_to_the_todo_it_was_written_with():
    todo = lambda d: {"description": d}                                                                               # noqa: E731
    one = [{"follow_ups": [todo("Fill out the passport application")]}]
    links.attach(f"Need to get this done by Friday {FORM}", one)
    assert one[0]["follow_ups"][0]["link_url"] == FORM
    two = [{"follow_ups": [todo("Pay the electricity bill"), todo("Book the dentist")]}]
    links.attach("Pay the electricity bill https://bills.example/1\nBook the dentist\nhttps://dentist.example/2", two)
    assert [i["link_url"] for i in two[0]["follow_ups"]] == ["https://bills.example/1", "https://dentist.example/2"]
    none = [{"follow_ups": [todo("Buy milk"), todo("Call Asha")]}]
    links.attach("Buy milk. Call Asha. Nice photos: https://photos.example/9", none)
    assert not any("link_url" in i for i in none[0]["follow_ups"])                                                    # nothing is guessed


def test_a_message_with_something_to_do_and_a_link_saves_both(ready):
    capture(ready, f"Fill the passport form by Friday {FORM}", [], summary="", keep_note=False, follow_ups=[{"description": "Fill the passport form", "owner": "me"}])
    [task] = db.get_all_tasks_with_context(U)
    assert (task["description"], task["link"]["url"], task.get("list_id")) == ("Fill the passport form", FORM, None)
    assert "docs.google" not in str(ready.tables["task"]).lower()                                                     # kept encrypted
