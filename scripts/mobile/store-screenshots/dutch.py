"""The demo data's words in Dutch (`nl.json`): English on the left, Dutch on the right.

A text is translated whole, wherever it stands. The names of people,
companies and files that stay the same are in `nl.json` too, as themselves,
so `server.py --check` can say which text was forgotten.
"""
import json
import re
from pathlib import Path

WORDS = json.loads((Path(__file__).with_name("nl.json")).read_text())
# Ids, codes, dates, amounts, addresses and links need no translation.
PLAIN = re.compile(r"[a-z0-9_:#.@/+-]*|[a-z]+[A-Z][A-Za-z]*|[A-Z_]+|#[0-9A-F]{6}|[\d\W]*|https?://\S+|\S+@\S+|\d{4}-\d\d-\d\dT\S+|[A-Z]{2,3}-?\d+|NL\d\d .*|Q\d \d{4}|\d{4} [A-Z]{2}|<.*@.*>")
# What a program reads, not a person.
CODES = {"timezone", "locale", "icon", "mimeType", "contentType", "vatNumber", "defaultLocale", "color", "language", "preferredLanguage"}


def dutch(value):
    if isinstance(value, dict):
        return {key: item if key in CODES else dutch(item) for key, item in value.items()}
    if isinstance(value, list):
        return [dutch(item) for item in value]
    return translate(value) if isinstance(value, str) else value


def translate(text):
    if text in WORDS:
        return WORDS[text]
    # An email's first line, cut from its text, and a chat answer's parts.
    if "\u001e" in text:
        return "\u001e".join(visual(part) if part.startswith("visual:") else translate(part) for part in text.split("\u001e"))
    return cut(text) or text


def cut(text):
    """The Dutch for the start of a longer text (an email's first line in a list)."""
    if len(text) < 100:
        return None
    for english, words in WORDS.items():
        if english.replace("\n\n", " ").replace("\n", " ").startswith(text):
            return words.replace("\n\n", " ").replace("\n", " ")[:140]
    return None


def visual(part):
    return "visual:" + json.dumps(dutch(json.loads(part.removeprefix("visual:"))), ensure_ascii=False)


def untranslated(value):
    if isinstance(value, dict):
        return [text for key, item in value.items() if key not in CODES for text in untranslated(item)]
    if isinstance(value, list):
        return [text for item in value for text in untranslated(item)]
    if not isinstance(value, str) or PLAIN.fullmatch(value) or value in WORDS or cut(value):
        return []
    if "\u001e" in value:
        return [text for part in value.split("\u001e")
                for text in untranslated(json.loads(part.removeprefix("visual:")) if part.startswith("visual:") else part)]
    return [value]
