"""Odczyt plików GEDCOM 5.5 / 5.5.1 (UTF-8, ANSEL, CP1250)."""
import re
import unicodedata

MONTHS = {m: i + 1 for i, m in enumerate(
    "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split())}
LINE = re.compile(r"^\s*(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?: (.*))?$")
ABOUT = {"ABT", "EST", "CAL", "BEF", "AFT", "BET", "FROM", "TO", "INT"}

ANSEL_LETTERS = {
    0xA1: "Ł", 0xA2: "Ø", 0xA3: "Đ", 0xA4: "Þ", 0xA5: "Æ", 0xA6: "Œ",
    0xB1: "ł", 0xB2: "ø", 0xB3: "đ", 0xB4: "þ", 0xB5: "æ", 0xB6: "œ", 0xB8: "ı", 0xCF: "ß",
}
ANSEL_MARKS = {
    0xE1: "̀", 0xE2: "́", 0xE3: "̂", 0xE4: "̃", 0xE5: "̄",
    0xE6: "̆", 0xE7: "̇", 0xE8: "̈", 0xE9: "̌", 0xEA: "̊",
    0xED: "̕", 0xEE: "̋", 0xF0: "̧", 0xF1: "̨", 0xF2: "̣",
}


def _decode_ansel(raw):
    out, marks = [], []
    for byte in raw:
        if byte in ANSEL_MARKS:
            marks.append(ANSEL_MARKS[byte])
            continue
        char = ANSEL_LETTERS.get(byte, chr(byte) if byte < 0x80 else "�")
        out.append(char + "".join(marks))
        marks = []
    return unicodedata.normalize("NFC", "".join(out))


def decode(raw):
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8", "replace")
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return raw.decode("utf-16", "replace")
    head = raw[:4000].upper()
    if re.search(rb"1\s+CHAR\s+ANSEL", head):
        return _decode_ansel(raw)
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("cp1250", "replace")


def _records(text):
    """Rekordy najwyższego poziomu jako drzewa {tag, value, xref, children}."""
    root = {"children": []}
    stack = [(-1, root)]
    for line in text.splitlines():
        match = LINE.match(line.lstrip("﻿"))
        if not match:
            continue
        level, xref, tag, value = int(match[1]), match[2], match[3].upper(), match[4] or ""
        if tag in ("CONC", "CONT") and stack:
            parent = stack[-1][1] if stack[-1][0] < level else next(
                n for lv, n in reversed(stack) if lv < level)
            parent["value"] += ("\n" if tag == "CONT" else "") + value
            continue
        node = {"tag": tag, "value": value, "xref": xref, "children": []}
        while stack[-1][0] >= level:
            stack.pop()
        stack[-1][1]["children"].append(node)
        stack.append((level, node))
    return root["children"]


def _child(node, tag):
    return next((c for c in node["children"] if c["tag"] == tag), None)


def _children(node, tag):
    return [c for c in node["children"] if c["tag"] == tag]


def _value(node, tag):
    child = _child(node, tag)
    return child["value"].strip() if child else ""


def parse_date(text):
    """Pierwsza data z pola GEDCOM: {day, month, year, about}."""
    tokens = text.upper().replace("(", " ").replace(")", " ").split()
    about = any(t in ABOUT for t in tokens)
    day = month = year = None
    for token in tokens:
        if token in ABOUT or token == "AND":
            if year:
                break
            continue
        if token in MONTHS:
            month = MONTHS[token]
        elif re.fullmatch(r"\d{3,4}(/\d+)?", token):
            year = int(token.split("/")[0])
            break
        elif re.fullmatch(r"\d{1,2}", token):
            day = int(token)
    if year is None:
        day = month = None
    return {"day": day, "month": month, "year": year, "about": 1 if about else 0}


def _event(node, tag, prefix, person):
    event = _child(node, tag)
    if event is None:
        return
    date = parse_date(_value(event, "DATE"))
    for key, value in date.items():
        person[f"{prefix}_{key}"] = value
    person[f"{prefix}_place"] = _value(event, "PLAC")


def _note(node, notes):
    parts = []
    for n in _children(node, "NOTE"):
        value = n["value"].strip()
        parts.append(notes.get(value, value) if value.startswith("@") else value)
    return "\n".join(p for p in parts if p)


def _name(node, person):
    name = _child(node, "NAME")
    if not name:
        return
    match = re.match(r"^(.*?)/(.*?)/(.*)$", name["value"])
    given = (match[1] + " " + match[3]).strip() if match else name["value"].strip()
    surname = match[2].strip() if match else ""
    given = _value(name, "GIVN") or given
    surname = _value(name, "SURN") or surname
    married = _value(name, "_MARNM") or _value(node, "_MARNM")
    both = re.match(r"^(.+?)\s*\((.+)\)$", surname)
    if both:
        married, surname = both[1].strip(), both[2].strip()
    person["given"] = " ".join(given.split())
    person["surname"] = surname
    person["married"] = married


def parse(raw):
    records = _records(decode(raw))
    notes = {r["xref"]: r["value"] for r in records if r["tag"] == "NOTE" and r["xref"]}
    people, families = {}, []
    for rec in records:
        if rec["tag"] == "INDI" and rec["xref"]:
            person = {"given": "", "surname": "", "maiden": "", "married": "",
                      "sex": _value(rec, "SEX").upper()[:1]}
            if person["sex"] not in ("M", "F"):
                person["sex"] = ""
            _name(rec, person)
            if person["sex"] == "F":
                person["maiden"] = person["surname"]
            _event(rec, "BIRT", "birth", person)
            _event(rec, "DEAT", "death", person)
            _event(rec, "BURI", "burial", person)
            person["notes"] = _note(rec, notes)
            people[rec["xref"]] = person
        elif rec["tag"] == "FAM":
            marr = _child(rec, "MARR")
            date = parse_date(_value(marr, "DATE")) if marr else {}
            families.append({
                "husband": _value(rec, "HUSB"), "wife": _value(rec, "WIFE"),
                "children": [c["value"].strip() for c in _children(rec, "CHIL")],
                "date": date, "place": _value(marr, "PLAC") if marr else "",
            })
    if not people:
        raise ValueError("W pliku nie ma żadnych osób.")
    return people, families
