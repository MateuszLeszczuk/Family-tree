import os
import sqlite3
from pathlib import Path

DATA_DIR = Path(os.environ.get("DANE_DIR", "/dane"))
DB_PATH = DATA_DIR / "drzewo.db"
MEDIA_DIR = DATA_DIR / "media"
THUMB_DIR = DATA_DIR / "miniatury"
KEY_PATH = DATA_DIR / "klucz_api.txt"

EVENT_PREFIXES = ("birth", "death", "burial")
EVENT_FIELDS = [f"{p}_{s}" for p in EVENT_PREFIXES for s in ("day", "month", "year", "about", "place")]
PERSON_FIELDS = ["given", "surname", "maiden", "married", "sex", *EVENT_FIELDS, "notes"]
MARRIAGE_FIELDS = ["day", "month", "year", "about", "place"]

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS person (
    id INTEGER PRIMARY KEY,
    given TEXT NOT NULL DEFAULT '', surname TEXT NOT NULL DEFAULT '',
    maiden TEXT NOT NULL DEFAULT '', married TEXT NOT NULL DEFAULT '',
    sex TEXT NOT NULL DEFAULT '',
    {", ".join(
        f"{p}_day INTEGER, {p}_month INTEGER, {p}_year INTEGER, "
        f"{p}_about INTEGER NOT NULL DEFAULT 0, {p}_place TEXT NOT NULL DEFAULT ''"
        for p in EVENT_PREFIXES)},
    notes TEXT NOT NULL DEFAULT '',
    father_id INTEGER REFERENCES person(id) ON DELETE SET NULL,
    mother_id INTEGER REFERENCES person(id) ON DELETE SET NULL,
    profile_media_id INTEGER
);
CREATE TABLE IF NOT EXISTS marriage (
    id INTEGER PRIMARY KEY,
    a_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    b_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    day INTEGER, month INTEGER, year INTEGER,
    about INTEGER NOT NULL DEFAULT 0, place TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS media (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
    filename TEXT NOT NULL, stored TEXT NOT NULL, mime TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transcript (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    language TEXT NOT NULL DEFAULT '', original TEXT NOT NULL DEFAULT '',
    polish TEXT NOT NULL DEFAULT '', facts TEXT NOT NULL DEFAULT '[]',
    edited INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS not_duplicate (a_id INTEGER, b_id INTEGER, PRIMARY KEY (a_id, b_id));
CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT);
"""


def connect():
    con = sqlite3.connect(DB_PATH, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def init():
    for d in (DATA_DIR, MEDIA_DIR, THUMB_DIR):
        d.mkdir(parents=True, exist_ok=True)
    with connect() as con:
        con.executescript(SCHEMA)


def get_setting(con, key):
    row = con.execute("SELECT value FROM setting WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else None


def set_setting(con, key, value):
    con.execute(
        "INSERT INTO setting (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, None if value is None else str(value)),
    )
