"""Pack each editable example as a two-file ZIP. Unzip before editing."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

here = Path(__file__).resolve().parent
out = here / "dist" / "samples"
out.mkdir(parents=True, exist_ok=True)
catalog = json.loads((here.parent / "examples/works.json").read_text(encoding="utf8"))
for filename, folder in catalog.items():
    source = here.parent / "examples" / folder
    path = out / filename
    files = ["manifest.json", "model.glb"]
    with ZipFile(path, "w", ZIP_DEFLATED) as archive:
        for name in files:
            archive.write(source / name, name)
    with ZipFile(path) as archive:
        assert archive.namelist() == files and archive.testzip() is None
        for name in files:
            assert archive.read(name) == (source / name).read_bytes()
    print(path.name, path.stat().st_size, "bytes verified")
