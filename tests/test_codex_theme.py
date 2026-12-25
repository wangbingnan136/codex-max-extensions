import importlib.util
import io
import sys
from contextlib import redirect_stdout, redirect_stderr
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

BASE = Path(__file__).resolve().parents[1]
SKILL = BASE / "skills/codex-theme"
SPEC = importlib.util.spec_from_file_location("theme", SKILL / "scripts/theme.py")
theme = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(theme)


class ThemeTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        root = Path(work.name)
        old = theme.ROOT
        theme.ROOT = root
        self.addCleanup(setattr, theme, "ROOT", old)
        self.path = root / "user_scripts.json"
        self.recovery = root / "user_scripts.json.last-good"
        self.before = {"enabled": True, "scripts": {theme.KEY: True, "other": False},
                       "configs": {"other": {"unrelated": "private"}, theme.KEY: {"untouched": 42}}}
        for path in (self.path, self.recovery):
            path.write_text(json.dumps(self.before))
        extension = root / "installed_extensions/color-themes"
        extension.mkdir(parents=True)
        (extension / "codexpp.json").write_bytes((BASE / "extensions/color-themes/codexpp.json").read_bytes())
        self.sample = json.loads((SKILL / "examples/mist-harbor.json").read_text())

    def test_check_only_and_add(self):
        card, report = theme.build(self.sample)
        self.assertEqual(self.sample, card)
        self.assertTrue(all(item["commentAA"] for item in report.values()))
        self.assertFalse((theme.ROOT / "extension-data").exists())
        info = theme.add(card)
        self.assertEqual(json.loads(Path(info["package"]).read_text()), self.sample)
        self.assertEqual(json.loads(Path(info["backup"]).read_text()), {"customThemes": []})
        self.assertEqual(self.path.read_bytes(), self.recovery.read_bytes())
        saved = json.loads(self.path.read_text())
        self.assertEqual([json.loads(s) for s in saved["configs"][theme.KEY].pop("customThemes")], [card])
        self.assertEqual(saved, self.before)
        self.assertEqual(theme.add(card)["status"], "already-present")
        with self.assertRaises(ValueError):
            theme.add(dict(card, name="修改"))
        with self.assertRaises(ValueError):
            theme.add(dict(card, id="duplicate"))
        second = theme.add(dict(card, id="other", name="新主题"))
        self.assertEqual(json.loads(json.loads(Path(second["backup"]).read_text())["customThemes"][0]), card)

    def test_invalid_cards_do_not_block_listing_or_adding(self):
        invalid = ["}", "null", "{}", '{"id":"partial","name":"缺配色"}', '["bad"]']
        entries = [*invalid, json.dumps(self.sample)]
        self.before["configs"][theme.KEY]["customThemes"] = entries
        self.path.write_text(json.dumps(self.before))
        original = self.path.read_bytes()
        output, warnings = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "argv", ["theme.py", "list"]), redirect_stdout(output), redirect_stderr(warnings):
            theme.main()
        self.assertEqual(json.loads(output.getvalue()), [{"id": self.sample["id"], "name": self.sample["name"]}])
        self.assertIn("1", warnings.getvalue())
        self.assertNotIn("partial", warnings.getvalue())
        self.assertEqual(self.path.read_bytes(), original)
        with redirect_stderr(warnings):
            info = theme.add(dict(self.sample, id="other", name="另一套"))
            with self.assertRaises(ValueError):
                theme.add(dict(self.sample, id="other", name="同 ID"))
        saved = json.loads(self.path.read_bytes())["configs"][theme.KEY]["customThemes"]
        self.assertEqual(saved[:-1], entries)
        self.assertEqual(json.loads(saved[-1])["id"], "other")
        self.assertEqual(json.loads(Path(info["backup"]).read_bytes())["customThemes"], entries)
        self.assertEqual(self.path.read_bytes(), self.recovery.read_bytes())

    def test_one_mode_and_rejection(self):
        item = {"id": "test", "name": "测试", "description": "配色测试",
                "light": {"bg": "#FAFAFA", "fg": "#191919", "accent": "#046994"}}
        card, checks = theme.build(item)
        self.assertNotIn("dark", card)
        self.assertEqual(set(card["light"]), set(theme.ROLES))
        self.assertGreaterEqual(checks["light"]["accentFg"], 4.5)
        for key, bad in (("comment", "#FFFFFF"), ("buttonHover", "#FFFFFF"), ("muted", "#EEEEEE"),
                         ("fg", "#DDDDDD"), ("accent", "#F0F0F0"), ("string", "url(sample)")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                theme.build(dict(item, light={**item["light"], key: bad}))
        for invalid in ({"id": "../tmp"}, {"name": "<img>"}, {"css": "x"}):
            with self.assertRaises(ValueError):
                theme.build(dict(item, **invalid))

    def test_no_corrupt_config_overwrite(self):
        self.path.write_bytes(b"{")
        with self.assertRaises(ValueError):
            theme.add(self.sample)
        self.assertEqual(self.path.read_bytes(), b"{")
        self.assertEqual(json.loads(self.recovery.read_text()), self.before)

    def test_rollback_and_lock(self):
        original = self.path.read_bytes()
        save = theme.atomic_write

        def fail(path, payload):
            if path == self.path:
                raise OSError("disk")
            save(path, payload)

        with mock.patch.object(theme, "atomic_write", side_effect=fail), self.assertRaises(OSError):
            theme.add(self.sample)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(self.recovery.read_bytes(), original)
        with (theme.ROOT / "user_scripts.json.lock").open("a+b") as f:
            theme.fcntl.flock(f, theme.fcntl.LOCK_EX)
            with self.assertRaises(BlockingIOError):
                theme.add(self.sample)
        self.assertEqual(self.path.read_bytes(), original)

    def test_portable_theme_does_not_change_gallery(self):
        image = theme.ROOT / "original.png"
        image.write_bytes(b"\x89PNG\r\n\x1a\nfixture")
        out = theme.ROOT / "fixture.zip"
        theme.bundle(self.sample, image, out)
        with theme.zipfile.ZipFile(out) as archive:
            self.assertEqual(archive.read("background.png"), image.read_bytes())
            self.assertEqual(json.loads(archive.read("mist-harbor.codex-theme.json")), self.sample)
        with self.assertRaises(FileExistsError):
            theme.bundle(self.sample, image, out)
        self.assertEqual(json.loads(self.path.read_text()), self.before)
