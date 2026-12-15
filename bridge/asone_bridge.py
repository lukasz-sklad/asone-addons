#!/usr/bin/env python3
"""Lokalny mostek HTTP/JSON (czysty stdlib) między dodatkami przeglądarki a AsOne.

Działa po localhost (127.0.0.1) z losowym tokenem `X-AsOne-Token` i kontrolą nagłówka `Origin`,
dzięki czemu obsługuje także Chrome i Brave uruchomione w sandboxie Flatpak na SteamOS.
"""

from __future__ import annotations

import base64
import binascii
import hmac
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import errno
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

DEFAULT_PORT = 47321
MAX_CONTENT_BYTES = 128 * 1024 * 1024
MAX_IMAGES = 100

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".avif", ".tif", ".tiff", ".bmp", ".gif"}
DATA_URL_PREFIX_RE = re.compile(r"^data:image/[a-zA-Z0-9.+-]+;base64,", re.IGNORECASE)
# Adres dodatku przeglądarki w nagłówku Origin – jak w AsOne: Chrome i pochodne (litery i cyfry) albo Firefox
# (UUID losowany przy instalacji dodatku).
EXTENSION_ORIGIN_RE = re.compile(
    r"chrome-extension://[A-Za-z0-9]{1,64}|moz-extension://[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
)


def is_extension_origin(origin: str | None) -> bool:
    return bool(origin) and EXTENSION_ORIGIN_RE.fullmatch(origin) is not None


def default_config_path() -> Path:
    env_path = os.environ.get("ASONE_BRIDGE_CONFIG")
    if env_path:
        return Path(env_path).expanduser()
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() if xdg else Path.home() / ".config"
    return base / "asone-bridge" / "config.json"


def default_downloads_dir() -> Path:
    xdg_dl = os.environ.get("XDG_DOWNLOAD_DIR")
    base = Path(xdg_dl).expanduser() if xdg_dl else Path.home() / "Downloads"
    return base / "AsOne"


def resolve_asone_bin(config_bin: str | None = None) -> str | None:
    """Znajduje binarkę `asone` (bez hardcodowania ścieżek bez sprawdzania istnienia)."""
    candidates: list[str | Path] = []
    env_bin = os.environ.get("ASONE_BIN")
    if env_bin:
        candidates.append(Path(env_bin).expanduser())
    if config_bin:
        candidates.append(Path(config_bin).expanduser())
    which_bin = shutil.which("asone")
    if which_bin:
        candidates.append(Path(which_bin))
    candidates.extend([
        Path.home() / "bin" / "asone",
        Path.home() / ".local" / "bin" / "asone",
        Path("/usr/bin/asone"),
        Path("/usr/local/bin/asone"),
    ])
    for cand in candidates:
        p = Path(cand)
        if p.is_file() and os.access(p, os.X_OK):
            return str(p)
    return None


@dataclass
class BridgeConfig:
    port: int
    token: str
    downloads_dir: Path
    asone_bin: str | None

    @classmethod
    def load(cls, path: Path | None = None) -> "BridgeConfig":
        cfg_path = path or default_config_path()
        raw = json.loads(cfg_path.read_text(encoding="utf-8"))
        token = str(raw.get("token", "")).strip()
        if not token:
            raise ValueError(f"Brak tokenu w pliku konfiguracji: {cfg_path}")
        port = int(raw.get("port", DEFAULT_PORT))
        if not (1 <= port <= 65535):
            raise ValueError(f"Nieprawidłowy port: {port}")
        dl = Path(raw["downloads_dir"]).expanduser() if raw.get("downloads_dir") else default_downloads_dir()
        cfg_bin = str(raw["asone_bin"]).strip() if raw.get("asone_bin") else None
        return cls(port=port, token=token, downloads_dir=dl, asone_bin=cfg_bin)


def normalize_name(raw: str) -> str:
    return " ".join(raw.split())


def is_avif(data: bytes) -> bool:
    """AVIF jak w AsOne (`is_avif`): pudełko `ftyp` z marką `avif` albo `avis` – główną albo zgodną (np. `mif1`
    z `avif` wśród zgodnych). Tak samo rozpoznaje go dodatek do Thunderbirda."""
    if len(data) < 16 or data[4:8] != b"ftyp":
        return False
    avif = (b"avif", b"avis")
    if data[8:12] in avif:
        return True
    size = min(max(int.from_bytes(data[:4], "big"), 16), len(data))
    return any(data[at : at + 4] in avif for at in range(16, size - 3, 4))


def detect_image_extension(data: bytes) -> str | None:
    """Rozpoznaje wspierane formaty po sygnaturze binarnej (magic bytes)."""
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if is_avif(data):
        return ".avif"
    if len(data) >= 6 and data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if len(data) >= 4 and data[:4] in (b"II*\x00", b"MM\x00*"):
        return ".tiff"
    if len(data) >= 2 and data[:2] == b"BM":
        return ".bmp"
    return None


def truncate_utf8(text: str, max_bytes: int) -> str:
    """Skraca napis do maksymalnie `max_bytes` bajtów UTF-8 bez przecinania znaków."""
    encoded = text.encode("utf-8")
    if len(encoded) <= max_bytes:
        return text
    return encoded[:max_bytes].decode("utf-8", errors="ignore").rstrip(" .-")


def safe_folder_slug(name: str | None) -> str:
    if not name:
        return "inbox"
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", normalize_name(name))
    cleaned = re.sub(r"[\s-]+", "-", cleaned).strip(" .-")
    cleaned = truncate_utf8(cleaned, 120)
    if not cleaned or cleaned in (".", ".."):
        return "inbox"
    return cleaned


def safe_filename(raw_name: str | None, detected_ext: str) -> str:
    """Zwraca bezpieczną nazwę pliku bez komponentów ścieżki i z pewnym rozszerzeniem."""
    leaf = ""
    if raw_name:
        parts = [p for p in re.split(r"[\\/]+", raw_name.strip()) if p and p not in (".", "..")]
        if parts:
            leaf = parts[-1]
    leaf = re.sub(r'[\x00-\x1f<>:"/\\|?*]+', "-", leaf).strip(" .-")

    stem, ext = os.path.splitext(leaf)
    stem = re.sub(r"\s+", "-", stem).strip(" .-")
    stem = truncate_utf8(stem, 180)
    if not stem or stem in (".", ".."):
        stem = "image"

    ext_lower = ext.lower()
    if ext_lower not in IMAGE_EXTENSIONS:
        ext_lower = detected_ext
    return f"{stem}{ext_lower}"


def write_unique_atomic(
    folder: Path,
    filename: str,
    data: bytes,
    lock: threading.Lock,
    base_dir: Path,
) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".asone-tmp-", dir=str(folder))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        stem, ext = os.path.splitext(filename)
        with lock:
            counter = 1
            while True:
                candidate_name = filename if counter == 1 else f"{stem}-{counter}{ext}"
                dest = (folder / candidate_name).resolve()
                if not dest.is_relative_to(base_dir):
                    raise ValueError("Nieprawidłowa ścieżka pliku")
                try:
                    os.link(tmp_path, dest)
                    tmp_path.unlink(missing_ok=True)
                    return dest
                except FileExistsError:
                    counter += 1
                except OSError as exc:
                    if exc.errno not in (errno.EXDEV, errno.EPERM, errno.ENOTSUP, errno.EOPNOTSUPP):
                        raise
                    while dest.exists():
                        counter += 1
                        dest = (folder / f"{stem}-{counter}{ext}").resolve()
                        if not dest.is_relative_to(base_dir):
                            raise ValueError("Nieprawidłowa ścieżka pliku")
                    os.replace(tmp_path, dest)
                    return dest
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def remove_files_quietly(paths: list[str]) -> None:
    """Sprząta obrazy zapisane przed błędem. Plik, którego nie da się usunąć (np. katalog bez prawa
    zapisu), nie przerywa sprzątania reszty ani odpowiedzi JSON z pierwotnym błędem."""
    for p in paths:
        try:
            Path(p).unlink(missing_ok=True)
        except OSError:
            pass


def default_spawn(cmd: list[str]) -> None:
    subprocess.Popen(
        cmd,
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


class AsOneBridgeServer(ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        config: BridgeConfig,
        spawner: Callable[[list[str]], None] = default_spawn,
    ) -> None:
        self.config = config
        self.spawner = spawner
        self.write_lock = threading.Lock()
        super().__init__(server_address, BridgeRequestHandler)


class BridgeRequestHandler(BaseHTTPRequestHandler):
    server: AsOneBridgeServer
    # Limit czasu każdej operacji na gnieździe: niedokończone połączenie (także bez tokenu)
    # nie zajmuje wątku mostka w nieskończoność.
    timeout = 30

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _allowed_origin(self) -> tuple[bool, str | None]:
        origin = self.headers.get("Origin")
        if is_extension_origin(origin):
            return True, origin
        return False, origin

    def _send_cors_headers(self, origin: str | None) -> None:
        if is_extension_origin(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _send_json(self, status: int, payload: dict[str, Any], origin: str | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers(origin)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self, origin: str | None) -> bool:
        provided = self.headers.get("X-AsOne-Token", "")
        if not provided or not hmac.compare_digest(provided.encode("utf-8"), self.server.config.token.encode("utf-8")):
            self._send_json(403, {"ok": False, "error": "Brak lub nieprawidłowy token X-AsOne-Token"}, origin)
            return False
        return True

    def do_OPTIONS(self) -> None:
        origin = self.headers.get("Origin")
        if not is_extension_origin(origin):
            self._send_json(403, {"ok": False, "error": "Niedozwolony nagłówek Origin"})
            return
        self.send_response(204)
        self._send_cors_headers(origin)
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-AsOne-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_GET(self) -> None:
        # Chrome i Brave nie dodają nagłówka Origin do GET z workera rozszerzenia, które ma
        # host_permissions do mostka (test połączenia w Opcjach). Dla GET brak nagłówka jest więc
        # dozwolony – dostęp i tak wymaga tokenu – a obca strona (Origin http(s)://…) dostaje 403.
        # POST /open nadal wymaga Origin dodatku (chrome-extension://… albo moz-extension://…).
        origin = self.headers.get("Origin")
        if origin is not None and not is_extension_origin(origin):
            self._send_json(403, {"ok": False, "error": "Niedozwolony nagłówek Origin"})
            return
        if not self._check_auth(origin):
            return
        if self.path != "/health":
            self._send_json(404, {"ok": False, "error": "Nieznany endpoint"}, origin)
            return
        resolved = resolve_asone_bin(self.server.config.asone_bin)
        self._send_json(
            200,
            {
                "ok": True,
                "asone_found": resolved is not None,
                "asone_bin": resolved,
            },
            origin,
        )

    def do_POST(self) -> None:
        allowed, origin = self._allowed_origin()
        if not allowed:
            self._send_json(403, {"ok": False, "error": "Niedozwolony nagłówek Origin"})
            return
        if not self._check_auth(origin):
            return
        if self.path != "/open":
            self._send_json(404, {"ok": False, "error": "Nieznany endpoint"}, origin)
            return

        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            self._send_json(411, {"ok": False, "error": "Wymagany nagłówek Content-Length"}, origin)
            return
        try:
            length = int(raw_len)
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Nieprawidłowy Content-Length"}, origin)
            return
        if length < 0 or length > MAX_CONTENT_BYTES:
            self._send_json(413, {"ok": False, "error": "Przekroczono limit rozmiaru żądania (128 MiB)"}, origin)
            return

        raw_body = self.rfile.read(length)
        try:
            data = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json(400, {"ok": False, "error": f"Nieprawidłowy JSON: {exc}"}, origin)
            return
        if not isinstance(data, dict):
            self._send_json(400, {"ok": False, "error": "Oczekiwano obiektu JSON"}, origin)
            return

        raw_name = data.get("name")
        if raw_name is not None and not isinstance(raw_name, str):
            self._send_json(400, {"ok": False, "error": "Pole 'name' musi być napisem"}, origin)
            return
        clean_name = normalize_name(raw_name) if raw_name else ""

        images = data.get("images")
        if images is None:
            images = []
        if not isinstance(images, list):
            self._send_json(400, {"ok": False, "error": "Pole 'images' musi być listą"}, origin)
            return
        if len(images) > MAX_IMAGES:
            self._send_json(400, {"ok": False, "error": f"Zbyt wiele obrazów naraz (maks. {MAX_IMAGES})"}, origin)
            return
        if not clean_name and not images:
            self._send_json(400, {"ok": False, "error": "Podaj nazwę produktu lub co najmniej jeden obraz"}, origin)
            return

        decoded_images: list[tuple[str, bytes]] = []
        for idx, item in enumerate(images):
            if not isinstance(item, dict):
                self._send_json(400, {"ok": False, "error": f"Obraz #{idx + 1}: oczekiwano obiektu"}, origin)
                return
            filename_raw = item.get("filename")
            b64_raw = item.get("data_base64")
            if filename_raw is not None and not isinstance(filename_raw, str):
                self._send_json(400, {"ok": False, "error": f"Obraz #{idx + 1}: nieprawidłowa nazwa pliku"}, origin)
                return
            if not isinstance(b64_raw, str) or not b64_raw.strip():
                self._send_json(400, {"ok": False, "error": f"Obraz #{idx + 1}: brak pola data_base64"}, origin)
                return
            b64_clean = DATA_URL_PREFIX_RE.sub("", b64_raw.strip())
            try:
                raw_bytes = base64.b64decode(b64_clean, validate=True)
            except (binascii.Error, ValueError):
                self._send_json(400, {"ok": False, "error": f"Obraz #{idx + 1}: nieprawidłowe kodowanie base64"}, origin)
                return
            ext = detect_image_extension(raw_bytes)
            if ext is None:
                self._send_json(400, {"ok": False, "error": f"Obraz #{idx + 1}: nieobsługiwany lub uszkodzony format obrazu"}, origin)
                return
            decoded_images.append((safe_filename(filename_raw, ext), raw_bytes))

        asone_bin = resolve_asone_bin(self.server.config.asone_bin)
        if not asone_bin:
            self._send_json(500, {"ok": False, "error": "Nie znaleziono wykonywalnego pliku AsOne (`asone`)"}, origin)
            return

        saved_paths: list[str] = []
        if decoded_images:
            try:
                base_dir = self.server.config.downloads_dir.expanduser().resolve()
                base_dir.mkdir(parents=True, exist_ok=True)
                target_dir = (base_dir / safe_folder_slug(clean_name)).resolve()
                if not target_dir.is_relative_to(base_dir):
                    self._send_json(400, {"ok": False, "error": "Nieprawidłowy katalog docelowy"}, origin)
                    return
                for fname, img_bytes in decoded_images:
                    dest = write_unique_atomic(
                        target_dir,
                        fname,
                        img_bytes,
                        self.server.write_lock,
                        base_dir,
                    )
                    saved_paths.append(str(dest))
            except ValueError:
                remove_files_quietly(saved_paths)
                self._send_json(400, {"ok": False, "error": "Nieprawidłowa ścieżka pliku"}, origin)
                return
            except OSError as exc:
                remove_files_quietly(saved_paths)
                self._send_json(500, {"ok": False, "error": f"Nie udało się zapisać obrazów: {exc}"}, origin)
                return

        cmd = [asone_bin]
        if clean_name:
            cmd.extend(["--name", clean_name])
        if saved_paths:
            cmd.append("--")
            cmd.extend(saved_paths)

        try:
            self.server.spawner(cmd)
        except OSError as exc:
            # AsOne nie wystartował, więc nikt nie dostał tych ścieżek – usuwamy zapisane pliki.
            remove_files_quietly(saved_paths)
            self._send_json(500, {"ok": False, "error": f"Nie udało się uruchomić AsOne: {exc}"}, origin)
            return

        self._send_json(
            200,
            {
                "ok": True,
                "name": clean_name or None,
                "saved": saved_paths,
                "count": len(saved_paths),
            },
            origin,
        )


def main() -> None:
    cfg = BridgeConfig.load()
    server = AsOneBridgeServer(("127.0.0.1", cfg.port), cfg)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
