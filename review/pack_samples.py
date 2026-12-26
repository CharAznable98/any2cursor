"""Pack each editable example as a two-file ZIP. Unzip before editing."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

here = Path(__file__).resolve().parent
out = here / "dist" / "samples"
out.mkdir(parents=True, exist_ok=True)
for folder in ("miso", "pepper"):
    source = here.parent / "examples" / folder
    path = out / (folder + ".zip")
    files = ["manifest.json", "model.glb"]
    with ZipFile(path, "w", ZIP_DEFLATED) as archive:
        for name in files:
            archive.write(source / name, name)
    with ZipFile(path) as archive:
        assert archive.namelist() == files and archive.testzip() is None
        for name in files:
            assert archive.read(name) == (source / name).read_bytes()
    print(path.name, path.stat().st_size, "bytes verified")
