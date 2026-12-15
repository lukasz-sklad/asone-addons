#!/usr/bin/env python3
import base64
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import asone_bridge  # noqa: E402

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


class BridgeTests(unittest.TestCase):
    def setUp(self) -> None:
        prev_asone_bin = os.environ.pop("ASONE_BIN", None)
        self.addCleanup(
            lambda: os.environ.__setitem__("ASONE_BIN", prev_asone_bin)
            if prev_asone_bin is not None
            else os.environ.pop("ASONE_BIN", None)
        )
        self.tmp = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmp.name)
        self.downloads = self.tmp_path / "downloads"
        self.fake_asone = self.tmp_path / "asone"
        self.fake_asone.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        self.fake_asone.chmod(0o755)
        self.calls: list[list[str]] = []

        cfg = asone_bridge.BridgeConfig(
            port=0,
            token="test-secret-token",
            downloads_dir=self.downloads,
            asone_bin=str(self.fake_asone),
        )
        self.server = asone_bridge.AsOneBridgeServer(("127.0.0.1", 0), cfg, spawner=self.calls.append)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.tmp.cleanup()

    def _req(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        token: str | None = "test-secret-token",
        origin: str | None = "chrome-extension://abcdefghijklmnop",
    ) -> tuple[int, dict, dict[str, str]]:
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
                return resp.status, (json.loads(raw) if raw else {}), dict(resp.headers)
        except urllib.error.HTTPError as err:
            try:
                raw = err.read().decode("utf-8")
                return err.code, (json.loads(raw) if raw else {}), dict(err.headers)
            finally:
                err.close()

    def test_auth_and_origin_enforcement(self) -> None:
        status, _, _ = self._req("GET", "/health", token=None)
        self.assertEqual(status, 403)
        status, _, _ = self._req("GET", "/health", token="wrong")
        self.assertEqual(status, 403)
        status, _, _ = self._req("GET", "/health", origin="https://evil.example")
        self.assertEqual(status, 403)
        status, _, _ = self._req("OPTIONS", "/open", origin="https://evil.example")
        self.assertEqual(status, 403)

        status, _, headers = self._req("OPTIONS", "/open", token=None, origin="chrome-extension://xyz")
        self.assertEqual(status, 204)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "chrome-extension://xyz")

        # Firefox: moz-extension://<uuid>; inne zapisy adresu dodatku – 403.
        firefox = "moz-extension://1b2c3d4e-5f60-4a1b-8c2d-3e4f5a6b7c8d"
        status, _, headers = self._req("OPTIONS", "/open", token=None, origin=firefox)
        self.assertEqual(status, 204)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), firefox)
        status, payload, _ = self._req("GET", "/health", origin=firefox)
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        for bad in ("moz-extension://abc", "moz-extension://1B2C3D4E-5F60-4A1B-8C2D-3E4F5A6B7C8D", "chrome-extension://a/b"):
            status, _, _ = self._req("OPTIONS", "/open", token=None, origin=bad)
            self.assertEqual(status, 403, bad)

        status, payload, _ = self._req("GET", "/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["asone_found"])

    def test_missing_origin_rejected_for_post_and_options(self) -> None:
        for method, path in (("POST", "/open"), ("OPTIONS", "/open")):
            status, payload, _ = self._req(
                method,
                path,
                body={"name": "Test"} if method == "POST" else None,
                origin=None,
            )
            self.assertEqual(status, 403)
            self.assertFalse(payload["ok"])
        self.assertEqual(self.calls, [])

    def test_health_without_origin_needs_token(self) -> None:
        # Chrome nie wysyła Origin przy GET z workera rozszerzenia z host_permissions.
        status, payload, _ = self._req("GET", "/health", origin=None)
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        status, payload, _ = self._req("GET", "/health", origin=None, token=None)
        self.assertEqual(status, 403)
        status, payload, _ = self._req("GET", "/health", origin=None, token="wrong")
        self.assertEqual(status, 403)

    def test_spawn_failure_removes_saved_images(self) -> None:
        def failing_spawner(cmd: list[str]) -> None:
            raise OSError("brak pliku")

        self.server.spawner = failing_spawner
        status, payload, _ = self._req(
            "POST",
            "/open",
            body={
                "name": "Spawn",
                "images": [
                    {
                        "filename": "img.png",
                        "data_base64": base64.b64encode(PNG_1X1).decode("ascii"),
                    }
                ],
            },
        )
        self.assertEqual(status, 500)
        self.assertFalse(payload["ok"])
        leftovers = [p for p in self.downloads.rglob("*") if p.is_file()]
        self.assertEqual(leftovers, [])

    @unittest.skipIf(hasattr(os, "geteuid") and os.geteuid() == 0, "root usuwa pliki mimo braku prawa zapisu")
    def test_spawn_failure_with_undeletable_files_still_returns_json(self) -> None:
        target_dir = self.downloads / "Spawn"

        def failing_spawner(cmd: list[str]) -> None:
            target_dir.chmod(0o500)  # zapisane obrazy nie dadzą się usunąć
            raise OSError("brak pliku")

        self.addCleanup(lambda: target_dir.chmod(0o700) if target_dir.exists() else None)
        self.server.spawner = failing_spawner
        status, payload, _ = self._req(
            "POST",
            "/open",
            body={
                "name": "Spawn",
                "images": [
                    {"filename": f"img{i}.png", "data_base64": base64.b64encode(PNG_1X1).decode("ascii")}
                    for i in range(2)
                ],
            },
        )
        self.assertEqual(status, 500)
        self.assertFalse(payload["ok"])
        self.assertIn("Nie udało się uruchomić AsOne", payload["error"])

    def test_utf8_long_filename_and_folder_byte_limit(self) -> None:
        long_utf8 = "żółć-" * 80
        status, payload, _ = self._req(
            "POST",
            "/open",
            body={
                "name": long_utf8,
                "images": [
                    {
                        "filename": f"{long_utf8}.jpg",
                        "data_base64": base64.b64encode(PNG_1X1).decode("ascii"),
                    }
                ],
            },
        )
        self.assertEqual(status, 200)
        saved_path = Path(payload["saved"][0])
        self.assertLessEqual(len(saved_path.parent.name.encode("utf-8")), 120)
        self.assertLessEqual(len(saved_path.name.encode("utf-8")), 200)
        self.assertEqual(saved_path.suffix, ".jpg")
        self.assertTrue(saved_path.exists())

    def test_concurrent_open_does_not_overwrite(self) -> None:
        results: list[tuple[int, dict]] = []
        lock = threading.Lock()
        barrier = threading.Barrier(6)

        def worker(idx: int) -> None:
            payload_bytes = PNG_1X1 + f"-{idx}".encode("ascii")
            barrier.wait(timeout=3)
            status, payload, _ = self._req(
                "POST",
                "/open",
                body={
                    "name": "Concurrent",
                    "images": [
                        {
                            "filename": "photo.png",
                            "data_base64": base64.b64encode(payload_bytes).decode("ascii"),
                        }
                    ],
                },
            )
            with lock:
                results.append((status, payload))

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=5)

        self.assertEqual(len(results), 6)
        saved_files = [Path(payload["saved"][0]) for status, payload in results if status == 200]
        self.assertEqual(len(saved_files), 6)
        self.assertEqual(len(set(saved_files)), 6)
        for path in saved_files:
            self.assertTrue(path.exists())

    def test_write_oserror_returns_json_500_and_cleans_up(self) -> None:
        blocking_file = self.tmp_path / "not-a-directory"
        blocking_file.write_text("x", encoding="utf-8")
        self.server.config.downloads_dir = blocking_file
        status, payload, _ = self._req(
            "POST",
            "/open",
            body={
                "name": "Test",
                "images": [
                    {
                        "filename": "img.png",
                        "data_base64": base64.b64encode(PNG_1X1).decode("ascii"),
                    }
                ],
            },
        )
        self.assertEqual(status, 500)
        self.assertFalse(payload["ok"])
        self.assertEqual(self.calls, [])

    def test_open_name_only(self) -> None:
        status, payload, _ = self._req("POST", "/open", body={"name": "  Nazwa\nMARKA   Model  "})
        self.assertEqual(status, 200)
        self.assertEqual(payload["name"], "Nazwa MARKA Model")
        self.assertEqual(payload["count"], 0)
        self.assertEqual(self.calls, [[str(self.fake_asone), "--name", "Nazwa MARKA Model"]])

    def test_open_name_and_image_with_traversal_protection(self) -> None:
        status, payload, _ = self._req(
            "POST",
            "/open",
            body={
                "name": "Kubek ASONE",
                "images": [
                    {
                        "filename": "../../etc/passwd",
                        "data_base64": base64.b64encode(PNG_1X1).decode("ascii"),
                    }
                ],
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["count"], 1)
        saved_path = Path(payload["saved"][0])
        self.assertTrue(saved_path.is_relative_to(self.downloads.resolve()))
        self.assertEqual(saved_path.name, "passwd.png")
        self.assertEqual(saved_path.read_bytes(), PNG_1X1)
        self.assertEqual(self.calls, [[str(self.fake_asone), "--name", "Kubek ASONE", "--", str(saved_path)]])

    def test_rejects_non_image_magic_bytes(self) -> None:
        status, payload, _ = self._req(
            "POST",
            "/open",
            body={
                "name": "Test",
                "images": [{"filename": "fake.png", "data_base64": base64.b64encode(b"<html>not png</html>").decode("ascii")}],
            },
        )
        self.assertEqual(status, 400)
        self.assertFalse(payload["ok"])
        self.assertEqual(self.calls, [])


class AvifTests(unittest.TestCase):
    """AVIF rozpoznany tak jak w AsOne i w dodatku do Thunderbirda (tests/test_attachments.js)."""

    @staticmethod
    def ftyp(major: bytes, *compatible: bytes, size: int | None = None) -> bytes:
        box_size = 16 + 4 * len(compatible) if size is None else size
        return box_size.to_bytes(4, "big") + b"ftyp" + major + b"\0\0\0\0" + b"".join(compatible)

    def test_marka_glowna_i_zgodna(self) -> None:
        detect = asone_bridge.detect_image_extension
        self.assertEqual(detect(self.ftyp(b"avif", b"mif1")), ".avif")
        self.assertEqual(detect(self.ftyp(b"avis", b"msf1")), ".avif")
        self.assertEqual(detect(self.ftyp(b"mif1", b"mif1", b"miaf", b"avif")), ".avif")
        # Zgodna „avis” i „avif” dalej niż 32. bajt – dawniej odrzucane, choć dodatek je przyjmował.
        self.assertEqual(detect(self.ftyp(b"mif1", b"mif1", b"avis")), ".avif")
        self.assertEqual(detect(self.ftyp(b"mif1", *[b"miaf"] * 20, b"avif")), ".avif")

    def test_bez_marki_avif(self) -> None:
        detect = asone_bridge.detect_image_extension
        self.assertIsNone(detect(self.ftyp(b"mif1", b"mif1", b"heic")), "HEIF bez AVIF")
        self.assertIsNone(detect(self.ftyp(b"heic")), "HEIC")
        # Marka poza pudełkiem ftyp (rozmiar 20) i „avif” w polu wersji (bajty 12–16) się nie liczą.
        self.assertIsNone(detect(self.ftyp(b"mif1", b"heic", b"avif", size=20)))
        self.assertIsNone(detect((16).to_bytes(4, "big") + b"ftypmif1avif"))
        self.assertIsNone(detect(b"\0\0\0\x14ftypavi"), "za krótki")


if __name__ == "__main__":
    unittest.main()
