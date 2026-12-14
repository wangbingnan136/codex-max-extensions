import argparse
from io import BytesIO
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "plugin"
LIMIT = 16 * 1024**2


def build(output):
    if SOURCE.is_symlink() or not SOURCE.is_dir():
        raise ValueError("plugin/ 必须是普通目录")
    output = output.resolve()
    if output == SOURCE or SOURCE in output.parents:
        raise ValueError("输出目录不能放在 plugin/ 内")
    files = {}
    total_bytes = 0
    for path in sorted(SOURCE.rglob("*")):
        relative = path.relative_to(SOURCE)
        if path.is_symlink() or any(part.startswith(".") or part == "node_modules" or "\\" in part for part in relative.parts):
            raise ValueError(f"不能打包：{relative}")
        if path.is_dir():
            continue
        if not path.is_file():
            raise ValueError(f"不是普通文件：{relative}")
        total_bytes += path.stat().st_size
        if len(files) >= 256 or total_bytes > LIMIT:
            raise ValueError("插件最多 256 个文件，解压后不得超过 16 MiB")
        files[relative.as_posix()] = path.read_bytes()

    manifest = json.loads(files["codexpp.json"])
    plugin_id = manifest["id"]
    version = manifest["version"]
    if not isinstance(plugin_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", plugin_id):
        raise ValueError("id 必须是 1–64 位字母、数字、短横线或下划线")
    if not isinstance(version, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("version 必须是三段数字，例如 1.0.0")
    for key in ("name", "description"):
        if not isinstance(manifest.get(key), str) or not manifest[key].strip():
            raise ValueError(f"{key} 不能为空")
    renderer = manifest["renderer"]
    if not isinstance(renderer, list) or not renderer or any(
        not isinstance(entry, str) or entry not in files for entry in renderer
    ):
        raise ValueError("renderer 必须引用 plugin/ 内存在的页面脚本")

    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(files):
            item = zipfile.ZipInfo(name)
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            archive.writestr(item, files[name], compress_type=zipfile.ZIP_DEFLATED)
    if archive_bytes.tell() > LIMIT:
        raise ValueError("ZIP 不得超过 16 MiB")
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"{plugin_id}-{version}.zip"
    with target.open("xb") as stream:
        stream.write(archive_bytes.getbuffer())
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="打包一个 Codex Max 插件")
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    try:
        print(build(parser.parse_args().out))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"打包失败：{error}\n")
