"""Build independent, deterministic ZIPs. No checkout of the host is required."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import zipfile

ROOT = Path(__file__).resolve().parent
SOURCES = ROOT / "extensions"
RECOMMENDED = {
    "usage-statusline", "memory-guard", "reply-suggestions", "color-themes",
    "session-delete", "side-chat-save", "markdown-export", "usage-dashboard",
}


def build(package, output):
    data = json.loads((package / "codexpp.json").read_text(encoding="utf-8"))
    assert re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", package.name) and package.name == data["id"]
    assert re.fullmatch(r"\d+\.\d+\.\d+", data["version"])
    entry = {key: data[key] for key in ("id", "name", "version", "description")}
    entry["recommended"] = package.name in RECOMMENDED
    target = output / f"{package.name}-{data['version']}.zip"
    files = {}
    for path in sorted(package.rglob("*")):
        rel = path.relative_to(package)
        if path.is_symlink() or "node_modules" in rel.parts or any(part.startswith(".") for part in rel.parts):
            raise ValueError(f"Unexpected file: {rel}")
        if path.is_file():
            files[rel.as_posix()] = path.read_bytes()
    assert len(files) <= 256 and sum(map(len, files.values())) <= 16 * 1024**2
    with zipfile.ZipFile(target, "w") as archive:
        for name, content in sorted(files.items()):
            item = zipfile.ZipInfo(name)
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            archive.writestr(item, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(target) as archive:
        assert {name: archive.read(name) for name in archive.namelist()} == files
    entry["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()
    print(target.name, len(files), target.stat().st_size, entry["sha256"][:12])
    return entry


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    entries = [build(path, args.out) for path in sorted(SOURCES.iterdir()) if path.is_dir()]
    assert entries
    (args.out / "catalog.json").write_text(json.dumps({"schema": 1, "entries": entries}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
