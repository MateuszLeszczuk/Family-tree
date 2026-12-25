"""Statystyki, kalendarz rocznic i wykrywanie duplikatów."""
import calendar
import unicodedata


def full_name(p):
    return " ".join(s for s in (p.get("given"), p.get("married") or p.get("surname")) if s) or "Nieznana osoba"


def _span(start, end):
    """Pełne lata między datami {year, month, day}; miesiąc i dzień, gdy znane po obu stronach."""
    years = end["year"] - start["year"]
    if start["month"] and end["month"]:
        before = (end["month"], end["day"] or 0) < (start["month"], start["day"] or 0)
        if start["day"] and end["day"] or start["month"] != end["month"]:
            years -= 1 if before else 0
    return years


def _date(rec, prefix=""):
    return {k: rec.get(f"{prefix}{k}") for k in ("year", "month", "day")}


def age(person):
    if not person.get("birth_year") or not person.get("death_year"):
        return None
    return _span(_date(person, "birth_"), _date(person, "death_"))


def statistics(people, marriages):
    aged = [(p, age(p)) for p in people.values()]
    aged = [(p, a) for p, a in aged if a is not None and a >= 0]

    def average(sex):
        ages = [a for p, a in aged if p.get("sex") == sex]
        return {"value": round(sum(ages) / len(ages), 1) if ages else None, "count": len(ages)}

    oldest = sorted(aged, key=lambda x: -x[1])[:10]
    unions = []
    for m in marriages:
        a, b = people.get(m["a_id"]), people.get(m["b_id"])
        if not a or not b or not m.get("year") or not a.get("death_year") or not b.get("death_year"):
            continue
        first = min((_date(a, "death_"), _date(b, "death_")),
                    key=lambda d: (d["year"], d["month"] or 13, d["day"] or 32))
        length = _span(_date(m), first)
        if length >= 0:
            unions.append({
                "a_id": a["id"], "b_id": b["id"],
                "a_name": full_name(a), "b_name": full_name(b),
                "years": length, "from": m["year"], "to": first["year"],
            })
    unions.sort(key=lambda u: -u["years"])
    return {
        "women": average("F"), "men": average("M"),
        "oldest": [{"id": p["id"], "name": full_name(p), "age": a,
                    "birth_year": p["birth_year"], "death_year": p["death_year"]}
                   for p, a in oldest],
        "aged_count": len(aged),
        "marriages": unions[:10],
        "marriages_count": len(unions),
    }


def calendar_month(people, marriages, year, month):
    events = []
    skipped = 0
    last_day = calendar.monthrange(year, month)[1]

    def add(day, event_month, start_year, kind, text, ids):
        if event_month != month:
            return
        number = year - start_year if start_year else None
        if number is not None and number < 0:
            return
        events.append({"day": min(day, last_day), "kind": kind, "number": number,
                       "text": text(number), "ids": ids})

    for p in people.values():
        name = full_name(p)
        for prefix, kind, word in (("birth", "birth", "urodzin"), ("death", "death", "śmierci")):
            d, m, y = p.get(f"{prefix}_day"), p.get(f"{prefix}_month"), p.get(f"{prefix}_year")
            if not y and not d and not m:
                continue
            if not d or not m:
                skipped += 1
                continue
            add(d, m, y, kind, lambda n, w=word, nm=name: f"{n}. rocznica {w}: {nm}" if n else f"rocznica {w}: {nm}", [p["id"]])
    for m in marriages:
        a, b = people.get(m["a_id"]), people.get(m["b_id"])
        if not a or not b or not (m.get("year") or m.get("day") or m.get("month")):
            continue
        if not m.get("day") or not m.get("month"):
            skipped += 1
            continue
        names = f"{full_name(a)} i {full_name(b)}"
        add(m["day"], m["month"], m.get("year"), "marriage",
            lambda n, nm=names: f"{n}. rocznica ślubu: {nm}" if n else f"rocznica ślubu: {nm}",
            [a["id"], b["id"]])
    events.sort(key=lambda e: (e["day"], e["kind"]))
    return {"year": year, "month": month, "events": events, "skipped": skipped}


def _norm(text):
    text = (text or "").replace("ł", "l").replace("Ł", "L")
    text = unicodedata.normalize("NFKD", text)
    return "".join(c for c in text if not unicodedata.combining(c)).lower().strip()


def identity(p):
    surnames = {_norm(p.get(k)) for k in ("surname", "maiden", "married")} - {""}
    return _norm(p.get("given")), surnames, p.get("birth_year")


def same_person(a, b):
    ga, sa, ya = identity(a)
    gb, sb, yb = identity(b)
    return bool(ga) and ga == gb and bool(ya) and ya == yb and bool(sa & sb)


def duplicate_pairs(people, rejected=()):
    buckets = {}
    for p in people.values():
        given, _, year = identity(p)
        if given and year:
            buckets.setdefault((given, year), []).append(p)
    pairs = []
    for group in buckets.values():
        for i, a in enumerate(group):
            for b in group[i + 1:]:
                key = (min(a["id"], b["id"]), max(a["id"], b["id"]))
                if key not in rejected and same_person(a, b):
                    pairs.append(key)
    return pairs
