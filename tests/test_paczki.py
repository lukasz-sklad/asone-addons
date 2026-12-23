"""Testy budowania powtarzalnych paczek dla sklepów oraz odbiornika testowego."""

from __future__ import annotations

import base64
import errno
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


def git_blob(repo: pathlib.Path, rev_path: str) -> bytes:
    res = subprocess.run(
        ["git", "-C", str(repo), "show", f"HEAD:{rev_path}"],
        capture_output=True,
        check=True,
        env=spakuj.clean_git_env(),
    )
    return res.stdout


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
        for folder in ("chrome-asone", "thunderbird-asone"):
            for path in (repo / folder).rglob("*"):
                if path.is_file() and path.suffix in {".js", ".json", ".html", ".css"}:
                    path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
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
            version = json.loads((REPO / "chrome-asone" / "manifest.json").read_text(encoding="utf-8"))["version"]
            tb_version = json.loads((REPO / "thunderbird-asone" / "manifest.json").read_text(encoding="utf-8"))["version"]
            expected = [
                f"asone-chromium-{version}.zip",
                f"asone-firefox-{version}.xpi",
                f"asone-thunderbird-{tb_version}.xpi",
            ]
            self.assertEqual(names1, expected)
            self.assertEqual(names2, expected)

            head_oid = spakuj._resolve_head_commit(REPO)
            self.assertEqual(paths1[0].parent.parent, out1.resolve())
            self.assertTrue(paths1[0].parent.name.startswith(f"wydanie-{head_oid[:12]}-"))

            for p1, p2 in zip(paths1, paths2, strict=True):
                self.assertTrue(p1.is_file())
                self.assertEqual(p1.read_bytes(), p2.read_bytes(), f"{p1.name} musi być powtarzalne co do bajtu")

            chromium_zip, firefox_xpi, thunderbird_xpi = paths1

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
                    src_bytes = git_blob(REPO, f"chrome-asone/{name}")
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
                expected_tb_manifest = (
                    json.dumps(
                        json.loads(git_blob(REPO, "thunderbird-asone/manifest.json").decode("utf-8")),
                        indent=2,
                        ensure_ascii=False,
                    )
                    + "\n"
                ).encode("utf-8")
                self.assertEqual(zt.read("manifest.json"), expected_tb_manifest)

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
                    self.assertEqual(zt.read(rel), git_blob(REPO, f"chrome-asone/{rel}"))

    def test_separate_run_dirs_and_ctrl_c_cleanup(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp)
            first = spakuj.package_all(REPO, out)
            second = spakuj.package_all(REPO, out)
            self.assertNotEqual(first[0].parent, second[0].parent)
            for p1, p2 in zip(first, second, strict=True):
                self.assertTrue(p1.is_file())
                self.assertTrue(p2.is_file())
                self.assertEqual(p1.read_bytes(), p2.read_bytes())

            orig_write = spakuj.write_deterministic_zip
            calls = 0

            def interrupt_second(*args, **kwargs):
                nonlocal calls
                calls += 1
                if calls == 2:
                    raise KeyboardInterrupt()
                return orig_write(*args, **kwargs)

            with mock.patch.object(spakuj, "write_deterministic_zip", side_effect=interrupt_second):
                with self.assertRaises(KeyboardInterrupt):
                    spakuj.package_all(REPO, out)

            self.assertEqual(set(out.iterdir()), {first[0].parent, second[0].parent})
            for p in first + second:
                self.assertTrue(p.is_file())

            # Błąd sprzątania katalogu roboczego nie zostawia katalogu wydanie-* i zgłasza ścieżkę roboczą.
            out_fail_clean = pathlib.Path(tmp) / "fail-clean"
            calls_clean = 0

            def fail_second_write(*args, **kwargs):
                nonlocal calls_clean
                calls_clean += 1
                if calls_clean == 2:
                    raise OSError("błąd zapisu")
                return orig_write(*args, **kwargs)

            with (
                mock.patch.object(spakuj, "write_deterministic_zip", side_effect=fail_second_write),
                mock.patch.object(spakuj.shutil, "rmtree", side_effect=OSError("odmowa usunięcia")),
            ):
                with self.assertRaises(OSError) as ctx:
                    spakuj.package_all(REPO, out_fail_clean)

            leftovers = [p.name for p in out_fail_clean.iterdir()]
            self.assertEqual(len(leftovers), 1)
            self.assertTrue(leftovers[0].startswith(".robocze-"))
            self.assertFalse(any(name.startswith("wydanie-") for name in leftovers))
            if hasattr(ctx.exception, "__notes__"):
                self.assertIn("Nie udało się usunąć katalogu roboczego", "\n".join(ctx.exception.__notes__))

            # Walidacja wersji Chromium odrzuca nieprawidłowe formaty przed utworzeniem katalogu roboczego.
            self.assertEqual(spakuj.validate_chromium_version("0.1.0"), "0.1.0")
            self.assertEqual(spakuj.validate_chromium_version("1.2.3.4"), "1.2.3.4")
            for bad_ver in ("0.1.0-beta1", "01.1.0", "1.2.3.4.5", "0.70000.0"):
                with self.assertRaises(ValueError):
                    spakuj.validate_chromium_version(bad_ver)

            bad_ver_repo = pathlib.Path(tmp) / "bad-ver-repo"
            self._init_git_addons_repo(bad_ver_repo)
            manifest_path = bad_ver_repo / "chrome-asone" / "manifest.json"
            manifest_data = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest_data["version"] = "0.1.0-beta1"
            manifest_path.write_text(json.dumps(manifest_data, indent=2) + "\n", encoding="utf-8")
            git(bad_ver_repo, "add", "chrome-asone/manifest.json")
            git(bad_ver_repo, "commit", "-m", "bad version")
            out_bad_ver = pathlib.Path(tmp) / "out-bad-ver"
            with self.assertRaises(ValueError):
                spakuj.package_all(bad_ver_repo, out_bad_ver)
            self.assertFalse(out_bad_ver.exists())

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

    def test_excludes_untracked_files_and_isolates_git_index(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            repo = root / "repo"
            self._init_git_addons_repo(repo)
            # Odziedziczony GIT_INDEX_FILE nie może zostać naruszony przez pomocnika `git` ani pakowarkę.
            fake_index = root / "external.index"
            fake_index.write_bytes(b"zewnetrzny-indeks")
            prev_idx = os.environ.get("GIT_INDEX_FILE")
            os.environ["GIT_INDEX_FILE"] = str(fake_index)
            try:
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

    def test_rejects_symlinks_without_leaving_release_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            repo = root / "repo"
            self._init_git_addons_repo(repo)

            outside = root / "outside.txt"
            outside.write_text("outside", encoding="utf-8")
            tb_extra = repo / "thunderbird-asone" / "link.js"
            try:
                os.symlink(outside, tb_extra)
            except OSError as err:
                if (
                    isinstance(err, PermissionError)
                    or getattr(err, "winerror", None) == 1314
                    or err.errno in (errno.EPERM, errno.EACCES)
                ):
                    self.skipTest(f"Brak uprawnień do tworzenia dowiązań symbolicznych: {err}")
                raise

            git(repo, "add", "thunderbird-asone/link.js")
            out_staged = root / "out-staged"
            with self.assertRaises(ValueError):
                spakuj.package_all(repo, out_staged)
            self.assertFalse(out_staged.exists())

            git(repo, "commit", "-m", "symlink")
            out_committed = root / "out-committed"
            with self.assertRaises(ValueError):
                spakuj.package_all(repo, out_committed)
            self.assertFalse(out_committed.exists())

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

    def test_requires_clean_committed_head_and_exact_allowlist(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            plain_repo = root / "plain"
            shutil.copytree(REPO / "chrome-asone", plain_repo / "chrome-asone")
            shutil.copytree(REPO / "thunderbird-asone", plain_repo / "thunderbird-asone")

            # Budowa paczek sklepowych bez .git jest odrzucana.
            with self.assertRaises(ValueError):
                spakuj.package_all(plain_repo, root / "out-store-plain")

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

            # Brak pliku wskazanego w HTML zostaje odrzucony przy kontroli odwołań.
            broken_repo = root / "broken-html"
            self._init_git_addons_repo(broken_repo)
            popup_html = broken_repo / "thunderbird-asone" / "popup.html"
            popup_html.write_text(
                popup_html.read_text(encoding="utf-8").replace("</body>", '<script src="brakujacy.js"></script></body>'),
                encoding="utf-8",
            )
            git(broken_repo, "add", "thunderbird-asone/popup.html")
            git(broken_repo, "commit", "-m", "broken html ref")
            with self.assertRaises(ValueError):
                spakuj.package_all(broken_repo, root / "out-broken-html")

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

    def test_real_head_switch_mid_run_uses_pinned_commit_and_aborts_publish(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            switch_repo = root / "switch-repo"
            self._init_git_addons_repo(switch_repo)
            commit1 = spakuj._resolve_head_commit(switch_repo)

            git(switch_repo, "checkout", "-b", "other")
            tb_popup = switch_repo / "thunderbird-asone" / "popup.js"
            tb_popup.write_text(tb_popup.read_text(encoding="utf-8") + "\n// drugi commit\n", encoding="utf-8")
            git(switch_repo, "add", "thunderbird-asone/popup.js")
            git(switch_repo, "commit", "-m", "second")
            commit2 = spakuj._resolve_head_commit(switch_repo)
            git(switch_repo, "checkout", "-")

            orig_collect = spakuj.collect_git_commit_entries
            seen_oids: list[str] = []

            def tracking_collect(repo_p: pathlib.Path, src_p: pathlib.Path, commit_oid: str) -> list[tuple[str, bytes]]:
                seen_oids.append(commit_oid)
                res = orig_collect(repo_p, src_p, commit_oid)
                if len(seen_oids) == 1:
                    git(switch_repo, "update-ref", "HEAD", commit2)
                return res

            out_switch = root / "out-switch"
            with mock.patch.object(spakuj, "collect_git_commit_entries", side_effect=tracking_collect):
                with self.assertRaisesRegex(ValueError, "Rewizja HEAD zmieniła się"):
                    spakuj.package_all(switch_repo, out_switch)

            self.assertEqual(seen_oids, [commit1, commit1])
            self.assertEqual(list(out_switch.iterdir()), [])


class MockReceiverTests(unittest.TestCase):
    def setUp(self) -> None:
        self.server = odbiornik_testowy.bind_non_default_server(0, quiet=True)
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
