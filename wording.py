"""
wording.py - the same thing said another way: Hindi script, Hinglish, other words for it, and typing slips. No AI.

Search by words (search_index._bm25) and the no-AI answers (quick_answers.py) both read text through here, so "wfi pasword",
"geyser theek karne ke kitne paise" and "वाईफाई पासवर्ड" find the notes that say wifi password, geyser and rupees.
"""

import re
import unicodedata

# Each line is one meaning; the first word stands for the group.
_GROUPS = """
cost price rate paise paisa rupees rupee rs amount kharcha charge kitna kitne fee quote quoted कीमत पैसे रुपये खर्च
buy kharidna khareedna purchase bought
birthday bday janamdin janmdin जन्मदिन
wedding shaadi shadi marriage married shaadhi शादी
doctor daktar physician डॉक्टर
dentist dental tooth teeth daant दांत
medicine tablet pill goli dawai dava supplement दवा दवाई गोली
password passcode पासवर्ड
wifi wi-fi internet वाईफाई वाइफाइ वाईफ़ाई
car gaadi gadi gari vehicle गाड़ी कार
insurance bima beema policy बीमा
end ends expire expires expiry expired khatm valid खत्म ख़त्म समाप्त
leave chutti chhutti holiday छुट्टी
salary tankhwah pagaar तनख्वाह वेतन
supplier vendor vendors
slow late delay delayed
home house ghar घर
school vidyalaya स्कूल
exercise exercises workout kasrat
knee ghutna ghutne घुटना घुटने
repair repaired theek fix fixed marammat ठीक
stay stays staying rukna rukenge ruk hotel ठहरना रुकना
eat food khana खाना
movie movies film films picture फिल्म
book books kitaab kitab किताब
grocery groceries kirana ration sabzi
blood khoon खून
report test रिपोर्ट
pain dard दर्द
maid didi bai
work kaam office काम
meeting milna met meet mila mulaqat मीटिंग
trip travel safar yatra tour यात्रा
passport पासपोर्ट
bank बैंक
rent kiraya किराया
milk doodh दूध
"""
CANONICAL = {w: line.split()[0] for line in _GROUPS.strip().splitlines() for w in line.split()}

# Words that carry no meaning of their own in a question.
SMALL = set("""
a an the is are was were be do does did have has had i me my mine we our you your of in on at to for from and or with it its
that this what whats when whens where wheres who whos whose which how tell please can could show give know remember now
currently these days living all any there exactly s name names called
hai h hain tha thi the ka ki ke ko se mein me mera meri mere kya kab kahan kaha kaun kaunsa kaunsi batao bata kitne aur
है हैं का की के को में मेरा मेरी मेरे क्या कब कहाँ कहां कौन बताओ नाम
""".split())

_VOWELS = {"अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ऋ": "ri"}
_SIGNS = {"ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ृ": "ri", "ं": "n", "ँ": "n", "ः": ""}
_LETTERS = dict(zip("कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह",
                    "k kh g gh n ch chh j jh n t th d dh n t th d dh n p f b bh m y r l v sh sh s h".split()))


def latin(word: str) -> str:
    """A Hindi word in Latin letters, near enough to compare names: रोहन -> rohan, प्रिया -> priya."""
    word = unicodedata.normalize("NFC", word).replace("़", "")
    out = []
    for i, ch in enumerate(word):
        if ch in _LETTERS:
            out.append(_LETTERS[ch])
            nxt = word[i + 1] if i + 1 < len(word) else ""
            if nxt and nxt not in _SIGNS and nxt != "्":
                out.append("a")          # the unwritten vowel, except at the end of the word
        else:
            out.append(_VOWELS.get(ch, _SIGNS.get(ch, "" if ch == "्" else ch)))
    return "".join(out)


def words(text: str) -> list:
    """The words of a text, lower case, plural s dropped, Hindi script also in Latin letters."""
    out = []
    for raw in re.findall(r"[a-z0-9]+|[\u0900-\u097F]+", unicodedata.normalize("NFC", (text or "").lower().replace("wi-fi", "wifi"))):
        if raw[0] >= "\u0900":
            out.append(CANONICAL.get(raw) or latin(raw))
        elif len(raw) > 1:
            out.append(raw[:-1] if len(raw) > 4 and raw.endswith("s") and not raw.endswith("ss") else raw)
    return out


def canonical(word: str) -> str:
    return CANONICAL.get(word) or CANONICAL.get(word + "s") or word


def stem(word: str) -> str:
    """The word without its ending: coming / come, planned / planning / plan. Only for comparing."""
    for end in ("ing", "ed", "e"):
        if word.endswith(end) and len(word) - len(end) >= 3:
            word = word[:-len(end)]
            return word[:-1] if len(word) > 3 and word[-1] == word[-2] else word
    return word


def slip(a: str, b: str, most: int = 1) -> bool:
    """`a` is `b` with up to `most` letters added, dropped, changed or swapped with the next."""
    if a == b:
        return True
    if abs(len(a) - len(b)) > most:
        return False
    before, row = None, list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        new = [i]
        for j, cb in enumerate(b, 1):
            best = min(row[j] + 1, new[j - 1] + 1, row[j - 1] + (ca != cb))
            if before and i > 1 and j > 1 and ca == b[j - 2] and a[i - 2] == cb:
                best = min(best, before[j - 2] + 1)
            new.append(best)
        before, row = row, new
        if min(row) > most:
            return False
    return row[-1] <= most


def closest(word: str, vocabulary) -> list:
    """Words of the vocabulary that `word` was probably meant to be. Short words must start with the same letter."""
    if len(word) < 3 or word.isdigit():
        return []
    most = 2 if len(word) >= 7 else 1
    return [v for v in vocabulary if len(v) >= 4 and v[0] == word[0] and slip(word, v, most)]
