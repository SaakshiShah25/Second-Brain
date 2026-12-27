"""
kinship.py - family words, worked out as short paths. No AI, nothing stored.

"Maasi" is mother -> sister, "bhabhi" is brother -> wife, "my mom's sister's daughter" is mother -> sister -> daughter. Each
saved person's `relation` ("Mom's sister", "Mother", "Vikram's wife") is read as a path the same way, so a question finds the
person whichever of the two ways it, or the note, was worded - in English, Hindi or Hinglish. The reverse is worked out
too, never stored: my sister's mother is my mother.

A path is a tuple of steps; a step is (relation, gender): parent, child, sibling or spouse, and "f", "m" or None.
"""

import re
from typing import Optional

M, F = "m", "f"
_P, _C, _S, _W = "parent", "child", "sibling", "spouse"
MOTHER, FATHER = ((_P, F),), ((_P, M),)
SISTER, BROTHER = ((_S, F),), ((_S, M),)
SON, DAUGHTER = ((_C, M),), ((_C, F),)
WIFE, HUSBAND = ((_W, F),), ((_W, M),)

# word -> the paths it can mean
WORDS: dict = {}


def _add(words: str, *paths: tuple) -> None:
    for w in words.split():
        WORDS[w] = paths


_add("mom mum mummy mother maa ma amma mommy aai माँ मां मम्मी अम्मा माता", MOTHER)
_add("dad daddy papa father appa baba pappa पापा पिता पिताजी बाबा", FATHER)
_add("parent parents", ((_P, None),))
_add("sister sis didi behen behan bahen bahan बहन दीदी", SISTER)
_add("brother bro bhai bhaiya भाई भैया", BROTHER)
_add("sibling siblings", ((_S, None),))
_add("wife biwi patni पत्नी बीवी", WIFE)
_add("husband pati पति", HUSBAND)
_add("spouse partner", ((_W, None),))
_add("son beta बेटा", SON)
_add("daughter beti बेटी", DAUGHTER)
_add("child children kid kids", ((_C, None),))
_add("maasi masi mausi मौसी मासी", MOTHER + SISTER)
_add("mausa masa मौसा", MOTHER + SISTER + HUSBAND)
_add("mama मामा", MOTHER + BROTHER, MOTHER)       # an uncle in Hindi, a mother in some English
_add("mamaji", MOTHER + BROTHER)
_add("mami मामी", MOTHER + BROTHER + WIFE)
_add("bua buaji foi बुआ", FATHER + SISTER)
_add("fufa phupha fuva फूफा", FATHER + SISTER + HUSBAND)
_add("chacha kaka tau tauji चाचा काका ताऊ", FATHER + BROTHER)
_add("chachi kaki tai चाची काकी ताई", FATHER + BROTHER + WIFE)
_add("nani नानी", MOTHER + MOTHER)
_add("nana नाना", MOTHER + FATHER)
_add("dadi दादी", FATHER + MOTHER)
_add("dada दादा", FATHER + FATHER)
_add("grandma grandmother granny", ((_P, None),) + MOTHER)
_add("grandpa grandfather", ((_P, None),) + FATHER)
_add("bhabhi भाभी sister-in-law", BROTHER + WIFE)
_add("jiju jija jijaji जीजा जीजू", SISTER + HUSBAND)
_add("brother-in-law", SISTER + HUSBAND, ((_W, None),) + BROTHER)
_add("saas mother-in-law सास", ((_W, None),) + MOTHER)
_add("sasur father-in-law ससुर", ((_W, None),) + FATHER)
_add("sala साला", WIFE + BROTHER)
_add("sali साली", WIFE + SISTER)
_add("devar jeth देवर", HUSBAND + BROTHER)
_add("nanad ननद", HUSBAND + SISTER)
_add("bhanja भांजा", SISTER + SON)
_add("bhanji भांजी", SISTER + DAUGHTER)
_add("bhatija भतीजा", BROTHER + SON)
_add("bhatiji भतीजी", BROTHER + DAUGHTER)
_add("nephew", ((_S, None),) + SON)
_add("niece", ((_S, None),) + DAUGHTER)
_add("grandson pota nati", ((_C, None),) + SON)
_add("granddaughter poti natin", ((_C, None),) + DAUGHTER)
_add("cousin cousins", ((_P, None), (_S, None), (_C, None)))
_add("aunt aunty auntie", ((_P, None),) + SISTER, ((_P, None),) + BROTHER + WIFE)
_add("uncle", ((_P, None),) + BROTHER, ((_P, None),) + SISTER + HUSBAND)
# Words that are also an ordinary form of address: "call Ravi bhai" says nothing about a brother.
_ADDRESS = {"bhai", "bhaiya", "didi", "uncle", "aunty", "aunt", "baba", "beta", "bro", "sis", "ma"}

_LINKS = {"ki", "ka", "ke", "की", "का", "के"}      # "mummy ki behen"


def _tokens(text: str) -> list:
    """[(word, was it followed by 's / ki / of-like link)] in order."""
    text = (text or "").replace("’", "'")
    out = []
    for m in re.finditer(r"[a-zA-Z]+(?:-in-law)?|[\u0900-\u097F]+", text):
        word = m.group(0)
        tail = text[m.end(): m.end() + 2].lower()
        out.append([word, tail == "'s"])
    # "sisters birthday": the apostrophe left out
    joined = []
    for word, linked in out:
        low = word.lower()
        if joined and low in _LINKS:
            joined[-1][1] = True
            continue
        if low == "s" and joined and joined[-1][1]:
            continue
        if low not in WORDS and low.endswith("s") and low[:-1] in WORDS:
            joined.append([word[:-1], True])
        else:
            joined.append([word, linked])
    return joined


def simplify(path: tuple) -> tuple:
    """My sister's mother is my mother; my father's wife is my mother; my son's sister is my daughter."""
    path = list(path)
    changed = True
    while changed:
        changed = False
        for i in range(len(path) - 1):
            (a, _ga), (b, gb) = path[i], path[i + 1]
            short = {(_S, _P): (_P, gb), (_S, _S): (_S, gb), (_P, _W): (_P, gb), (_P, _C): (_S, gb),
                     (_C, _S): (_C, gb), (_W, _C): (_C, gb)}.get((a, b))
            if short:
                path[i:i + 2] = [short]
                changed = True
                break
            if (a, b) == (_C, _P):        # Anya's mother is whoever Anya is the daughter of - or that person's other half
                them = path[i - 1][1] if i else None
                path[i:i + 2] = [] if i and (gb is None or them == gb) else [(_W, gb)]
                changed = True
                break
    return tuple(path)


def same(a: tuple, b: tuple) -> bool:
    return len(a) == len(b) and all(x[0] == y[0] and (x[1] == y[1] or None in (x[1], y[1])) for x, y in zip(a, b))


def _first(name: str) -> str:
    return (name or "").strip().split(" ")[0].lower()


class Family:
    """The user's saved people, seen as a family."""

    def __init__(self, known: list, facts: Optional[list] = None):
        self.known, self.facts = known or [], facts or []
        self.paths: dict = {}       # person id -> [paths from the user]
        for _ in range(3):          # "Anya: Rekha's daughter" needs Rekha to be placed first
            for p in self.known:
                found = [simplify(x) for x in self._read(p.get("relation") or "")]
                for alias in [p["name"], *(p.get("aliases") or [])]:
                    if alias.lower() in WORDS and alias.lower() not in _ADDRESS:   # someone saved simply as "Mom"
                        found += list(WORDS[alias.lower()][:1])
                self.paths[p["id"]] = list(dict.fromkeys(found))

    def _named(self, word: str) -> list:
        low = word.lower()
        return [p for p in self.known if low == p["name"].lower() or low == _first(p["name"])
                or low in {a.lower() for a in p.get("aliases") or []}]

    def _read(self, relation: str) -> list:
        """The paths a relation says. "Mom's sister", "Vikram's wife", "Sister"."""
        chains = self._chains(relation, whole=True)
        return [path for c in chains for path in c["paths"]]

    def _chains(self, text: str, whole: bool = False) -> list:
        """Each family phrase in the text: {"paths", "base" (a person it starts from), "words"}."""
        toks, out, i = _tokens(text), [], 0
        while i < len(toks):
            word, linked = toks[i]
            low = word.lower()
            base, paths, used = None, None, [word]
            if low in WORDS:
                paths = [tuple(p) for p in WORDS[low]]
            elif linked and i + 1 < len(toks) and toks[i + 1][0].lower() in WORDS:
                people = self._named(word)
                if len(people) == 1:
                    base, paths = people[0], [()]
            if paths is None:
                i += 1
                continue
            j = i
            while toks[j][1] and j + 1 < len(toks) and toks[j + 1][0].lower() in WORDS:
                j += 1
                used.append(toks[j][0])
                paths = [a + tuple(b) for a in paths for b in WORDS[toks[j][0].lower()]]
            if base:                                   # "Vikram's wife": Vikram's own place, then on from there
                mine = [p for p in self.paths.get(base["id"], []) if p]
                out.append({"base": base, "steps": paths, "paths": [simplify(a + b) for a in mine for b in paths], "words": used})
            else:
                # an address word standing right after a name ("Ravi bhai") is not a relation
                after_name = i > 0 and toks[i - 1][0][:1].isupper() and not toks[i - 1][1] and toks[i - 1][0].lower() not in WORDS
                if not (after_name and low in _ADDRESS and j == i and not whole):
                    out.append({"base": None, "steps": paths, "paths": [simplify(p) for p in paths], "words": used})
            i = j + 1
        return out

    # ---- asking

    def find(self, question: str) -> list:
        """Who the family words in the question mean: [{"words", "person" or None, "name", "via" (the person whose facts name
        them), "fact"}]. Several when several fit (two uncles)."""
        out = []
        for chain in self._chains(question):
            words = " ".join(chain["words"])
            hits = [p for p in self.known for path in self.paths.get(p["id"], [])
                    if any(same(path, want) for want in chain["paths"])]
            if chain["words"][0].lower() in WORDS and len(chain["words"]) == 1:     # saved under that very word
                hits = [p for p in self.known if chain["words"][0].lower() in {a.lower() for a in [p["name"], *(p.get("aliases") or [])]}] or hits
            hits = list({p["id"]: p for p in hits}.values())
            out += [{"words": words, "person": p, "name": p["name"], "via": None, "fact": None} for p in hits]
            if not hits:
                out += self._through_facts(chain, words)
        seen, unique = set(), []
        for hit in out:
            key = (hit["words"].lower(), hit["name"])
            if key not in seen:
                seen.add(key)
                unique.append(hit)
        return unique

    def _through_facts(self, chain: dict, words: str) -> list:
        """Someone who has no page of their own but is named on a relative's: "His wife is Kavita" on Vikram's."""
        starts = []     # (the relative, the last step)
        if chain["base"]:
            starts = [(chain["base"], s[-1]) for s in chain["steps"] if len(s) == 1]
        for want in chain["paths"]:
            if len(want) >= 2:
                starts += [(p, want[-1]) for p in self.known if any(same(path, want[:-1]) for path in self.paths.get(p["id"], []))]
        out = []
        for person, step in starts:
            for fact in self.facts:
                if fact["person_id"] == person["id"]:
                    name = relative_named(fact, step)
                    if name:
                        out.append({"words": words, "person": None, "name": name, "via": person, "fact": fact})
        return out


_BY_STEP = {step[0]: "|".join(sorted((w for w, paths in WORDS.items() if len(paths) == 1 and paths[0] == step), key=len, reverse=True))
            for step in (MOTHER, FATHER, SISTER, BROTHER, WIFE, HUSBAND, SON, DAUGHTER)}


def relative_named(fact: dict, step: tuple) -> Optional[str]:
    """The name of a person's relative, from a fact about them: its subject ("spouse", "Karan") or its words ("wife is Kavita")."""
    rel, gender = step
    if fact.get("subject") == rel and fact.get("subject_name") and gender is None:
        return fact["subject_name"]
    words = [w for (r, g), w in _BY_STEP.items() if r == rel and gender in (None, g)]
    value = str(fact.get("value") or "")
    if words:
        m = re.search(rf"\b(?i:{'|'.join(words)})(?:'s name)?\s*(?:is|was|named|called|:|,|-)?\s*(?:called |named )?([A-Z][a-z]+(?: [A-Z][a-z]+)?)", value)
        if m:
            return m.group(1)
    if rel == _W:
        m = re.search(r"\b(?:married to|engaged to)\s+([A-Z][a-z]+(?: [A-Z][a-z]+)?)", value)
        if m:
            return m.group(1)
    if fact.get("subject") == rel and fact.get("subject_name"):
        return fact["subject_name"]
    return None
