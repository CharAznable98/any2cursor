"""Stage the published works in a disposable hosted runner's empty library."""
import hashlib
import json
import os
import sys
import uuid
import zipfile
from pathlib import Path

if os.getenv("RUNNER_ENVIRONMENT") != "github-hosted":
    sys.exit("Requires a fresh GitHub-hosted runner")
examples = Path(__file__).resolve().parents[3] / "examples"
catalog = json.loads((examples / "works.json").read_text(encoding="utf8"))
keys = {name: str(uuid.uuid5(uuid.NAMESPACE_URL, "any2cursor:sample/" + name)) for name in catalog.values()}
active = keys[sys.argv[1]]
root = Path(os.environ["APPDATA"]) if sys.platform == "win32" else Path.home() / "Library/Application Support"
works = root / "Any2Cursor/works"
index = works / "desktop.json"

if index.exists():
    state = json.loads(index.read_text(encoding="utf8"))
    if {e["key"] for e in state["entries"]} != set(keys.values()):
        sys.exit("Refusing to change a non-test library")
    state["active"] = active
    index.write_text(json.dumps(state), encoding="utf8")
else:
    entries = []
    for filename, name in catalog.items():
        with zipfile.ZipFile(filename) as archive:
            manifest = archive.read("manifest.json")
            model = archive.read("model.glb")
        work = json.loads(manifest)
        entry = dict(key=keys[name], title=work["title"], mode=work["position"]["mode"],
                     bindings=len(work["events"]), rules=len(work["rules"]))
        for field, data, ext in [("model", model, "glb"), ("manifest", manifest, "json")]:
            source = examples / name / f"{field}.{ext}"
            if data != source.read_bytes():
                sys.exit(f"{filename} does not preserve {source.name}")
            entry[field] = hashlib.sha256(data).hexdigest()
            path = works / (field + "s") / (entry[field] + "." + ext)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        entries.append(entry)
    # A hosted Windows desktop may have a full-screen shell in front.
    prefs = {"pauseFullscreen": False} if sys.platform == "win32" else {}
    with index.open("x", encoding="utf8") as out:
        json.dump(dict(entries=entries, active=active, prefs=prefs), out)
