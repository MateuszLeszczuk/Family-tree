"""Uruchamia serwer jako właściciel folderu dane, by pliki dało się skopiować bez uprawnień roota."""
import os

import uvicorn

folder = os.stat(os.environ.get("DANE_DIR", "/dane"))
if os.getuid() == 0 and folder.st_uid != 0:
    os.setgid(folder.st_gid)
    os.setuid(folder.st_uid)
    os.environ["HOME"] = "/tmp"

uvicorn.run("app.main:app", host="0.0.0.0", port=8000)
