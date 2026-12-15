"""Testy budowania powtarzalnych paczek dla sklepów (Chromium, Firefox, Thunderbird)."""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
import zipfile

REPO = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = REPO / "tools" / "paczki" / "spakuj.py"


def run_packager(out_dir: pathlib.Path, *extra_args: str) -> list[pathlib.Path]:
    res = subprocess.run(
        [sys.executable, "-I", str(SCRIPT), str(REPO), str(out_dir), *extra_args],
        capture_output=True,
        text=True,
        check=True,
    )
    return [pathlib.Path(line.strip()) for line in res.stdout.splitlines() if line.strip()]


class PackageTests(unittest.TestCase):
    def test_three_packages_reproducible_and_valid(self) -> None:
        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            out1 = pathlib.Path(tmp1)
            out2 = pathlib.Path(tmp2)

            paths1 = run_packager(out1)
            paths2 = run_packager(out2)

            names1 = [p.name for p in paths1]
            names2 = [p.name for p in paths2]
            expected = [
                "asone-chromium-0.1.0.zip",
                "asone-firefox-0.1.0.xpi",
                "asone-thunderbird-0.1.0.xpi",
            ]
            self.assertEqual(names1, expected)
            self.assertEqual(names2, expected)

            for p1, p2 in zip(paths1, paths2, strict=True):
                self.assertTrue(p1.is_file())
                self.assertEqual(p1.read_bytes(), p2.read_bytes(), f"{p1.name} musi być powtarzalne co do bajtu")

            chromium_zip, firefox_xpi, thunderbird_xpi = paths1
            browser_src = REPO / "chrome-asone"
            tb_src = REPO / "thunderbird-asone"

            with zipfile.ZipFile(chromium_zip) as zc, zipfile.ZipFile(firefox_xpi) as zf:
                c_names = set(zc.namelist())
                f_names = set(zf.namelist())
                self.assertIn("manifest.json", c_names)
                self.assertEqual(c_names, f_names)

                cm = json.loads(zc.read("manifest.json").decode("utf-8"))
                fm = json.loads(zf.read("manifest.json").decode("utf-8"))

                self.assertEqual(cm.get("background"), {"service_worker": "background.js"})
                self.assertNotIn("browser_specific_settings", cm)
                self.assertEqual(cm.get("homepage_url"), "https://asone.lmk.one/")

                self.assertIn("scripts", fm.get("background", {}))
                self.assertNotIn("service_worker", fm.get("background", {}))
                self.assertEqual(
                    fm.get("browser_specific_settings", {}).get("gecko", {}).get("id"),
                    "open@asone.lmk.one",
                )
                self.assertEqual(fm.get("homepage_url"), "https://asone.lmk.one/")

                for name in sorted(c_names - {"manifest.json"}):
                    src_bytes = (browser_src / name).read_bytes()
                    self.assertEqual(zc.read(name), src_bytes, f"Chromium: niezgodny plik {name}")
                    self.assertEqual(zf.read(name), src_bytes, f"Firefox: niezgodny plik {name}")

            with zipfile.ZipFile(thunderbird_xpi) as zt:
                t_names = set(zt.namelist())
                self.assertIn("manifest.json", t_names)
                tm = json.loads(zt.read("manifest.json").decode("utf-8"))
                self.assertEqual(
                    tm.get("browser_specific_settings", {}).get("gecko", {}).get("id"),
                    "mail@asone.lmk.one",
                )
                self.assertEqual(tm.get("homepage_url"), "https://asone.lmk.one/")
                self.assertEqual(zt.read("manifest.json"), (tb_src / "manifest.json").read_bytes())

                shared = [
                    "bridge_client.js",
                    "pairing.js",
                    "options.html",
                    "options.js",
                    "icons/icon16.png",
                    "icons/icon32.png",
                    "icons/icon48.png",
                    "icons/icon128.png",
                ]
                for rel in shared:
                    self.assertIn(rel, t_names)
                    self.assertEqual(zt.read(rel), (browser_src / rel).read_bytes())

    def test_only_thunderbird_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            paths = run_packager(pathlib.Path(tmp), "--tylko-thunderbird")
            self.assertEqual([p.name for p in paths], ["asone-thunderbird-0.1.0.xpi"])
            self.assertTrue(paths[0].is_file())


if __name__ == "__main__":
    unittest.main()
