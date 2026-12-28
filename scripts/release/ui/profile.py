"""Load one real work in an empty, disposable hosted runner profile."""
import hashlib
import json
import os
import sys
import zipfile
from pathlib import Path

if os.getenv("RUNNER_ENVIRONMENT") != "github-hosted":
    sys.exit("Requires a fresh GitHub-hosted runner")
root = Path(os.environ["APPDATA"]) if sys.platform == "win32" else Path.home() / "Library/Application Support"
works = root / "Any2Cursor/works"
with zipfile.ZipFile("Kotone-Nunu-Cursor.zip") as archive:
    manifest = archive.read("manifest.json")
    model = archive.read("model.glb")
work = json.loads(manifest)
entry = dict(key="2b7fb86b-f68d-4a17-a622-75e7836998ff", title=work["title"], mode=work["position"]["mode"],
             bindings=len(work["events"]), rules=len(work["rules"]))
for field, data, ext in [("model", model, "glb"), ("manifest", manifest, "json")]:
    entry[field] = hashlib.sha256(data).hexdigest()
    path = works / (field + "s") / (entry[field] + "." + ext)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
# A hosted Windows desktop may have a full-screen shell in front. Keep
# the worker running for the startup and orphan-process checks.
prefs = {"pauseFullscreen": False} if sys.platform == "win32" else {}
with (works / "desktop.json").open("x", encoding="utf8") as out:
    json.dump(dict(entries=[entry], active=entry["key"], prefs=prefs), out)
