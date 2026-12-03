"""Deciding whether a student's doubt is one the bank already answers.

Two signals. Word overlap needs nothing but the text: the doubt and each stored
wording are reduced to their content words ("what is HCF" and "explain HCF"
both become {hcf}) and compared with the Dice coefficient. A cosine between
embeddings is used as well when the caller sends one. The numbers in a doubt
must match exactly: "HCF of 12 and 18" is not "HCF of 96 and 404".
"""

from __future__ import annotations

import math
import re

# Words that carry no subject matter in a student's doubt. "how" and "why" are
# kept: "how to find HCF" asks for a method, "what is HCF" for a meaning.
_STOP = frozenset("""
a an the of to in on at for by with and or is are was were be been am do does did
what whats which who whom this that these those it its i me my we you your our
explain explanation define definition meaning means mean tell about please pls plz
can could would should will shall give show teach learn understand know want need
help some any one again simply simple detail details in-depth briefly short
sir maam mam ok okay hi hello thanks thank so just also very really all every each
""".split())

_PHRASES = [
    (re.compile(r"√\s*"), " sqrt "),
    (re.compile(r"\\sqrt"), " sqrt "),
    (re.compile(r"\b(?:square|under)\s+root\b"), " sqrt "),
    (re.compile(r"\broot\s*(?=\d)"), " sqrt "),
    (re.compile(r"\bhighest common factor\b|\bgreatest common divisor\b|\bgcd\b|\bgcf\b"), " hcf "),
    (re.compile(r"\bleast common multiple\b|\blowest common multiple\b"), " lcm "),
    (re.compile(r"\b(?:prove|proof|proving)\b"), " why "),  # "prove X" asks why X holds
    (re.compile(r"\bzeroes\b|\bzeros\b"), " zero "),
    (re.compile(r"\bformulae\b|\bformulas\b"), " formula "),
    (re.compile(r"\beqn\b|\beqns\b"), " equation "),
    (re.compile(r"\bb\s*\^?\s*2\s*-\s*4\s*a\s*c\b"), " discriminant "),
    (re.compile(r"\bco-?ordinates?\b"), " coordinate "),
]
_TOKEN = re.compile(r"[a-z]+|\d+(?:\.\d+)?|[ऀ-ൿ]+")
_NUMBER = re.compile(r"\d+(?:\.\d+)?")


def _stem(w: str) -> str:
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and w.endswith(("ses", "xes", "ches", "shes")):
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def tokens(text: str) -> list[str]:
    """The content words of a doubt, lower-cased and lightly stemmed, in order."""
    s = (text or "").lower().replace("$", " ")
    for rx, rep in _PHRASES:
        s = rx.sub(rep, s)
    s = re.sub(r"\\[a-z]+", " ", s)  # other LaTeX commands
    out = []
    for w in _TOKEN.findall(s):
        if w in _STOP:
            continue
        out.append(w if _NUMBER.fullmatch(w) else _stem(w))
    return out


def numbers(toks: list[str] | set[str]) -> set[str]:
    return {t for t in toks if _NUMBER.fullmatch(t)}


_INTENT = frozenset({"why", "how"})


def text_score(a: list[str] | set[str], b: list[str] | set[str]) -> float:
    """Dice overlap of two token sets, 0 when their numbers differ, lowered when
    one asks why / how and the other does not."""
    sa, sb = set(a), set(b)
    if not sa or not sb or numbers(sa) != numbers(sb):
        return 0.0
    dice = 2 * len(sa & sb) / (len(sa) + len(sb))
    return dice if (sa & _INTENT) == (sb & _INTENT) else dice * 0.8


def best_text_score(query: list[str], texts: list[str]) -> float:
    return max((text_score(query, tokens(t)) for t in texts), default=0.0)


def same_wording(a: str, b: str) -> bool:
    """The same words in the same order, ignoring case, spacing and punctuation:
    the only match served without a second look (see bank.ask)."""
    def norm(s: str) -> str:
        return " ".join(re.findall(r"[a-z0-9ऀ-ൿ]+", (s or "").lower().replace("$", " ")))
    return bool(norm(a)) and norm(a) == norm(b)


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


_ASK_TO_TEACH = re.compile(r"^\s*(?:please\s+)?(?:teach|explain|tell)\s+(?:me\s+)?(?:about\s+)?", re.I)


def lesson_query(text: str) -> list[str]:
    """The words of a "Teach me <topic>" request, for matching a topic title."""
    return tokens(_ASK_TO_TEACH.sub("", text or "").rstrip(" .?!"))


def title_match(query: list[str], title: str) -> float:
    """How well a request names a topic title (title words found in the request)."""
    t = set(tokens(title))
    q = set(query)
    if not t or not q or numbers(q) - numbers(t):
        return 0.0
    return text_score(q, t)
