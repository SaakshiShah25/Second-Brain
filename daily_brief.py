"""
daily_brief.py - what is in the daily brief by email (email_reminders.py sends it).

Written by rules, with no AI: what to start with, what is overdue, what is for today, what was marked important, and what is coming. It is
a nudge, not the whole list: a few of each, every one a link to that to-do, and the rest is in the app. What is in a Private space is only
counted. Nothing to say: no brief that day.
"""

import html
from datetime import date, datetime, timedelta
from typing import NamedTuple, Optional

import date_utils
import db
import push_notify
import sharing

SOON_DAYS = 3
MOST = {"Overdue": 4, "Today": 6, "Important": 3, "Coming up": 3}
_NAMES = {"Overdue": "c1", "Today": "c2", "Important": "c3", "Coming up": "c4"}       # for dark mode, below
COLORS = {"Overdue": "#c9302c", "Today": "#c4421a", "Important": "#8f6400", "Coming up": "#1f6fa8"}


class Item(NamedTuple):
    text: str
    when: str
    path: str


class Brief(NamedTuple):
    start: Optional[tuple]      # (section it is from, Item): the one thing to begin with
    sections: list              # [(heading, [Item], how many more)]
    counts: dict                # heading -> how many there are in all
    hidden: int                 # in Private spaces
    others: int                 # open to-dos the brief says nothing about

    @property
    def empty(self) -> bool:
        return not (self.start or self.sections or self.hidden)


def _space(task: dict):
    if "initiative_id" in task:
        return task["initiative_id"]
    return ((task.get("interaction") or {}).get("initiative") or {}).get("id")


def _day(iso) -> str:
    return date.fromisoformat(str(iso)[:10]).strftime("%a %-d %b")


def _time(value) -> str:
    return datetime.strptime(str(value)[:5], "%H:%M").strftime("%-I:%M %p") if value else ""


def _when(heading: str, t: dict, today: str) -> str:
    due = str(t.get("due_date") or "")[:10]
    if heading == "Overdue":
        late = (date.fromisoformat(today) - date.fromisoformat(due)).days
        return "since yesterday" if late == 1 else f"{late} days late"
    if heading == "Today":
        return _time(t.get("due_time") if due == today else t.get("remind_time")) or "today"
    if not due:
        return "no date yet"
    return "tomorrow" if due == (date.fromisoformat(today) + timedelta(days=1)).isoformat() else _day(due)


def collect(user_id: str, today: str) -> Brief:
    closed, until = db.get_private_spaces(user_id), (date.fromisoformat(today) + timedelta(days=SOON_DAYS)).isoformat()
    mine = [(t, f"/today?open={t['id']}") for t in db.get_all_tasks_with_context(user_id, status="open") if not t.get("assignee")]
    mine += [(t, f"/shared/{t['initiative_id']}") for _, given in sharing.given_by_space(user_id) for t in given]      # theirs to do in somebody else's space
    found: dict = {h: [] for h in MOST}
    hidden = others = 0
    for t, path in mine:
        due, listed = str(t.get("due_date") or "")[:10], bool(t.get("list_id"))
        if date_utils.repeat_hours(t.get("repeat")):
            continue                                            # "drink water every 2 hours" is no news
        if due and due < today:
            heading = "Overdue"
        elif due == today or str(t.get("remind_on") or "")[:10] == today:
            heading = "Today"
        elif due and due <= until:
            heading = "Coming up"
        elif t.get("priority") == "high" and not listed:
            heading = "Important"
        else:
            heading = None
        if _space(t) in closed and _space(t):
            hidden += bool(heading)
        elif heading:
            found[heading].append((t, path))
        elif not listed:                                        # a film on a list isn't waiting for anybody
            others += 1
    rank = lambda t: push_notify.PRIORITY_RANK.get(t.get("priority"), 1)                                     # noqa: E731
    clock = lambda t: str(t.get("due_time") or t.get("remind_time") or "99")                                 # noqa: E731
    found["Overdue"].sort(key=lambda x: (rank(x[0]), x[0]["due_date"], x[0]["id"]))
    found["Today"].sort(key=lambda x: (clock(x[0]), rank(x[0]), x[0]["id"]))
    found["Important"].sort(key=lambda x: (x[0].get("due_date") or "9999", x[0]["id"]))
    found["Coming up"].sort(key=lambda x: (x[0]["due_date"], clock(x[0]), x[0]["id"]))
    item = lambda h, x: Item(" ".join(x[0]["description"].split()), _when(h, x[0], today), x[1])              # noqa: E731
    counts, start = {h: len(rows) for h, rows in found.items()}, None
    for heading in ("Today", "Overdue", "Important"):
        if found[heading]:
            first = min(found[heading], key=lambda x: rank(x[0]))        # the first of the highest priority
            found[heading].remove(first)
            start = (heading, item(heading, first))
            break
    sections = [(h, [item(h, x) for x in rows[:MOST[h]]], max(0, len(rows) - MOST[h])) for h, rows in found.items() if rows]
    return Brief(start, sections, counts, hidden, others)


def _things(n: int) -> str:
    return "one thing" if n == 1 else f"{n} things"


def headline(b: Brief) -> str:
    today, late = b.counts["Today"], b.counts["Overdue"]
    if today and late:
        return f"You have {_things(today)} today, and {_things(late)} overdue."
    if today:
        return f"You have {_things(today)} today."
    if late:
        return f"Nothing is due today, so it’s a good day to clear {'the one thing' if late == 1 else f'the {late} things'} overdue."
    if b.counts["Important"]:
        return "Nothing is due today: a good day for something important."
    if b.counts["Coming up"]:
        return "Nothing is due today. This is what is coming."
    return "Something is waiting in a Private space." if b.hidden else "Nothing is due today and nothing is overdue. Enjoy it."


def subject(b: Brief) -> str:
    if b.start:
        heading, first = b.start
        more = b.counts["Today"] + b.counts["Overdue"] - 1 if heading != "Important" else 0
        says = {"Today": "Today", "Overdue": "Still waiting", "Important": "When you have a moment"}[heading]
        return f"{says}: {push_notify._short(first.text)}" + (f" and {more} more" if more > 0 else "")
    if b.sections:
        return f"Coming up: {push_notify._short(b.sections[0][1][0].text)}"
    return "Your day in MyConfía"


def _private(n: int) -> str:
    return f"{_things(n).capitalize()} in a Private space. Open the app to see {'it' if n == 1 else 'them'}, because what is in there isn’t put in an email."


def _rest(n: int) -> str:
    return f"{n} more open {'to-do is' if n == 1 else 'to-dos are'} in the app, for when you have time."


def greeting(name: str, hour: int) -> str:
    return f"Good {'morning' if hour < 12 else 'afternoon' if hour < 17 else 'evening'}{f', {name}' if name else ''}"


WHY = "You switched on the daily brief by email in MyConfía."


def write(b: Brief, name: str, local: datetime, site: str) -> tuple:
    """(subject, plain text, html). `site`: the app's address; without one there are no links."""
    hello, head = greeting(name, local.hour), headline(b)

    def url(path: str) -> str:
        return f"{site}{path}{'&' if '?' in path else '?'}from=email"     # from=email: the page is kept through signing in (RequireAuth.tsx)

    text = [f"{hello}.", head, ""]
    if b.start:
        text += ["START WITH", f"  {b.start[1].text} ({b.start[1].when})", ""]
    for heading, items, more in b.sections:
        text += [heading.upper(), *(f"  - {i.text} ({i.when})" for i in items), *([f"  and {more} more"] if more else []), ""]
    text += [x for x in (_private(b.hidden) if b.hidden else "", _rest(b.others) if b.others else "") if x]
    if site:
        text += ["", f"Open your day: {url('/my-today')}"]
    text += ["", WHY + (f" Change the time or switch it off: {url('/settings/notifications')}" if site else " Switch it off in Settings, under Notifications.")]
    return subject(b), "\n".join(text), _page(b, hello, head, local, site, url)


# ---------------------------------------------------------------- the page: tables and inline styles, because that is what mail programs read

_FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;"
# Dark mode for the mail programs that have it (Apple Mail, Outlook apps); the others turn the colours over by themselves.
_DARK = ("<style>@media (prefers-color-scheme:dark){.bg{background:#111113!important}.card{background:#1c1c1f!important;border-color:#2e2e33!important}"
         ".ink{color:#f4f4f5!important}.soft{color:#a9a9b2!important}.first{background:#33231d!important}.line{border-color:#2e2e33!important}"
         ".c1{color:#ef8a8a!important;border-color:#ef8a8a!important}.c2{color:#ff9166!important;border-color:#ff9166!important}"
         ".c3{color:#e0b765!important;border-color:#e0b765!important}.c4{color:#8fbfe0!important;border-color:#8fbfe0!important}}</style>")


def _link(text: str, href: str, style: str, cls: str = "ink") -> str:
    return f'<a class="{cls}" href="{html.escape(href)}" style="{style}text-decoration:none;">{html.escape(text)}</a>' if href else f'<span class="{cls}" style="{style}">{html.escape(text)}</span>'


def _line(i: Item, heading: str, href: str) -> str:
    color, name = COLORS[heading], _NAMES[heading]
    return (f'<tr><td class="line" style="padding:11px 0;border-top:1px solid #ececef;width:26px;vertical-align:top;"><div class="{name}" style="width:14px;height:14px;margin-top:2px;border:2px solid {color};border-radius:50%;font-size:0;">&nbsp;</div></td>'
            f'<td class="line" style="padding:11px 8px 11px 0;border-top:1px solid #ececef;vertical-align:top;">{_link(i.text, href, "color:#1b1b1f;font-size:16px;line-height:1.4;")}</td>'
            f'<td class="line" align="right" style="padding:13px 0 11px;border-top:1px solid #ececef;vertical-align:top;white-space:nowrap;color:#77777f;font-size:13px;"><span class="soft">{html.escape(i.when)}</span></td></tr>')


def _page(b: Brief, hello: str, head: str, local: datetime, site: str, url) -> str:
    to = lambda path: url(path) if site else ""                                                              # noqa: E731
    out = [f'<p class="soft" style="margin:0;color:#77777f;font-size:14px;">{local.strftime("%A, %-d %B")}</p>'
           f'<h1 class="ink" style="margin:4px 0 6px;color:#1b1b1f;font-size:25px;line-height:1.25;font-weight:700;">{html.escape(hello)}</h1>'
           f'<p class="ink" style="margin:0;color:#1b1b1f;font-size:16px;line-height:1.5;">{html.escape(head)}</p>']
    if b.start:
        heading, first = b.start
        out.append(f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;"><tr><td class="first" style="background:#fdefe9;border-radius:14px;padding:16px 18px;">'
                   f'<p class="c2" style="margin:0 0 4px;color:{COLORS["Today"]};font-size:13px;font-weight:600;">Start with</p>{_link(first.text, to(first.path), "color:#1b1b1f;font-size:19px;line-height:1.35;font-weight:600;")}'
                   f'<p class="{_NAMES[heading]}" style="margin:5px 0 0;color:{COLORS[heading]};font-size:14px;">{html.escape(first.when[0].upper() + first.when[1:])}</p></td></tr></table>')
    if site:
        out.append(f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:16px;"><tr><td style="background:{COLORS["Today"]};border-radius:999px;"><a href="{html.escape(url("/my-today"))}" '
                   'style="display:inline-block;padding:13px 26px;color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;">Open my day</a></td></tr></table>')
    for heading, items, more in b.sections:
        rows = "".join(_line(i, heading, to(i.path)) for i in items)
        if more:
            rows += f'<tr><td class="line" style="border-top:1px solid #ececef;"></td><td class="line" colspan="2" style="padding:11px 0;border-top:1px solid #ececef;">{_link(f"and {more} more", to("/today"), f"color:{COLORS[heading]};font-size:14px;font-weight:600;", _NAMES[heading])}</td></tr>'
        out.append(f'<h2 class="{_NAMES[heading]}" style="margin:28px 0 6px;color:{COLORS[heading]};font-size:15px;font-weight:700;">{heading}</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0">{rows}</table>')
    for n, words in ((b.hidden, _private), (b.others, _rest)):
        if n:
            out.append(f'<p class="soft" style="margin:22px 0 0;color:#77777f;font-size:14px;line-height:1.5;">{html.escape(words(n))}</p>')
    off = f' <a class="soft" href="{html.escape(url("/settings/notifications"))}" style="color:#77777f;">Change the time or switch it off</a>' if site else " Switch it off in Settings, under Notifications."
    logo = f'<img src="{html.escape(site)}/icons/icon-192.png" width="28" height="28" alt="" style="vertical-align:middle;border:0;border-radius:7px;margin-right:9px;">' if site else ""
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">'
            f'{_DARK}</head><body class="bg" style="margin:0;padding:0;background:#f4f4f6;">'
            f'<div style="display:none;max-height:0;overflow:hidden;">{html.escape(head)}</div>'                                # the line a mailbox shows after the subject
            f'<table class="bg" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f6;{_FONT}"><tr><td align="center" style="padding:24px 12px;">'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;text-align:left;"><tr><td class="ink" style="padding:0 6px 14px;color:#1b1b1f;font-size:17px;font-weight:700;">{logo}<span style="vertical-align:middle;">MyConfía</span></td></tr>'
            f'<tr><td class="card" style="background:#ffffff;border:1px solid #e6e6ea;border-radius:20px;padding:26px 24px 28px;">{"".join(out)}</td></tr>'
            f'<tr><td class="soft" style="padding:16px 6px;color:#77777f;font-size:12px;line-height:1.5;">{html.escape(WHY)}{off}</td></tr></table></td></tr></table></body></html>')
