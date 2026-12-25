#!/usr/bin/env python3
"""Build a data-only codex-max theme. Only 'add' writes to the local gallery."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile
from datetime import datetime

ROOT = Path.home() / ".config" / "codex-max"
KEY = "installed:color-themes"
ROLES = ("bg sidebar card popover fg muted border accent accentText accentFg "
         "buttonHover buttonActive code comment keyword string added removed skill").split()
MODES = ("light", "dark")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def distinct(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "JSON 含重复字段")
        result[key] = value
    return result


def load(text):
    return json.loads(text, object_pairs_hook=distinct)


def dump(data, pretty=False):
    return json.dumps(data, ensure_ascii=False, indent=2 if pretty else None,
                      separators=None if pretty else (",", ":"), allow_nan=False)


def rgb(color):
    return bytes.fromhex(color[1:])


def mix(a, b, t):
    return "#" + bytes(round(x + (y - x) * t) for x, y in zip(rgb(a), rgb(b))).hex().upper()


def luminance(color):
    def linear(c):
        x = c / 255
        return x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4
    return sum(w * linear(c) for c, w in zip(rgb(color), (.2126, .7152, .0722)))


def ratio(a, b):
    lo, hi = sorted((luminance(a), luminance(b)))
    return (hi + .05) / (lo + .05)


def palette(mode, supplied):
    require(isinstance(supplied, dict) and {"bg", "fg", "accent"} <= supplied.keys() <= set(ROLES),
            f"{mode} 必须给出 bg、fg、accent，其他键只能是示例里的颜色角色")
    require(all(isinstance(c, str) and re.fullmatch("#[0-9a-fA-F]{6}", c) for c in supplied.values()),
            f"{mode} 仅支持 #RRGGBB")
    p = {k: v.upper() for k, v in supplied.items()}
    dark = mode == "dark"
    bg, fg, accent = p["bg"], p["fg"], p["accent"]
    require((luminance(bg) < luminance(fg)) == dark, f"{mode} 背景和文字方向相反")
    black, white = "#000000", "#FFFFFF"
    ink, paper = (white, black) if dark else (black, white)
    p.setdefault("sidebar", mix(bg, paper, .24) if dark else mix(bg, fg, .045))
    p.setdefault("card", mix(bg, fg, .055) if dark else mix(bg, white, .85))
    p.setdefault("popover", p["card"])
    p.setdefault("code", mix(bg, fg, .04))
    p.setdefault("border", mix(bg, fg, .20))
    p.setdefault("accentFg", max((black, white), key=lambda c: ratio(c, accent)))
    edge = black if luminance(p["accentFg"]) > luminance(accent) else white
    p.setdefault("buttonHover", mix(accent, edge, .10))
    p.setdefault("buttonActive", mix(accent, edge, .20))
    surfaces = ("bg", "sidebar", "card", "popover", "code")
    # Only derive unspecified colors. Explicit colors fail visibly when unreadable.
    def derive(key, seed):
        if key not in p:
            for n in range(101):
                color = mix(seed, ink, n / 100)
                if all(ratio(color, p[s]) >= 4.5 for s in surfaces):
                    p[key] = color
                    return
            raise ValueError(f"{mode}.{key} 无法兼顾所有底色，请调整背景")
    derive("muted", mix(fg, bg, .38))
    derive("accentText", accent)
    derive("comment", p["muted"])
    derive("added", "#65CE9D" if dark else "#167345")
    derive("removed", "#FF98A1" if dark else "#B23342")
    derive("skill", "#C7ACF5" if dark else "#764DAC")
    derive("keyword", p["skill"])
    derive("string", p["added"])

    report = {}
    def check(role, targets, threshold):
        value, limiting = min((ratio(p[role], p[base]), base) for base in targets)
        require(value >= threshold, f"{mode} {role}/{limiting} 对比度 {value:.3f}:1，要求 ≥ {threshold}:1")
        report[role] = round(value, 3)
    for role in ("fg", "muted", "accentText", "added", "removed", "skill"):
        check(role, surfaces, 4.5)
    check("accent", surfaces, 3)
    check("accentFg", ("accent", "buttonHover", "buttonActive"), 4.5)
    for role in ("keyword", "string", "comment"):
        check(role, ("code", "bg"), 3 if role == "comment" else 4.5)
    report["commentAA"] = all(ratio(p["comment"], p[k]) >= 4.5 for k in ("code", "bg"))
    return {k: p[k] for k in ROLES}, report


def build(data):
    require(isinstance(data, dict) and data.keys() <= {"schema", "id", "name", "description", *MODES}
            and type(data.get("schema", 1)) is int and data.get("schema", 1) == 1, "主题格式错误")
    slug = data.get("id")
    require(isinstance(slug, str) and re.fullmatch("[a-z][a-z0-9-]{0,23}", slug),
            "id 必须为小写字母开头的 1 到 24 位小写字母、数字或连字符")
    theme = {"schema": 1, "id": slug}
    for k, n in (("name", 32), ("description", 80)):
        s = data.get(k)
        require(isinstance(s, str) and s.strip() and len(s) <= n and not re.search(r"[\x00-\x1f<>]", s),
                f"{k} 必填，最长 {n} 字，不能含尖括号或控制字符")
        theme[k] = s.strip()
    checks = {}
    for key in MODES:
        if key in data:
            theme[key], checks[key] = palette(key, data[key])
    require(checks, "至少提供 light 或 dark")
    return theme, checks


def atomic_write(path, content):
    require(not path.is_symlink(), f"拒绝覆盖符号链接 {path.name}")
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def read_gallery():
    manifest = ROOT / "installed_extensions/color-themes/codexpp.json"
    settings = ROOT / "user_scripts.json"
    require(manifest.is_file() and settings.is_file(), "请先安装 codex-max 及配色主题扩展")
    info = load(manifest.read_bytes())
    field = info.get("config", {}).get("customThemes", {})
    require(info["id"] == "color-themes" and field.get("type") == "array"
            and field.get("items", {}).get("type") == "string", "请安装支持自定义主题包的配色主题扩展")
    original = settings.read_bytes()
    doc = load(original)
    require(isinstance(doc, dict) and isinstance(doc.get("scripts"), dict)
            and isinstance(doc.get("configs", {}), dict), "拓展配置结构异常，已停止")
    require(doc.get("enabled", True) and doc["scripts"].get(KEY), "请先启用配色主题扩展")
    entries = doc.setdefault("configs", {}).setdefault(KEY, {}).setdefault("customThemes", [])
    require(isinstance(entries, list) and all(isinstance(x, str) for x in entries), "已有主题包不是字符串数组")
    return settings, original, doc, entries


def gallery_cards(entries):
    """Validate individual cards without rewriting any stored item."""
    for index, raw in enumerate(entries, 1):
        try:
            require(len(raw) <= 8192, "主题过大")
            card = load(raw)
            require(isinstance(card, dict) and card.get("schema") == 1, "主题格式错误")
            # Stored cards must have complete palettes. Only new drafts may omit roles.
            for mode in MODES:
                if mode in card:
                    require(isinstance(card[mode], dict) and set(card[mode]) == set(ROLES), "配色不完整")
            build(card)
        except (ValueError, TypeError, RecursionError):
            print(f"codex-theme: 跳过第 {index} 条无效主题，已保留原记录", file=sys.stderr)
            continue
        yield card


def add(theme):
    # Same advisory lock and recovery-file order as UserScriptManager::save_config_unlocked.
    lock = ROOT / "user_scripts.json.lock"
    require(not lock.is_symlink(), "配置锁不能是符号链接")
    with lock.open("a+b") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        settings, before, doc, entries = read_gallery()
        recovery = ROOT / "user_scripts.json.last-good"
        require(not settings.is_symlink() and not recovery.is_symlink(), "配置或恢复文件是符号链接")
        old_recovery = recovery.read_bytes() if recovery.exists() else None
        for old in gallery_cards(entries):
            if old == theme:
                return {"status": "already-present"}
            require(old["id"] != theme["id"] and old["name"] != theme["name"], "同名或同 ID 主题已存在，请用新名字另存")
        require(len(entries) < 200, "已达到扩展配置数组上限 200 项")
        store = ROOT / "extension-data/color-themes"
        backup = store / "backups"
        packages = store / "packages"
        for directory in (store, backup, packages):
            require(not directory.is_symlink(), "主题数据目录不能是符号链接")
            directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        package = packages / (theme["id"] + ".codex-theme.json")
        require(not package.exists() or load(package.read_bytes()) == theme, "同 ID 主题包已存在，请换一个 ID")
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        snapshot = backup / (stamp + ".json")
        # Only the palette catalog belongs in the backup. No other extension settings.
        atomic_write(snapshot, dump({"customThemes": entries}, True).encode())
        atomic_write(package, (dump(theme, True) + "\n").encode())
        entries.append(dump(theme))
        encoded = dump(doc, True).encode()
        require(settings.read_bytes() == before, "配置已被另一个程序更新，请重试")
        atomic_write(recovery, encoded)
        try:
            atomic_write(settings, encoded)
        except BaseException:
            if old_recovery is None:
                recovery.unlink(missing_ok=True)
            else:
                atomic_write(recovery, old_recovery)
            raise
        require(read_gallery()[3] == entries, "回读失败，请检查画廊")
        return {"status": "added", "package": str(package), "backup": str(snapshot)}


def bundle(theme, source, output):
    """Keep the original local artwork and palette together for transport."""
    data = Path(source).read_bytes()
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        suffix = "png"
    elif data.startswith(b"\xff\xd8\xff"):
        suffix = "jpg"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        suffix = "webp"
    else:
        raise ValueError("请选择 PNG、JPEG 或 WebP 图片")
    members = {theme["id"] + ".codex-theme.json": (dump(theme, True) + "\n").encode(),
               "background." + suffix: data}
    path = Path(output)
    with path.open("xb") as stream:
        os.fchmod(stream.fileno(), 0o600)
        with zipfile.ZipFile(stream, "w") as archive:
            for name, content in members.items():
                archive.writestr(name, content)
    with zipfile.ZipFile(path) as archive:
        require(all(archive.read(k) == v for k, v in members.items()), "主题包回读校验失败")
    return {"status": "bundled", "package": str(path.resolve())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["list", "check", "add", "bundle"])
    parser.add_argument("file", nargs="?", help="UTF-8 JSON path, or - for stdin")
    parser.add_argument("--image", help="Local background image for bundle")
    parser.add_argument("--out", help="New theme ZIP for bundle")
    args = parser.parse_args()
    if args.action != "bundle" and (args.image or args.out):
        parser.error("--image 和 --out 只用于 bundle")
    if args.action == "list":
        cards = gallery_cards(read_gallery()[3])
        print(dump([{"id": item["id"], "name": item["name"]} for item in cards], True))
        return
    require(args.file, "请指定 JSON 文件或 -")
    data = load(sys.stdin.buffer.read() if args.file == "-" else Path(args.file).read_bytes())
    theme, checks = build(data)
    if args.action == "bundle":
        require(args.image and args.out, "bundle 需要 --image 和 --out")
        result = bundle(theme, args.image, args.out)
    elif args.action == "add":
        result = add(theme)
    else:
        result = {"status": "checked", "theme": theme}
    print(dump({**result, "id": theme["id"], "contrast": checks}, True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        sys.exit(f"codex-theme: {exc}")
