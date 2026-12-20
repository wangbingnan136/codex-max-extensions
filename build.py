"""Build independent, deterministic ZIPs. No checkout of the host is required."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import argparse
import hashlib
import json
import re
import zipfile

ROOT = Path(__file__).resolve().parent
SOURCES = ROOT / "extensions"
LIMIT = 16 * 1024**2
RECOMMENDED = {
    "usage-statusline", "memory-guard", "reply-suggestions", "color-themes",
    "session-delete", "side-chat-save", "markdown-export", "usage-dashboard",
}


def collect_files(package):
    if package.is_symlink() or not package.is_dir():
        raise ValueError(f"插件必须是普通目录：{package}")
    files = {}
    total = 0
    for path in sorted(package.rglob("*")):
        rel = path.relative_to(package)
        if path.is_symlink() or any(p.startswith(".") or p == "node_modules" or "\\" in p for p in rel.parts):
            raise ValueError(f"不支持的文件路径：{rel}")
        if path.is_dir():
            continue
        if not path.is_file() or len(files) >= 256 or total + path.stat().st_size > LIMIT:
            raise ValueError(f"{package.name} 只允许普通文件，最多 256 个，合计不超过 16 MiB")
        content = path.read_bytes()
        total += len(content)
        if total > LIMIT:
            raise ValueError(f"{package.name} 解压后不得超过 16 MiB")
        files[rel.as_posix()] = content
    return files


def validate_manifest(package, files):
    data = json.loads(files["codexpp.json"])
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", package.name) or package.name != data["id"]:
        raise ValueError(f"插件 ID 与目录不一致或格式无效：{package.name}")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", data["version"]):
        raise ValueError(f"插件版本无效：{package.name}")
    for key in ("name", "description"):
        if not isinstance(data.get(key), str) or not data[key].strip():
            raise ValueError(f"{package.name} 缺少 {key}")
    renderer = data.get("renderer")
    if not isinstance(renderer, list) or not renderer:
        raise ValueError(f"{package.name} 缺少 renderer")
    scripts = list(renderer)

    def entrypoint(record, field="script"):
        if not isinstance(record, dict) or not isinstance(record.get(field), str):
            raise ValueError(f"{package.name} 入口声明无效：{field}")
        return record[field]

    if "backend" in data:
        scripts.append(entrypoint(data["backend"]))
    if "settings" in data:
        scripts.append(entrypoint(data["settings"], "page"))
    groups = [data.get("tools", [])]
    for key in ("hooks", "toolPipeline"):
        mapping = data.get(key, {})
        if not isinstance(mapping, dict):
            raise ValueError(f"{package.name} 入口声明无效：{key}")
        groups.extend(mapping.values())
    for group in groups:
        if not isinstance(group, list):
            raise ValueError(f"{package.name} 入口声明必须为数组")
        scripts.extend(entrypoint(record) for record in group)
    if "cleanup" in data:
        scripts.append(data["cleanup"])
    launch = data.get("launch", {})
    if not isinstance(launch, dict):
        raise ValueError(f"{package.name} 启动入口声明无效")
    scripts.extend(launch[key] for key in ("before", "after") if key in launch)
    for script in scripts:
        if not isinstance(script, str) or script not in files:
            raise ValueError(f"{package.name} 未找到入口脚本：{script}")
    return data


def build(package, output):
    files = collect_files(package)
    data = validate_manifest(package, files)
    entry = {key: data[key] for key in ("id", "name", "version", "description")}
    entry["recommended"] = package.name in RECOMMENDED
    target = output / f"{package.name}-{data['version']}.zip"
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in sorted(files.items()):
            item = zipfile.ZipInfo(name)
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            archive.writestr(item, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    if buffer.tell() > LIMIT:
        raise ValueError(f"{target.name} ZIP 不得超过 16 MiB")
    with zipfile.ZipFile(buffer) as archive:
        if {name: archive.read(name) for name in archive.namelist()} != files:
            raise ValueError(f"{target.name} 解压校验失败")
    content = buffer.getvalue()
    entry["sha256"] = hashlib.sha256(content).hexdigest()
    with target.open("xb") as stream:
        stream.write(content)
    print(target.name, len(files), len(content), entry["sha256"][:12])
    return entry


def check_upgrade(entries, previous):
    old = {entry["id"]: entry for entry in previous["entries"]}
    for entry in entries:
        before = old.get(entry["id"])
        if not before:
            continue
        v1 = tuple(map(int, before["version"].split(".")))
        v2 = tuple(map(int, entry["version"].split(".")))
        if v2 < v1 or (v2 == v1 and before["sha256"] != entry["sha256"]):
            raise ValueError(f"{entry['id']} 版本回退或同版本文件变动，请提高版本号")


def build_catalog(sources, output, previous=None):
    if sources.is_symlink() or output.resolve().is_relative_to(sources.resolve()):
        raise ValueError("插件根目录不能是符号链接，输出目录不能位于插件目录内")
    if output.is_symlink() or (output.exists() and any(output.iterdir())):
        raise ValueError("请使用新的或空的输出目录")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / "dist"
        stage.mkdir()
        entries = [build(path, stage) for path in sorted(sources.iterdir()) if path.is_dir() or path.is_symlink()]
        if not entries:
            raise ValueError("目录中没有插件")
        if previous:
            check_upgrade(entries, json.loads(previous.read_text(encoding="utf-8")))
        catalog = json.dumps({"schema": 1, "entries": entries}, indent=2, ensure_ascii=False)
        (stage / "catalog.json").write_text(catalog + "\n", encoding="utf-8")
        if output.exists():
            output.rmdir()
        stage.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    parser.add_argument("--previous-catalog", type=Path, help="上一版 catalog.json，校验更新版本与摘要")
    args = parser.parse_args()
    try:
        build_catalog(SOURCES, args.out, args.previous_catalog)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"打包失败：{error}\n")
