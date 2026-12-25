import io
import json
import re
import shutil
import sqlite3
import tempfile
import uuid
import zipfile
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError

from . import db, gedcom, relations, stats, translate

STATIC = Path(__file__).parent / "static"
ALLOWED_HOSTS = {"localhost", "127.0.0.1", "[::1]", "::1"}
MIME_EXT = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
            "image/tiff": ".tif", "application/pdf": ".pdf"}
RELATION_TYPES = {"father", "mother", "partner", "child", "sibling"}

app = FastAPI(title="Drzewo rodzinne")
db.init()


@app.middleware("http")
async def local_only(request: Request, call_next):
    host = (request.headers.get("host") or "").rsplit(":", 1)[0]
    if host not in ALLOWED_HOSTS:
        return JSONResponse({"detail": "Dostęp tylko lokalny."}, status_code=403)
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD") and origin and urlsplit(origin).hostname not in ("localhost", "127.0.0.1", "::1"):
        return JSONResponse({"detail": "Niedozwolone źródło."}, status_code=403)
    return await call_next(request)


def rows(con, sql, *args):
    return [dict(r) for r in con.execute(sql, args)]


def load(con):
    people = {p["id"]: p for p in rows(con, "SELECT * FROM person")}
    marriages = rows(con, "SELECT * FROM marriage")
    return people, marriages


def root_id(con, people):
    value = db.get_setting(con, "root_id")
    root = int(value) if value else None
    if root not in people:
        root = min(people) if people else None
    return root


def rejected_pairs(con):
    return {(r["a_id"], r["b_id"]) for r in rows(con, "SELECT * FROM not_duplicate")}


def clean_person(data):
    out = {}
    for field in db.PERSON_FIELDS:
        if field not in data:
            continue
        value = data[field]
        if field.endswith(("_day", "_month", "_year")):
            value = int(value) if value not in (None, "") else None
        elif field.endswith("_about"):
            value = 1 if value else 0
        else:
            value = str(value or "").strip()
        out[field] = value
    limits = {"_day": (1, 31), "_month": (1, 12), "_year": (1, 2100)}
    for field, value in out.items():
        for suffix, (low, high) in limits.items():
            if field.endswith(suffix) and value is not None and not low <= value <= high:
                raise HTTPException(422, "Niepoprawna data.")
    if out.get("sex", "") not in ("", "M", "F"):
        raise HTTPException(422, "Niepoprawna płeć.")
    return out


def insert_person(con, data):
    fields = list(data)
    placeholders = ", ".join("?" for _ in fields)
    if not fields:
        return con.execute("INSERT INTO person DEFAULT VALUES").lastrowid
    return con.execute(
        f"INSERT INTO person ({', '.join(fields)}) VALUES ({placeholders})",
        [data[f] for f in fields],
    ).lastrowid


def would_cycle(con, child, parent):
    """Czy `child` jest już przodkiem `parent` (lub tą samą osobą)."""
    seen, stack = set(), [parent]
    while stack:
        pid = stack.pop()
        if pid == child:
            return True
        if pid in seen:
            continue
        seen.add(pid)
        row = con.execute("SELECT father_id, mother_id FROM person WHERE id = ?", (pid,)).fetchone()
        if row:
            stack.extend(x for x in row if x)
    return False


def ensure_marriage(con, a, b):
    if a == b or not a or not b:
        return
    exists = con.execute(
        "SELECT 1 FROM marriage WHERE (a_id=? AND b_id=?) OR (a_id=? AND b_id=?)", (a, b, b, a)
    ).fetchone()
    if not exists:
        con.execute("INSERT INTO marriage (a_id, b_id) VALUES (?, ?)", (a, b))


def set_parent(con, child, column, parent):
    if would_cycle(con, child, parent):
        raise HTTPException(409, "Ta osoba nie może być rodzicem: powstałaby pętla w drzewie.")
    con.execute(f"UPDATE person SET {column} = ? WHERE id = ?", (parent, child))
    row = con.execute("SELECT father_id, mother_id FROM person WHERE id = ?", (child,)).fetchone()
    ensure_marriage(con, row["father_id"], row["mother_id"])


def link(con, kind, of, pid):
    target = con.execute("SELECT * FROM person WHERE id = ?", (of,)).fetchone()
    person = con.execute("SELECT * FROM person WHERE id = ?", (pid,)).fetchone()
    if not target or not person:
        raise HTTPException(404, "Nie ma takiej osoby.")
    if of == pid:
        raise HTTPException(409, "Nie można połączyć osoby z samą sobą.")
    if kind in ("father", "mother"):
        set_parent(con, of, f"{kind}_id", pid)
    elif kind == "partner":
        ensure_marriage(con, of, pid)
    elif kind == "child":
        column = "mother_id" if target["sex"] == "F" else "father_id"
        set_parent(con, pid, column, of)
    elif kind == "sibling":
        parents = {c: target[c] for c in ("father_id", "mother_id") if target[c]}
        if not parents:
            parents["father_id"] = insert_person(con, {"surname": target["surname"], "sex": "M"})
            set_parent(con, of, "father_id", parents["father_id"])
        for column, parent in parents.items():
            set_parent(con, pid, column, parent)
    else:
        raise HTTPException(422, "Nieznany typ powiązania.")


@app.get("/api/tree")
def tree():
    with db.connect() as con:
        people, marriages = load(con)
        root = root_id(con, people)
        pairs = stats.duplicate_pairs(people, rejected_pairs(con))
        computed = relations.compute(
            people, [(m["a_id"], m["b_id"]) for m in marriages], root)
    dup = {}
    for a, b in pairs:
        dup.setdefault(a, []).append(b)
        dup.setdefault(b, []).append(a)
    for pid, person in people.items():
        person.update(computed.get(pid, {}))
        person["duplicates"] = dup.get(pid, [])
        person["age"] = stats.age(person)
    return {"root_id": root, "people": list(people.values()), "marriages": marriages,
            "has_key": db.KEY_PATH.exists()}


@app.post("/api/persons")
def create_person(payload: dict):
    relation = payload.get("relation")
    if relation and relation.get("type") not in RELATION_TYPES:
        raise HTTPException(422, "Nieznany typ powiązania.")
    with db.connect() as con:
        pid = insert_person(con, clean_person(payload))
        if relation:
            link(con, relation["type"], int(relation["of"]), pid)
            if relation["type"] == "child" and relation.get("other_parent"):
                other = int(relation["other_parent"])
                row = con.execute("SELECT sex FROM person WHERE id = ?", (other,)).fetchone()
                link_col = "mother_id" if row and row["sex"] == "F" else "father_id"
                set_parent(con, pid, link_col, other)
        if db.get_setting(con, "root_id") is None:
            db.set_setting(con, "root_id", pid)
    return {"id": pid}


@app.post("/api/link")
def link_existing(payload: dict):
    with db.connect() as con:
        link(con, payload.get("type"), int(payload["of"]), int(payload["person_id"]))
    return {"ok": True}


@app.post("/api/unlink")
def unlink(payload: dict):
    a, b, kind = int(payload["a"]), int(payload["b"]), payload.get("type")
    with db.connect() as con:
        if kind == "parent":
            con.execute("UPDATE person SET father_id = NULL WHERE id = ? AND father_id = ?", (a, b))
            con.execute("UPDATE person SET mother_id = NULL WHERE id = ? AND mother_id = ?", (a, b))
        elif kind == "partner":
            con.execute("DELETE FROM marriage WHERE (a_id=? AND b_id=?) OR (a_id=? AND b_id=?)", (a, b, b, a))
        else:
            raise HTTPException(422, "Nieznany typ powiązania.")
    return {"ok": True}


@app.put("/api/persons/{pid}")
def update_person(pid: int, payload: dict):
    data = clean_person(payload)
    with db.connect() as con:
        if not con.execute("SELECT 1 FROM person WHERE id = ?", (pid,)).fetchone():
            raise HTTPException(404, "Nie ma takiej osoby.")
        if data:
            sets = ", ".join(f"{f} = ?" for f in data)
            con.execute(f"UPDATE person SET {sets} WHERE id = ?", [*data.values(), pid])
    return {"ok": True}


@app.delete("/api/persons/{pid}")
def delete_person(pid: int):
    with db.connect() as con:
        files = rows(con, "SELECT id, stored FROM media WHERE person_id = ?", pid)
        con.execute("DELETE FROM person WHERE id = ?", (pid,))
        if db.get_setting(con, "root_id") == str(pid):
            db.set_setting(con, "root_id", None)
    for media in files:
        remove_files(media)
    return {"ok": True}


@app.post("/api/root")
def set_root(payload: dict):
    with db.connect() as con:
        db.set_setting(con, "root_id", int(payload["id"]))
    return {"ok": True}


@app.put("/api/marriages/{mid}")
def update_marriage(mid: int, payload: dict):
    data = {}
    for field in db.MARRIAGE_FIELDS:
        value = payload.get(field)
        if field == "place":
            data[field] = str(value or "").strip()
        elif field == "about":
            data[field] = 1 if value else 0
        else:
            data[field] = int(value) if value not in (None, "") else None
    with db.connect() as con:
        sets = ", ".join(f"{f} = ?" for f in data)
        con.execute(f"UPDATE marriage SET {sets} WHERE id = ?", [*data.values(), mid])
    return {"ok": True}


@app.post("/api/check-duplicate")
def check_duplicate(payload: dict):
    candidate = clean_person(payload)
    with db.connect() as con:
        people, _ = load(con)
    return {"matches": [
        {"id": p["id"], "name": stats.full_name(p), "birth_year": p["birth_year"]}
        for p in people.values() if stats.same_person(candidate, p)
    ]}


@app.post("/api/not-duplicate")
def not_duplicate(payload: dict):
    a, b = sorted((int(payload["a"]), int(payload["b"])))
    with db.connect() as con:
        con.execute("INSERT OR IGNORE INTO not_duplicate VALUES (?, ?)", (a, b))
    return {"ok": True}


@app.post("/api/merge")
def merge(payload: dict):
    keep, drop = int(payload["keep"]), int(payload["drop"])
    if keep == drop:
        raise HTTPException(422, "To ta sama osoba.")
    with db.connect() as con:
        a = con.execute("SELECT * FROM person WHERE id = ?", (keep,)).fetchone()
        b = con.execute("SELECT * FROM person WHERE id = ?", (drop,)).fetchone()
        if not a or not b:
            raise HTTPException(404, "Nie ma takiej osoby.")
        fill = {f: b[f] for f in [*db.PERSON_FIELDS, "father_id", "mother_id", "profile_media_id"]
                if not a[f] and b[f]}
        for column in ("father_id", "mother_id"):
            con.execute(f"UPDATE person SET {column} = ? WHERE {column} = ?", (keep, drop))
        con.execute("UPDATE media SET person_id = ? WHERE person_id = ?", (keep, drop))
        for m in rows(con, "SELECT * FROM marriage WHERE a_id = ? OR b_id = ?", drop, drop):
            other = m["b_id"] if m["a_id"] == drop else m["a_id"]
            twin = con.execute(
                "SELECT * FROM marriage WHERE (a_id=? AND b_id=?) OR (a_id=? AND b_id=?)",
                (keep, other, other, keep)).fetchone()
            if other == keep:
                con.execute("DELETE FROM marriage WHERE id = ?", (m["id"],))
            elif twin:
                values = {f: m[f] for f in db.MARRIAGE_FIELDS if not twin[f] and m[f]}
                if values:
                    sets = ", ".join(f"{f} = ?" for f in values)
                    con.execute(f"UPDATE marriage SET {sets} WHERE id = ?", [*values.values(), twin["id"]])
                con.execute("DELETE FROM marriage WHERE id = ?", (m["id"],))
            else:
                column = "a_id" if m["a_id"] == drop else "b_id"
                con.execute(f"UPDATE marriage SET {column} = ? WHERE id = ?", (keep, m["id"]))
        if db.get_setting(con, "root_id") == str(drop):
            db.set_setting(con, "root_id", keep)
        for column in ("father_id", "mother_id"):
            if column in fill and would_cycle(con, keep, fill[column]):
                del fill[column]
        if fill:
            sets = ", ".join(f"{f} = ?" for f in fill)
            con.execute(f"UPDATE person SET {sets} WHERE id = ?", [*fill.values(), keep])
        con.execute("DELETE FROM person WHERE id = ?", (drop,))
    return {"ok": True}


@app.get("/api/stats")
def get_stats():
    with db.connect() as con:
        people, marriages = load(con)
    return stats.statistics(people, marriages)


@app.get("/api/calendar")
def get_calendar(year: int = 0, month: int = 0):
    today = date.today()
    year, month = year or today.year, month or today.month
    if not 1 <= month <= 12 or not 1 <= year <= 9999:
        raise HTTPException(422, "Niepoprawny miesiąc.")
    with db.connect() as con:
        people, marriages = load(con)
    return stats.calendar_month(people, marriages, year, month)


def sniff(raw):
    if raw[:4] == b"%PDF":
        return "application/pdf"
    try:
        kind = Image.open(io.BytesIO(raw)).format
    except (UnidentifiedImageError, OSError):
        return None
    return {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp", "TIFF": "image/tiff"}.get(kind)


def thumb_path(media):
    return db.THUMB_DIR / f"{Path(media['stored']).stem}.jpg"


def make_thumb(raw, media):
    try:
        image = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
        image.thumbnail((360, 360))
        image.save(thumb_path(media), "JPEG", quality=82)
    except (UnidentifiedImageError, OSError):
        pass


def remove_files(media):
    (db.MEDIA_DIR / media["stored"]).unlink(missing_ok=True)
    thumb_path(media).unlink(missing_ok=True)


@app.get("/api/persons/{pid}/media")
def list_media(pid: int):
    with db.connect() as con:
        return rows(con, """SELECT m.*, t.language, t.edited,
            (t.media_id IS NOT NULL) AS translated
            FROM media m LEFT JOIN transcript t ON t.media_id = m.id
            WHERE m.person_id = ? ORDER BY m.id""", pid)


@app.post("/api/persons/{pid}/media")
def upload_media(pid: int, file: UploadFile = File(...)):
    raw = file.file.read()
    mime = sniff(raw)
    if mime is None:
        raise HTTPException(415, "Dozwolone pliki: JPG, PNG, WEBP, TIFF, PDF.")
    stored = uuid.uuid4().hex + MIME_EXT[mime]
    (db.MEDIA_DIR / stored).write_bytes(raw)
    with db.connect() as con:
        if not con.execute("SELECT 1 FROM person WHERE id = ?", (pid,)).fetchone():
            (db.MEDIA_DIR / stored).unlink()
            raise HTTPException(404, "Nie ma takiej osoby.")
        mid = con.execute(
            "INSERT INTO media (person_id, filename, stored, mime) VALUES (?, ?, ?, ?)",
            (pid, Path(file.filename or "plik").name, stored, mime)).lastrowid
        if mime != "application/pdf":
            make_thumb(raw, {"stored": stored})
    return {"id": mid}


def get_media(con, mid):
    row = con.execute("SELECT * FROM media WHERE id = ?", (mid,)).fetchone()
    if not row:
        raise HTTPException(404, "Nie ma takiego pliku.")
    return dict(row)


@app.get("/media/{mid}")
def serve_media(mid: int):
    with db.connect() as con:
        media = get_media(con, mid)
    return FileResponse(db.MEDIA_DIR / media["stored"], media_type=media["mime"],
                        content_disposition_type="inline", filename=media["filename"])


@app.get("/media/{mid}/thumb")
def serve_thumb(mid: int):
    with db.connect() as con:
        media = get_media(con, mid)
    path = thumb_path(media)
    if not path.exists():
        raise HTTPException(404, "Brak miniatury.")
    return FileResponse(path, media_type="image/jpeg")


@app.delete("/api/media/{mid}")
def delete_media(mid: int):
    with db.connect() as con:
        media = get_media(con, mid)
        con.execute("UPDATE person SET profile_media_id = NULL WHERE profile_media_id = ?", (mid,))
        con.execute("DELETE FROM media WHERE id = ?", (mid,))
    remove_files(media)
    return {"ok": True}


@app.post("/api/media/{mid}/profile")
def set_profile(mid: int):
    with db.connect() as con:
        media = get_media(con, mid)
        if media["mime"] == "application/pdf":
            raise HTTPException(422, "PDF nie może być zdjęciem profilowym.")
        con.execute("UPDATE person SET profile_media_id = ? WHERE id = ?", (mid, media["person_id"]))
    return {"ok": True}


@app.get("/api/media/{mid}/transcript")
def get_transcript(mid: int):
    with db.connect() as con:
        media = get_media(con, mid)
        row = con.execute("SELECT * FROM transcript WHERE media_id = ?", (mid,)).fetchone()
    result = dict(row) if row else None
    if result:
        result["facts"] = json.loads(result["facts"])
    return {"media": media, "transcript": result}


@app.post("/api/media/{mid}/translate")
def run_translation(mid: int, payload: dict | None = None):
    overwrite = bool(payload and payload.get("overwrite"))
    with db.connect() as con:
        media = get_media(con, mid)
        existing = con.execute("SELECT edited FROM transcript WHERE media_id = ?", (mid,)).fetchone()
        person = con.execute("SELECT * FROM person WHERE id = ?", (media["person_id"],)).fetchone()
    if existing and existing["edited"] and not overwrite:
        raise HTTPException(409, "Ten tekst był poprawiany ręcznie.")
    if not db.KEY_PATH.exists():
        raise HTTPException(428, "Wklej klucz API w Ustawieniach.")
    try:
        result = translate.translate(
            db.KEY_PATH.read_text().strip(), db.MEDIA_DIR / media["stored"], media["mime"],
            stats.full_name(dict(person)))
    except translate.TranslationError as e:
        raise HTTPException(502, str(e)) from e
    with db.connect() as con:
        con.execute(
            "INSERT OR REPLACE INTO transcript (media_id, language, original, polish, facts, edited) "
            "VALUES (?, ?, ?, ?, ?, 0)",
            (mid, result["language"], result["original"], result["polish"], json.dumps(result["facts"], ensure_ascii=False)))
    return {"ok": True}


@app.put("/api/media/{mid}/transcript")
def edit_transcript(mid: int, payload: dict):
    with db.connect() as con:
        con.execute(
            "UPDATE transcript SET original = ?, polish = ?, edited = 1 WHERE media_id = ?",
            (str(payload.get("original", "")), str(payload.get("polish", "")), mid))
    return {"ok": True}


def parse_fact_date(text):
    numbers = [int(x) for x in re.findall(r"\d+", text)]
    if len(numbers) == 3:
        return {"day": numbers[0], "month": numbers[1], "year": numbers[2]}
    if len(numbers) == 2:
        return {"day": None, "month": numbers[0], "year": numbers[1]}
    if len(numbers) == 1:
        return {"day": None, "month": None, "year": numbers[0]}
    return None


def split_name(text):
    parts = text.split()
    return {"given": " ".join(parts[:-1]) or text, "surname": parts[-1] if len(parts) > 1 else ""}


@app.post("/api/media/{mid}/apply")
def apply_facts(mid: int, payload: dict):
    done, skipped = [], []
    with db.connect() as con:
        pid = get_media(con, mid)["person_id"]
        for item in payload.get("items", []):
            field, value = item.get("field"), str(item.get("value", "")).strip()
            if field in ("given", "surname", "maiden"):
                con.execute(f"UPDATE person SET {field} = ? WHERE id = ?", (value, pid))
            elif field in ("father_name", "mother_name"):
                column, sex = ("father_id", "M") if field == "father_name" else ("mother_id", "F")
                row = con.execute(f"SELECT {column} FROM person WHERE id = ?", (pid,)).fetchone()
                if row[column]:
                    skipped.append(field)
                    continue
                parent = insert_person(con, {**split_name(value), "sex": sex})
                set_parent(con, pid, column, parent)
            elif field and field.startswith("marriage_"):
                found = rows(con, "SELECT id FROM marriage WHERE a_id = ? OR b_id = ?", pid, pid)
                if len(found) != 1:
                    skipped.append(field)
                    continue
                if field == "marriage_place":
                    con.execute("UPDATE marriage SET place = ? WHERE id = ?", (value, found[0]["id"]))
                elif parsed := parse_fact_date(value):
                    con.execute("UPDATE marriage SET day = :day, month = :month, year = :year WHERE id = :id",
                                {**parsed, "id": found[0]["id"]})
            elif field in ("birth_place", "death_place", "burial_place"):
                con.execute(f"UPDATE person SET {field} = ? WHERE id = ?", (value, pid))
            elif field in ("birth_date", "death_date", "burial_date"):
                prefix = field.removesuffix("_date")
                parsed = parse_fact_date(value)
                if not parsed:
                    skipped.append(field)
                    continue
                con.execute(
                    f"UPDATE person SET {prefix}_day = ?, {prefix}_month = ?, {prefix}_year = ? WHERE id = ?",
                    (parsed["day"], parsed["month"], parsed["year"], pid))
            else:
                skipped.append(str(field))
                continue
            done.append(field)
    return {"done": done, "skipped": skipped}


@app.post("/api/settings/key")
def save_key(payload: dict):
    key = str(payload.get("key", "")).strip()
    if key:
        db.KEY_PATH.write_text(key)
        db.KEY_PATH.chmod(0o600)
    else:
        db.KEY_PATH.unlink(missing_ok=True)
    return {"ok": True}


@app.post("/api/gedcom/preview")
def gedcom_preview(file: UploadFile = File(...)):
    try:
        people, families = gedcom.parse(file.file.read())
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    incoming = {i: {**p, "id": i} for i, p in enumerate(people.values())}
    with db.connect() as con:
        current, _ = load(con)
    within = len(stats.duplicate_pairs(incoming))
    against = sum(1 for p in incoming.values() if any(stats.same_person(p, c) for c in current.values()))
    return {"people": len(people), "families": len(families),
            "duplicates": within + against, "existing": len(current)}


def clear_all(con):
    files = rows(con, "SELECT stored FROM media")
    for table in ("transcript", "media", "marriage", "not_duplicate", "person"):
        con.execute(f"DELETE FROM {table}")
    db.set_setting(con, "root_id", None)
    return files


@app.post("/api/gedcom/import")
def gedcom_import(file: UploadFile = File(...), mode: str = Form("merge")):
    if mode not in ("merge", "new"):
        raise HTTPException(422, "Nieznany tryb importu.")
    try:
        people, families = gedcom.parse(file.file.read())
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    with db.connect() as con:
        files = clear_all(con) if mode == "new" else []
        ids = {xref: insert_person(con, clean_person(p)) for xref, p in people.items()}
        for fam in families:
            husband, wife = ids.get(fam["husband"]), ids.get(fam["wife"])
            if husband and wife:
                date_part = fam["date"]
                con.execute(
                    "INSERT INTO marriage (a_id, b_id, day, month, year, about, place) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (husband, wife, date_part.get("day"), date_part.get("month"), date_part.get("year"),
                     date_part.get("about", 0), fam["place"]))
            for xref in fam["children"]:
                child = ids.get(xref)
                if not child:
                    continue
                if husband and not would_cycle(con, child, husband):
                    con.execute("UPDATE person SET father_id = ? WHERE id = ?", (husband, child))
                if wife and not would_cycle(con, child, wife):
                    con.execute("UPDATE person SET mother_id = ? WHERE id = ?", (wife, child))
        if db.get_setting(con, "root_id") is None:
            db.set_setting(con, "root_id", next(iter(ids.values())))
    for media in files:
        remove_files(media)
    return {"people": len(ids), "families": len(families)}


@app.get("/api/backup")
def backup():
    buffer = tempfile.SpooledTemporaryFile(max_size=64 * 1024 * 1024)
    with tempfile.TemporaryDirectory() as tmp:
        snapshot = Path(tmp) / "drzewo.db"
        src, dst = db.connect(), sqlite3.connect(snapshot)
        with dst:
            src.backup(dst)
        src.close()
        dst.close()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as z:
            z.write(snapshot, "drzewo.db")
            for folder in (db.MEDIA_DIR, db.THUMB_DIR):
                for path in folder.iterdir():
                    z.write(path, f"{folder.name}/{path.name}")
    buffer.seek(0)
    name = f"drzewo-kopia-{date.today().isoformat()}.zip"
    return Response(buffer.read(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.post("/api/restore")
def restore(file: UploadFile = File(...)):
    try:
        archive = zipfile.ZipFile(file.file)
        names = archive.namelist()
    except zipfile.BadZipFile as e:
        raise HTTPException(422, "To nie jest plik kopii.") from e
    valid = re.compile(r"^(drzewo\.db|(media|miniatury)/[\w.-]+)$")
    if "drzewo.db" not in names or not all(valid.match(n) for n in names):
        raise HTTPException(422, "To nie jest plik kopii.")
    for folder in (db.MEDIA_DIR, db.THUMB_DIR):
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir()
    archive.extractall(db.DATA_DIR)
    db.init()
    return {"ok": True}


app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
