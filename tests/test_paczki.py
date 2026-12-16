"""Testy budowania powtarzalnych paczek dla sklepów oraz odbiornika testowego."""

from __future__ import annotations

import base64
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from unittest import mock

REPO = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = REPO / "tools" / "paczki" / "spakuj.py"

sys.path.insert(0, str(REPO / "tools" / "paczki"))
import spakuj  # noqa: E402

sys.path.insert(0, str(REPO / "tests"))
import odbiornik_testowy  # noqa: E402

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPgPAAEDAQAIicLsAAAAASUVORK5CYII="
)


def run_packager(out_dir: pathlib.Path, *extra_args: str, repo: pathlib.Path = REPO) -> list[pathlib.Path]:
    res = subprocess.run(
        [sys.executable, "-I", str(SCRIPT), str(repo), str(out_dir), *extra_args],
        capture_output=True,
        text=True,
        check=True,
        env=spakuj.clean_git_env(),
    )
    return [pathlib.Path(line.strip()) for line in res.stdout.splitlines() if line.strip()]


def git(repo: pathlib.Path, *args: str) -> None:
    env = spakuj.clean_git_env({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull})
    subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=True, env=env)


class PackageTests(unittest.TestCase):
    def setUp(self) -> None:
        saved = {k: os.environ.pop(k) for k in spakuj.GIT_REPO_ENV_VARS if k in os.environ}

        def restore() -> None:
            for k in spakuj.GIT_REPO_ENV_VARS:
                os.environ.pop(k, None)
            os.environ.update(saved)

        self.addCleanup(restore)

    def _init_git_addons_repo(self, repo: pathlib.Path) -> None:
        shutil.copytree(REPO / "chrome-asone", repo / "chrome-asone")
        shutil.copytree(REPO / "thunderbird-asone", repo / "thunderbird-asone")
        git(repo, "init")
        git(repo, "config", "user.name", "Test")
        git(repo, "config", "user.email", "test@example.invalid")
        git(repo, "add", ".")
        git(repo, "commit", "-m", "init")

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

    def test_rejects_out_dir_inside_sources(self) -> None:
        for bad_rel in (
            "chrome-asone",
            "chrome-asone/paczki",
            "thunderbird-asone",
            "thunderbird-asone/paczki",
        ):
            bad_out = REPO / bad_rel
            with self.assertRaises(ValueError):
                spakuj.package_all(REPO, bad_out)
            self.assertFalse((REPO / "chrome-asone" / "paczki").exists())
            self.assertFalse((REPO / "thunderbird-asone" / "paczki").exists())

    def test_excludes_untracked_files_and_rejects_symlinks_with_atomic_cleanup(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            repo = root / "repo"
            shutil.copytree(REPO / "chrome-asone", repo / "chrome-asone")
            shutil.copytree(REPO / "thunderbird-asone", repo / "thunderbird-asone")
            # Odziedziczony GIT_INDEX_FILE nie może zostać naruszony przez pomocnika `git` ani pakowarkę.
            fake_index = root / "external.index"
            fake_index.write_bytes(b"zewnetrzny-indeks")
            prev_idx = os.environ.get("GIT_INDEX_FILE")
            os.environ["GIT_INDEX_FILE"] = str(fake_index)
            try:
                git(repo, "init")
                git(repo, "config", "user.name", "Test")
                git(repo, "config", "user.email", "test@example.invalid")
                git(repo, "add", ".")
                git(repo, "commit", "-m", "init")

                # Nieśledzony plik nie może trafić do archiwów.
                untracked = repo / "chrome-asone" / "lokalny-sekret.js"
                untracked.write_text("const SECRET = 'x';\n", encoding="utf-8")

                out = root / "out"
                built = spakuj.package_all(repo, out)
                self.assertEqual(fake_index.read_bytes(), b"zewnetrzny-indeks")
                for pkg in built[:2]:
                    with zipfile.ZipFile(pkg) as zf:
                        self.assertNotIn("lokalny-sekret.js", zf.namelist())
            finally:
                if prev_idx is None:
                    os.environ.pop("GIT_INDEX_FILE", None)
                else:
                    os.environ["GIT_INDEX_FILE"] = prev_idx

            # Złamanie po utworzeniu wcześniejszych paczek (dowiązanie w thunderbird-asone) nie zostawia .tmp ani półproduktów.
            outside = root / "outside.txt"
            outside.write_text("outside", encoding="utf-8")
            tb_extra = repo / "thunderbird-asone" / "link.js"
            os.symlink(outside, tb_extra)
            git(repo, "add", "thunderbird-asone/link.js")

            out2 = root / "out2"
            with self.assertRaises(ValueError):
                spakuj.package_all(repo, out2)
            self.assertEqual(list(out2.iterdir()), [])

    def test_restores_previous_packages_if_replace_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp)
            cr = out / "asone-chromium-0.1.0.zip"
            tb = out / "asone-thunderbird-0.1.0.xpi"
            ff_dir = out / "asone-firefox-0.1.0.xpi"
            cr.write_bytes(b"stare-chromium")
            tb.write_bytes(b"stary-thunderbird")
            ff_dir.mkdir()

            with self.assertRaises(IsADirectoryError):
                spakuj.package_all(REPO, out)

            self.assertEqual(cr.read_bytes(), b"stare-chromium")
            self.assertEqual(tb.read_bytes(), b"stary-thunderbird")
            self.assertTrue(ff_dir.is_dir())
            self.assertEqual(sorted(p.name for p in out.iterdir()), sorted([cr.name, ff_dir.name, tb.name]))

    def test_rejects_differing_shared_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            git_repo = root / "git-repo"
            self._init_git_addons_repo(git_repo)
            (git_repo / "thunderbird-asone" / "pairing.js").write_text("// zmiana\n", encoding="utf-8")
            git(git_repo, "add", "thunderbird-asone/pairing.js")
            git(git_repo, "commit", "-m", "drift")

            with self.assertRaises(ValueError):
                spakuj.package_all(git_repo, root / "out-git")

            plain_repo = root / "plain-repo"
            shutil.copytree(REPO / "chrome-asone", plain_repo / "chrome-asone")
            shutil.copytree(REPO / "thunderbird-asone", plain_repo / "thunderbird-asone")
            (plain_repo / "thunderbird-asone" / "pairing.js").write_text("// zmiana\n", encoding="utf-8")

            with self.assertRaises(ValueError):
                spakuj.package_all(plain_repo, root / "out-plain", only_thunderbird=True)

    def test_requires_clean_committed_head_and_exact_allowlist(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            plain_repo = root / "plain"
            shutil.copytree(REPO / "chrome-asone", plain_repo / "chrome-asone")
            shutil.copytree(REPO / "thunderbird-asone", plain_repo / "thunderbird-asone")

            # Budowa sklepowych paczek bez .git jest odrzucana; tryb samego Thunderbirda działa na czystej kopii.
            with self.assertRaises(ValueError):
                spakuj.package_all(plain_repo, root / "out-store-plain")
            tb_only = spakuj.package_all(plain_repo, root / "out-tb-plain", only_thunderbird=True)
            self.assertEqual([p.name for p in tb_only], ["asone-thunderbird-0.1.0.xpi"])

            # Nadmiarowy plik w kopii bez .git także przerywa pakowanie.
            (plain_repo / "thunderbird-asone" / "nadmiarowy.js").write_text("// extra\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                spakuj.package_all(plain_repo, root / "out-tb-extra", only_thunderbird=True)

            git_repo = root / "git"
            self._init_git_addons_repo(git_repo)

            # Niezatwierdzona zmiana w katalogu roboczym przerywa pakowanie.
            bg = git_repo / "chrome-asone" / "background.js"
            orig_bg = bg.read_text(encoding="utf-8")
            bg.write_text(orig_bg + "\n// robocza zmiana\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                spakuj.package_all(git_repo, root / "out-dirty")
            bg.write_text(orig_bg, encoding="utf-8")

            # Zmiana dodana wyłącznie do indeksu (staged) także przerywa pakowanie.
            extra = git_repo / "chrome-asone" / "nadmiarowy.js"
            extra.write_text("// extra\n", encoding="utf-8")
            git(git_repo, "add", "chrome-asone/nadmiarowy.js")
            with self.assertRaises(ValueError):
                spakuj.package_all(git_repo, root / "out-staged")

            # Nadmiarowy plik zatwierdzony w HEAD zostaje odrzucony przez ścisłą listę plików.
            git(git_repo, "commit", "-m", "add extra")
            with self.assertRaises(ValueError):
                spakuj.package_all(git_repo, root / "out-extra-head")

    def test_rejects_shared_file_present_on_disk_but_missing_from_git_head(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            git_repo = root / "git"
            self._init_git_addons_repo(git_repo)

            # Usuwamy plik z indeksu i HEAD, pozostawiając identyczną kopię na dysku.
            git(git_repo, "rm", "--cached", "thunderbird-asone/options.js")
            git(git_repo, "commit", "-m", "untrack options.js")
            self.assertTrue((git_repo / "thunderbird-asone" / "options.js").is_file())

            with self.assertRaises(ValueError):
                spakuj.package_all(git_repo, root / "out-all")

            # Lokalny tryb --tylko-thunderbird pakuje bieżące drzewo robocze (w tym niezatwierdzoną poprawkę),
            # lecz nadal odrzuca brakujący plik współdzielony po usunięciu z dysku.
            popup_js = git_repo / "thunderbird-asone" / "popup.js"
            popup_js.write_text(popup_js.read_text(encoding="utf-8") + "\n// test lokalny\n", encoding="utf-8")
            tb_built = spakuj.package_all(git_repo, root / "out-tb-local", only_thunderbird=True)
            with zipfile.ZipFile(tb_built[0]) as zt:
                self.assertIn(b"// test lokalny", zt.read("popup.js"))

            (git_repo / "thunderbird-asone" / "options.js").unlink()
            with self.assertRaises(ValueError):
                spakuj.package_all(git_repo, root / "out-tb-missing", only_thunderbird=True)

    def test_autocrlf_checkout_produces_identical_lf_archives(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            lf_repo = root / "lf-repo"
            crlf_repo = root / "crlf-repo"
            self._init_git_addons_repo(lf_repo)
            self._init_git_addons_repo(crlf_repo)

            git(crlf_repo, "config", "core.autocrlf", "true")
            for folder in ("chrome-asone", "thunderbird-asone"):
                for path in (crlf_repo / folder).rglob("*"):
                    if path.is_file() and path.suffix in {".js", ".json", ".html", ".css"}:
                        raw = path.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
                        path.write_bytes(raw)

            lf_pkgs = spakuj.package_all(lf_repo, root / "out-lf")
            crlf_pkgs = spakuj.package_all(crlf_repo, root / "out-crlf")
            self.assertEqual([p.name for p in lf_pkgs], [p.name for p in crlf_pkgs])
            for p_lf, p_crlf in zip(lf_pkgs, crlf_pkgs, strict=True):
                self.assertEqual(p_lf.read_bytes(), p_crlf.read_bytes(), f"{p_lf.name} musi pozostać w LF przy autocrlf")

    def test_head_switch_mid_run_and_foreign_file_preserved_on_rollback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            real_oid = spakuj._resolve_head_commit(REPO)
            out_switch = root / "out-switch"
            with mock.patch.object(spakuj, "_resolve_head_commit", side_effect=[real_oid, "deadbeef" * 5]):
                with self.assertRaises(ValueError):
                    spakuj.package_all(REPO, out_switch)
            self.assertEqual(list(out_switch.iterdir()), [])

            out = root / "out-rollback"
            out.mkdir()
            cr = out / "asone-chromium-0.1.0.zip"
            tb = out / "asone-thunderbird-0.1.0.xpi"
            ff_dir = out / "asone-firefox-0.1.0.xpi"
            cr.write_bytes(b"stare-chromium")
            tb.write_bytes(b"stary-thunderbird")
            ff_dir.mkdir()

            orig_replace = os.replace
            injected_foreign = False

            def racing_replace(src_p: str | os.PathLike[str], dst_p: str | os.PathLike[str]) -> None:
                nonlocal injected_foreign
                orig_replace(src_p, dst_p)
                if not injected_foreign and pathlib.Path(dst_p) == cr:
                    injected_foreign = True
                    foreign_tmp = out / "obcy.tmp"
                    foreign_tmp.write_bytes(b"obcy-nowszy-zapis")
                    orig_replace(foreign_tmp, cr)

            with mock.patch.object(spakuj.os, "replace", side_effect=racing_replace):
                with self.assertRaises(IsADirectoryError):
                    spakuj.package_all(REPO, out)

            self.assertTrue(injected_foreign)
            self.assertEqual(cr.read_bytes(), b"obcy-nowszy-zapis")
            self.assertEqual(tb.read_bytes(), b"stary-thunderbird")
            self.assertTrue(ff_dir.is_dir())
            self.assertEqual(sorted(p.name for p in out.iterdir()), sorted([cr.name, ff_dir.name, tb.name]))

    def test_backup_unlink_oserror_keeps_published_packages(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp)
            cr = out / "asone-chromium-0.1.0.zip"
            ff = out / "asone-firefox-0.1.0.xpi"
            tb = out / "asone-thunderbird-0.1.0.xpi"
            cr.write_bytes(b"stare-chromium")
            ff.write_bytes(b"stary-firefox")
            tb.write_bytes(b"stary-thunderbird")

            orig_unlink = pathlib.Path.unlink
            bak_calls = 0

            def flaky_unlink(path_self: pathlib.Path, missing_ok: bool = False) -> None:
                nonlocal bak_calls
                if path_self.name.startswith(".asone-bak-"):
                    bak_calls += 1
                    if bak_calls == 2:
                        raise OSError("blokada usuwania kopii")
                orig_unlink(path_self, missing_ok=missing_ok)

            with mock.patch.object(pathlib.Path, "unlink", autospec=True, side_effect=flaky_unlink):
                built = spakuj.package_all(REPO, out)

            self.assertEqual([p.name for p in built], [cr.name, ff.name, tb.name])
            self.assertNotEqual(cr.read_bytes(), b"stare-chromium")
            self.assertNotEqual(ff.read_bytes(), b"stary-firefox")
            self.assertNotEqual(tb.read_bytes(), b"stary-thunderbird")
            for p in built:
                with zipfile.ZipFile(p) as zf:
                    self.assertIn("manifest.json", zf.namelist())


class MockReceiverTests(unittest.TestCase):
    def setUp(self) -> None:
        self.server = odbiornik_testowy.MockReceiverServer(("127.0.0.1", 0), quiet=True)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def _req(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        token: str | None = None,
        origin: str | None = "chrome-extension://abcdefghijklmnop",
    ) -> tuple[int, dict]:
        headers: dict[str, str] = {}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
            headers["Content-Length"] = str(len(data))
        if token is not None:
            headers["X-AsOne-Token"] = token
        if origin is not None:
            headers["Origin"] = origin
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=3) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, (json.loads(raw) if raw else {})
        except urllib.error.HTTPError as err:
            try:
                raw = err.read().decode("utf-8")
                return err.code, (json.loads(raw) if raw else {})
            finally:
                err.close()

    def test_pair_health_and_open_flow(self) -> None:
        status, _ = self._req("GET", "/health", token=None)
        self.assertEqual(status, 403)

        status, paired = self._req(
            "POST",
            "/pair",
            body={"browser": "Firefox", "addon": "AsOne", "version": "0.1.0"},
            origin="moz-extension://11111111-2222-3333-4444-555555555555",
        )
        self.assertEqual(status, 200)
        self.assertTrue(paired["ok"])
        token = paired["token"]

        status, health = self._req("GET", "/health", token=token, origin=None)
        self.assertEqual(status, 200)
        self.assertEqual(health["receiver"], "asone")

        status, _ = self._req("POST", "/open", body={"name": "Kubek"}, token="zly-token")
        self.assertEqual(status, 403)

        status, opened = self._req(
            "POST",
            "/open",
            body={
                "name": "Kubek ASONE",
                "images": [{"filename": "1.png", "data_base64": base64.b64encode(PNG_1X1).decode("ascii")}],
            },
            token=token,
        )
        self.assertEqual(status, 200)
        self.assertEqual(opened["count"], 1)
        self.assertEqual(opened["name"], "Kubek ASONE")

    def test_open_checks_token_before_body_and_blocks_default_port(self) -> None:
        status_no_len, _ = self._req("POST", "/open", body=None, token=None)
        self.assertEqual(status_no_len, 403)

        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/open",
            data=b"not-json-at-all",
            headers={
                "Origin": "chrome-extension://abcdefghijklmnop",
                "Content-Type": "application/json",
                "Content-Length": "14",
            },
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req, timeout=3)
        self.assertEqual(ctx.exception.code, 403)
        ctx.exception.close()

        with self.assertRaises(ValueError):
            odbiornik_testowy.bind_non_default_server(odbiornik_testowy.ASONE_DEFAULT_PORT)

        srv = odbiornik_testowy.bind_non_default_server(0, quiet=True)
        try:
            self.assertNotEqual(srv.server_address[1], odbiornik_testowy.ASONE_DEFAULT_PORT)
        finally:
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
