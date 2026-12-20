import json
import os
from pathlib import Path
import tempfile
import unittest
import zipfile

import build


class PackageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.sources = self.root / "extensions"
        self.package = self.sources / "sample"
        self.package.mkdir(parents=True)
        self.output = self.root / "dist"
        self.info = dict(name="示例", id="sample", description="测试", version="1.0.9", renderer=["main.js"])
        self.script = self.package / "main.js"
        self.script.write_text("void 0")
        self.manifest = self.package / "codexpp.json"
        self.manifest.write_text(json.dumps(self.info))

    def test_refuse_missing_scripts(self):
        for extra in ({"renderer": ["missing.js"]}, {"cleanup": "missing.js"},
                      {"backend": {"script": "missing.js"}}, {"launch": {"before": "../main.js"}}):
            with self.subTest(extra=extra), self.assertRaisesRegex(ValueError, "入口"):
                self.manifest.write_text(json.dumps({**self.info, **extra}))
                build.build_catalog(self.sources, self.output)
            self.assertFalse(self.output.exists())

    def test_verify_all_declared_entrypoints(self):
        for extra in ({"settings": {"page": "settings.html"}}, {"tools": [{"script": "tool.mjs"}]},
                      {"hooks": {"Stop": [{"script": "hooks/stop.mjs"}]}},
                      {"toolPipeline": {"execute": [{"script": "../execute.mjs"}]}}):
            with self.subTest(extra=extra), self.assertRaisesRegex(ValueError, "入口"):
                self.manifest.write_text(json.dumps({**self.info, **extra}))
                build.validate_manifest(self.package, build.collect_files(self.package))
        for extra in ({"tools": [{}]}, {"hooks": {"Stop": "main.js"}}, {"settings": []}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                build.validate_manifest(self.package, {"codexpp.json": json.dumps({**self.info, **extra}), "main.js": b""})

    def test_symlinks_are_rejected(self):
        original = self.root / "copy"
        self.package.rename(original)
        try:
            self.package.symlink_to(original, target_is_directory=True)
        except OSError as error:
            self.skipTest(str(error))
        with self.assertRaisesRegex(ValueError, "普通目录"):
            build.build_catalog(self.sources, self.output)
        self.assertFalse(self.output.exists())

    def test_zip_overhead_counts_towards_limit(self):
        self.script.write_bytes(os.urandom(build.LIMIT - self.manifest.stat().st_size))
        with self.assertRaisesRegex(ValueError, "ZIP"):
            build.build_catalog(self.sources, self.output)
        self.assertFalse(self.output.exists())

    def test_unchanged_archive_and_version_gate(self):
        self.output.mkdir()
        build.build_catalog(self.sources, self.output)
        catalog = self.output / "catalog.json"
        second = self.root / "second"
        build.build_catalog(self.sources, second, catalog)
        self.assertEqual(catalog.read_bytes(), (second / catalog.name).read_bytes())
        with zipfile.ZipFile(self.output / "sample-1.0.9.zip") as archive:
            self.assertEqual(archive.read("main.js"), b"void 0")
        self.script.write_text("void 1")
        third = self.root / "third"
        with self.assertRaisesRegex(ValueError, "提高版本号"):
            build.build_catalog(self.sources, third, catalog)
        self.assertFalse(third.exists())
        self.info["version"] = "1.0.10"
        self.manifest.write_text(json.dumps(self.info))
        build.build_catalog(self.sources, third, catalog)
        self.assertTrue((third / "sample-1.0.10.zip").is_file())
        with self.assertRaisesRegex(ValueError, "空的输出目录"):
            build.build_catalog(self.sources, self.output)

    def test_version_downgrade_is_not_allowed(self):
        with self.assertRaisesRegex(ValueError, "回退"):
            build.check_upgrade([self.info], {"entries": [{**self.info, "version": "2.0.0"}]})
