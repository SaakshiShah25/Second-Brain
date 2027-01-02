"""
links.py - one place for everything people tell you to watch, read or try.

A link is an item on a list ("To watch", "Articles", "To buy") with the link kept on it, so reminders, spaces and ticking off
work as for any item. Rules only, no AI. We keep the address, title, picture, length and who suggested it - never the video.

The server opens the page to learn its title, so it must never be talked into opening something private: only http(s), only
the usual ports, only public addresses - checked again on every redirect, and the connection goes to the address checked.
"""

import html
import ipaddress
import json
import re
import socket
from datetime import date
from typing import Optional
from urllib.parse import parse_qs, quote, urljoin, urlsplit, urlunsplit

import certifi
import urllib3

import date_utils
import db
import people
import text_utils

URL = re.compile(r"(?:https?://|www\.)[^\s<>\"'“”]+", re.I)
_AGENT = "Mozilla/5.0 (compatible; LinkPreview/1.0)"
MAX_PAGE = 600_000
TIMEOUT = 6

# what to do with it -> (its list, what the card says)
KINDS = {"watch": "To watch", "read": "Articles", "listen": "To listen", "buy": "To buy", "visit": "Places to visit"}
_SITES = [      # (address, name, kind)
    (r"youtube\.com|youtu\.be", "YouTube", "watch"), (r"netflix\.com", "Netflix", "watch"), (r"primevideo\.com", "Prime Video", "watch"),
    (r"hotstar\.com|jiocinema\.com|jiohotstar\.com", "JioHotstar", "watch"), (r"vimeo\.com", "Vimeo", "watch"), (r"sonyliv\.com", "SonyLIV", "watch"),
    (r"zee5\.com", "ZEE5", "watch"), (r"instagram\.com", "Instagram", "watch"), (r"tiktok\.com", "TikTok", "watch"), (r"ted\.com", "TED", "watch"),
    (r"spotify\.com", "Spotify", "listen"), (r"podcasts\.apple\.com", "Apple Podcasts", "listen"), (r"music\.apple\.com", "Apple Music", "listen"),
    (r"jiosaavn\.com", "JioSaavn", "listen"), (r"soundcloud\.com", "SoundCloud", "listen"), (r"audible\.\w+(?:\.\w+)?", "Audible", "listen"),
    (r"amazon\.\w+(?:\.\w+)?|amzn\.\w+", "Amazon", "buy"), (r"flipkart\.com", "Flipkart", "buy"), (r"myntra\.com", "Myntra", "buy"), (r"meesho\.com", "Meesho", "buy"),
    (r"nykaa\.com", "Nykaa", "buy"), (r"etsy\.com", "Etsy", "buy"), (r"ajio\.com", "AJIO", "buy"), (r"ikea\.com", "IKEA", "buy"),
    (r"maps\.app\.goo\.gl|maps\.google\.\w+(?:\.\w+)?", "Google Maps", "visit"), (r"tripadvisor\.\w+(?:\.\w+)?", "Tripadvisor", "visit"),
    (r"airbnb\.\w+(?:\.\w+)?", "Airbnb", "visit"), (r"zomato\.com", "Zomato", "visit"), (r"booking\.com", "Booking.com", "visit"),
    (r"substack\.com", "Substack", "read"), (r"medium\.com", "Medium", "read"), (r"linkedin\.com", "LinkedIn", "read"), (r"x\.com|twitter\.com", "X", "read"),
]


def find(text: str) -> Optional[str]:
    m = URL.search(text or "")
    if not m:
        return None
    url = m.group(0).rstrip(").,;!?]}")
    return url if url.lower().startswith("http") else f"https://{url}"


def _host(url: str) -> str:
    return (urlsplit(url).hostname or "").lower().removeprefix("www.").removeprefix("m.")


def site(url: str) -> tuple:
    """(name, kind) of the place a link is from."""
    host = _host(url)
    for pattern, name, kind in _SITES:
        if re.fullmatch(rf"(?:[\w-]+\.)*(?:{pattern})", host):
            return name, kind
    if "google." in host and "/maps" in url:
        return "Google Maps", "visit"
    return host, "read"


def tidy(url: str) -> str:
    """Without the tracking parts, so the same video shared twice is one item."""
    p = urlsplit(url)
    keep = [q for q in p.query.split("&") if q and not re.match(r"(?i)(?:utm_\w+|si|igsh|igshid|fbclid|gclid|feature|pp|ref|ref_|source|share\w*|smid|mc_\w+)=", q)]
    host = (p.hostname or "").lower()
    if host == "youtu.be" and len(p.path) > 1:
        return f"https://www.youtube.com/watch?v={p.path[1:].split('/')[0]}"
    return urlunsplit((p.scheme.lower(), p.netloc.lower(), p.path.rstrip("/") or "/", "&".join(keep), ""))


# ---------------------------------------------------------------- looking at the page

def _public_address(host: str, port: int) -> Optional[str]:
    """An address of this host, only if every one it has is on the public internet."""
    try:
        found = {info[4][0] for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)}
    except (OSError, UnicodeError):
        return None
    if not found:
        return None
    for a in found:
        ip = ipaddress.ip_address(a.split("%")[0])
        mapped = getattr(ip, "ipv4_mapped", None) or ip
        if not mapped.is_global or mapped.is_multicast:
            return None
    return sorted(found, key=lambda a: ":" in a)[0]


def fetch(url: str, limit: int = MAX_PAGE) -> Optional[tuple]:
    """(final address, content type, first bytes), or None. Never raises."""
    for _ in range(4):
        p = urlsplit(url)
        try:
            port = p.port or (443 if p.scheme == "https" else 80)
        except ValueError:
            return None
        if p.scheme not in ("http", "https") or port not in (80, 443) or not p.hostname or p.username:
            return None
        address = _public_address(p.hostname, port)
        if not address:
            return None
        pool = None
        try:
            options = {"timeout": urllib3.Timeout(connect=4, read=TIMEOUT), "retries": False, "maxsize": 1}
            if p.scheme == "https":
                pool = urllib3.HTTPSConnectionPool(address, port, server_hostname=p.hostname, assert_hostname=p.hostname,
                                                   cert_reqs="CERT_REQUIRED", ca_certs=certifi.where(), **options)
            else:
                pool = urllib3.HTTPConnectionPool(address, port, **options)
            path = (quote(p.path, safe="/%:@!$&'()*+,;=~-._") or "/") + (f"?{p.query}" if p.query else "")
            r = pool.request("GET", path, headers={"Host": p.hostname, "User-Agent": _AGENT, "Accept": "text/html,application/json", "Accept-Language": "en",
                                                   "Accept-Encoding": "gzip"}, redirect=False, preload_content=False)
            try:
                if r.status in (301, 302, 303, 307, 308) and r.headers.get("location"):
                    url = urljoin(url, r.headers["location"])
                    continue
                if r.status != 200:
                    return None
                body = b""
                for piece in r.stream(16384, decode_content=True):
                    body += piece
                    if len(body) >= limit:
                        break
                return url, r.headers.get("content-type", ""), body[:limit]
            finally:
                r.close()
        except Exception:  # noqa: BLE001 - slow, down, refused, bad certificate: the link is saved with less
            return None
        finally:
            if pool:
                pool.close()
    return None


def _clean(value, most: int = 160) -> str:
    text = " ".join(html.unescape(re.sub(r"<[^>]+>", "", str(value or ""))).split())
    return text if len(text) <= most else text[:most].rsplit(" ", 1)[0] + "…"


def _meta(page: str, *names: str) -> str:
    for name in names:
        for tag in re.findall(r"<meta\b[^>]{0,2000}>", page, re.I):
            if re.search(rf"(?:property|name|itemprop)\s*=\s*[\"']{re.escape(name)}[\"']", tag, re.I):
                m = re.search(r"content\s*=\s*(\"[^\"]*\"|'[^']*')", tag, re.I)
                if m and m.group(1)[1:-1].strip():
                    return m.group(1)[1:-1].strip()
    return ""


def _picture(url: str, base: str) -> Optional[str]:
    full = urljoin(base, html.unescape(url)) if url else ""
    return full[:1000] if full.startswith("https://") else None


def _minutes(page: str) -> Optional[int]:
    m = re.search(r'"lengthSeconds":"(\d+)"', page)
    seconds = int(m.group(1)) if m else 0
    if not seconds:
        said = _meta(page, "video:duration", "og:video:duration", "music:duration")
        seconds = int(said) if said.isdigit() else 0
    if not seconds and (m := re.search(r'"duration"\s*:\s*"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?"', page)):
        seconds = int(m[1] or 0) * 3600 + int(m[2] or 0) * 60 + int(m[3] or 0)
    return max(1, round(seconds / 60)) if 0 < seconds < 24 * 3600 else None


def describe(url: str) -> dict:
    """{url, title, image, source, kind, minutes}. Some places (Netflix, Instagram) show little to anyone not signed in: then the
    title is empty and the person's own words are used."""
    name, kind = site(url)
    out = {"url": url, "title": "", "image": None, "source": name, "kind": kind, "minutes": None}
    got = None
    if name == "YouTube":
        got = fetch(f"https://www.youtube.com/oembed?format=json&url={quote(url, safe='')}", 50_000)
        try:
            data = json.loads(got[2]) if got else {}
            out.update(title=_clean(data.get("title")), image=_picture(str(data.get("thumbnail_url") or ""), url))
        except (ValueError, AttributeError):
            pass
    page_got = fetch(url, 1_500_000 if name == "YouTube" else MAX_PAGE)
    if page_got and "html" in page_got[1].lower():
        final, _type, body = page_got
        page = body.decode("utf-8", "ignore")
        if name != "YouTube" and site(final)[0] != name:           # a short link: say where it really goes
            out["source"], out["kind"] = site(final)
            out["url"] = tidy(final)
        title = _meta(page, "og:title", "twitter:title") or (re.search(r"<title[^>]*>([^<]{1,400})", page, re.I) or [None, ""])[1]
        title = _clean(title)
        generic = re.fullmatch(rf"(?i)(?:{re.escape(out['source'])}|login.*|log in.*|sign in.*|just a moment.*|access denied.*|attention required.*|robot check|youtube|- youtube|.{{0,3}})", title)
        out["title"] = out["title"] or ("" if generic else re.sub(rf"\s*[|\-–—•]\s*{re.escape(out['source'])}\s*$", "", title, flags=re.I))
        out["image"] = out["image"] or _picture(_meta(page, "og:image", "twitter:image"), final)
        out["minutes"] = _minutes(page)
    return out


# ---------------------------------------------------------------- saving

_LEAD = re.compile(r"^\W*(?:(?:please|pls|hey|ok|so|and)\s+)*(?:(?:save|add|keep|watch|read|see|check(?: out)?|try|listen(?: to)?|buy|remember|look at)\s+)?"
                   r"(?:(?:this|that|the|it|a|link|video|reel|movie|film|show|article|podcast|song|post|out|later|for later|to (?:my )?(?:list|watch ?list))\b\s*)*[:\-–,]*\s*", re.I)
_WHY_KIND = [("watch", r"\bwatch|\bmovie|\bfilm|\bseries|\bepisode"), ("listen", r"\blisten|\bpodcast|\bsong|\balbum"), ("buy", r"\bbuy|\border\b|\bgift\b"),
             ("visit", r"\bvisit|\bgo (?:here|to)|\brestaurant|\bcafe|\bhotel"), ("read", r"\bread\b|\barticle|\bblog")]
_NOT_A_LINK_NOTE = 220          # with more words than this around it, it is a note that happens to hold a link


def is_link_message(text: str) -> bool:
    url = find(text)
    return bool(url) and len(URL.sub("", text).strip()) <= _NOT_A_LINK_NOTE and len(URL.findall(text)) == 1 and not re.search(
        r"\?\s*$", URL.sub("", text)) and not re.search(r"\n.*\n.*\n", URL.sub("", text).strip())


def _when(words: str) -> Optional[str]:
    m = re.search(r"\b(today|tonight|tomorrow|this weekend|(?:on |this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b", words, re.I)
    if not m:
        return (date_utils.calendar_dates(words) or [None])[0]
    said = re.sub(r"^on ", "", m.group(1).lower())
    return date_utils.to_valid_date(date_utils.resolve_relative_phrase({"tonight": "today", "this weekend": "saturday"}.get(said, said)))


def _why(words: str) -> str:
    """What the person added: "watch this, Rohan said it's great" -> "Rohan said it's great"."""
    rest = _LEAD.sub("", " ".join(words.split()), count=1).strip(" -–:,.")
    rest = re.sub(r"\b(?:on |by )?(?:today|tonight|tomorrow|this weekend)\b", "", rest, flags=re.I).strip(" -–:,.") if len(rest.split()) <= 3 else rest
    return rest[:1].upper() + rest[1:200] if len(rest) > 2 else ""


def _who(user_id: str, words: str) -> Optional[dict]:
    """The one saved person the words name: who suggested it."""
    if not words or not db.people_supported():
        return None
    named = people.named_in_question(words, db.get_people(user_id))
    return named[0] if len(named) == 1 else None


def save(user_id: str, text: str, space_id: Optional[int] = None, title: str = "") -> Optional[dict]:
    """{"task", "list", "known"} - the item it became. `title`: what the phone's share sheet called it."""
    url = find(text)
    if not url:
        return None
    url = tidy(url)
    for t in db.get_all_tasks_with_context(user_id, "open"):
        if (t.get("link") or {}).get("url") == url:
            return {"task": t, "list": (t.get("item_list") or {}).get("name"), "known": True}
    words = " ".join(URL.sub(" ", text).split())
    page = describe(url)
    why = _why(words)
    shared = _clean(title) if title and not URL.search(title) else ""
    kind = next((k for k, p in _WHY_KIND if re.search(p, words, re.I)), page["kind"])
    # Android puts the page's own title in the text: that is a title, not a reason.
    # So is a word or two next to a page that shows us nothing ("<netflix link> Dark").
    if why and (why.lower() == (page["title"] or shared).lower() or (not page["title"] and not shared and not re.search(r"\b(?:said|says|told|suggested|recommended|sent|from|for|because)\b", why, re.I))):
        page["title"], why = page["title"] or why, ""
    name = page["title"] or shared or (f"{page['source']} link" if page["source"] else "Link")
    who = _who(user_id, words)
    lists = db.get_lists(user_id)
    lst = db.find_list(user_id, KINDS[kind], space_id, lists=lists)
    if not lst and space_id is None:            # said nowhere in particular: the one list of that name, wherever it lives
        lst = next((x for x in lists if text_utils.list_key(x["name"]) == text_utils.list_key(KINDS[kind])), None)
    if not lst:
        lst = db.create_list(user_id, KINDS[kind], {"watch": "🎬", "read": "📰", "listen": "🎧", "buy": "🛍️", "visit": "📍"}[kind], initiative_id=space_id)
    link = {"url": page["url"], "title": page["title"], "image": page["image"], "source": page["source"], "kind": kind, "minutes": page["minutes"],
            "by": who["name"] if who else None}
    task_id = db.create_task(user_id, None, name[:200], due_date=_when(words), list_id=lst["id"], detail=why or None, link=link,
                             initiative_id=lst.get("initiative_id") or space_id)
    if who:
        db.link_tasks(user_id, who["id"], [task_id])
    import search_index

    search_index.enqueue(user_id, "task", [task_id])
    return {"task": {**db.get_task(user_id, task_id), "link": link}, "list": lst["name"], "known": False}


def add_why(user_id: str, task: dict, words: str) -> dict:
    """ "Rohan said watch this", said after sharing: kept as the reason, and Rohan as who suggested it."""
    who = _who(user_id, words)
    link = {**(task.get("link") or {}), **({"by": who["name"]} if who else {})}
    db.update_task_fields(user_id, task["id"], detail=" ".join(words.split())[:300] or None, link=link)
    if who:
        db.link_tasks(user_id, who["id"], [task["id"]])
    import search_index

    search_index.enqueue(user_id, "task", [task["id"]])
    return db.get_task(user_id, task["id"])


def card(task: dict, list_name: Optional[str]) -> dict:
    link = task.get("link") or {}
    return {"task_id": task["id"], "title": task["description"], "list": list_name, "why": task.get("detail"),
            **{k: link.get(k) for k in ("url", "image", "source", "minutes", "by", "kind", "tags")}}


def saved_reply(done: dict) -> dict:
    lst = f"**{done['list']}**" if done["list"] else "your links"
    return {"answer": f"Already on {lst}." if done["known"] else f"Saved to {lst}.", "link": card(done["task"], done["list"])}


# ---------------------------------------------------------------- a link that comes with a to-do

OPEN = "open"                   # the kind of a link that is only what a to-do needs ("fill the form"), not something saved to watch or read
_LONGEST = 2000
_AT = r"(?:\b(?:at|on|here|via|using|with|from|link|url|this link|the link|link is|here is the link|link here)\b\s*[:\-–,]*\s*)*"
_LIFT = re.compile(rf"[\s:,\-–]*[(<\[]?\s*{_AT}[(<\[]?({URL.pattern})\s*[)>\]]?", re.I)
_DO = re.compile(r"^\W*(?:(?:please|pls|hey|ok|so|and|also|i|we|need to|needs? to|have to|has to|must|should|want to|got to|gotta|to)\s+)*"
                 r"(?:fill|submit|pay|register|sign|apply|renew|complete|finish|send|share|reply|respond|review|upload|update|join|attend|cancel|schedule|email|mail|"
                 r"download|install|file|verify|confirm|recharge|prepare|claim|enrol+|book (?:a|an|the|my|our|tickets?|flights?|cabs?|slots?|appointments?)|return|track|fix|check in)\b", re.I)
_BY_WHEN = re.compile(r"\b(?:by|before|till|deadline|due)\b[\s:]*(?:is\s+|on\s+)?(?:today|tonight|tomorrow|eod|end of|next|this|\d|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)", re.I)
_TASK_WORD = re.compile(r"\b(?:remind me|to-?do|task)\b", re.I)


def is_todo(text: str) -> bool:
    """ "Fill this form by Friday <link>" is something to do, not something to read later."""
    words = " ".join(URL.sub(" ", text).split())
    if any(re.search(p, words, re.I) for _k, p in _WHY_KIND):
        return False
    return bool(_DO.search(words) or _BY_WHEN.search(words) or _TASK_WORD.search(words))


def for_item(url: Optional[str], in_list: bool = False) -> Optional[dict]:
    """What is kept of a link that came with an item. The page is not opened, and the address stays exactly as it was given: a form's may
    hold a code it needs."""
    url = find(url or "")
    if not url or len(url) > _LONGEST or not urlsplit(url).hostname:
        return None
    name, kind = site(url)
    return {"url": url, "title": "", "image": None, "source": name, "kind": kind if in_list else OPEN, "minutes": None, "by": None}


def lift(words: str, detail: Optional[str] = None) -> tuple:
    """(words, detail, address or None): the first link taken out of what was typed, so the to-do reads as words and the link is a button.
    frontend/src/lib/taskLink.ts does the same."""
    out = [words or "", detail or ""]
    for i, text in enumerate(out):
        url = find(text)
        if not url or len(url) > _LONGEST:
            continue
        m = _LIFT.search(text)
        after = m.group(1)[len(m.group(1).rstrip(").,;!?]}")):].strip(")]}")
        rest = (text[:m.start()] + after + " " + text[m.end():]) if text[:m.start()].strip() else text[m.end():]
        out[i] = re.sub(r"\s+", " ", rest).strip(" -–:,;")
        if not out[0]:
            out[0] = f"Open {site(url)[0]}"
        return out[0], out[1] or None, url
    return out[0], detail, None


def attach(text: str, groups: list) -> None:
    """The links in a message, each given to the to-do it was written with: the only one there is, or the one that shares most words with the
    sentence the link is in. The AI leaves addresses out of a to-do; nothing is guessed when no to-do fits."""
    items = [i for g in groups for i in g.get("follow_ups") or [] if isinstance(i, dict) and i.get("description")]
    said = " ".join(f"{i['description']} {i.get('detail') or ''}" for i in items)
    words = lambda s: {w for w in re.findall(r"\w{3,}", URL.sub(" ", s).lower())}                 # noqa: E731
    parts = re.split(r"\n+|(?<=[.!?])\s+", text or "")
    for n, part in enumerate(parts):
        url = find(part)
        free = [i for i in items if not i.get("link_url") and not find(f"{i['description']} {i.get('detail') or ''}")]
        if not url or url in said or not free:
            continue
        near = words(part) or words(parts[n - 1] if n else "")             # a link alone on its line belongs to the line above
        best = max(free, key=lambda i: len(near & words(i["description"])))
        if near & words(best["description"]) or (len(items) == 1 and len(URL.findall(text)) == 1):
            best["link_url"] = url


# ---------------------------------------------------------------- what to watch

_SUGGEST = re.compile(r"\b(?:what|anything|something|kya)\b.*\b(?:watch|read|listen|dekhu|dekhun|dekhna)\b", re.I)


def suggest(user_id: str, question: str) -> Optional[dict]:
    """ "I have 20 minutes, what should I watch?" - from what was saved, shortest wait first. None when it isn't that question."""
    if not _SUGGEST.search(question) or not db.links_supported():
        return None
    m = re.search(r"\b(\d{1,3}|an?|half an)\s*(minutes?|mins?|hours?|hrs?)\b", question, re.I)
    if not m and not re.search(r"\bwhat (?:should|can|do|to)\b.*\b(?:i )?(?:watch|read|listen)", question, re.I):
        return None
    room = None
    if m:
        n = 30 if m[1].lower() == "half an" else int(m[1]) if m[1].isdigit() else 1
        room = n * 60 if m[2].lower().startswith("h") and m[1].lower() != "half an" else n
    kind = "read" if re.search(r"\bread\b", question, re.I) else "listen" if re.search(r"\blisten", question, re.I) else "watch"
    rows = [t for t in db.get_all_tasks_with_context(user_id, "open") if (t.get("link") or {}).get("kind") == kind]
    if not rows:
        return None                 # nothing saved with a link: a list or a note may still answer
    fits = [t for t in rows if room is None or (t["link"].get("minutes") or 10 ** 6) <= room]
    if not fits:
        unknown = sum(1 for t in rows if not t["link"].get("minutes"))
        return {"answer": f"Nothing saved fits in {room} minutes." + (f" {unknown} {'has' if unknown == 1 else 'have'} no length I know of." if unknown else ""),
                "sources": [], "why": None}
    fits.sort(key=lambda t: (-(t["link"].get("minutes") or 0) if room else 0, t["id"]))
    lines = []
    for t in fits[:5]:
        about = [f"{t['link']['minutes']} min" if t["link"].get("minutes") else "", t["link"].get("source") or "", f"{t['link']['by']} suggested it" if t["link"].get("by") else ""]
        name = re.sub(r"[\[\]]", "", t["description"])
        lines.append(f"- [{name}]({t['link']['url']}) ({', '.join(x for x in about if x)})")
    head = f"These fit in {room} minutes:" if room else "From your list:"
    return {"answer": f"{head}\n" + "\n".join(lines), "why": None,
            "sources": [{"ref": f"task:{t['id']}", "kind": "task", "id": t["id"], "title": t["description"][:60], "date": None,
                         "space_id": t.get("initiative_id"), "in_list": True} for t in fits[:5]]}
