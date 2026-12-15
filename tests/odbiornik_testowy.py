#!/usr/bin/env python3
"""Samodzielny odbiornik testowy dla recenzentów sklepów (bez instalacji AsOne).

Obsługuje `POST /pair`, `GET /health` oraz `POST /open` na adresie `127.0.0.1`
(domyślnie losowy wolny port różny od produkcyjnego 47321), nie zapisuje plików
na dysku i wypisuje odebrane informacje w konsoli.
"""

from __future__ import annotations

import argparse
import hmac
import json
import secrets
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

ASONE_DEFAULT_PORT = 47321
MAX_PAIR_BYTES = 4 * 1024
MAX_OPEN_BYTES = 128 * 1024 * 1024


def is_extension_origin(origin: str | None) -> bool:
    if not origin:
        return False
    return origin.startswith("chrome-extension://") or origin.startswith("moz-extension://")


class MockReceiverServer(ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(self, server_address: tuple[str, int], *, quiet: bool = False) -> None:
        self.tokens: set[str] = set()
        self.quiet = quiet
        super().__init__(server_address, MockReceiverHandler)


class MockReceiverHandler(BaseHTTPRequestHandler):
    server: MockReceiverServer

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, status: int, payload: dict[str, Any], origin: str | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        if is_extension_origin(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_token(self, origin: str | None) -> bool:
        provided = self.headers.get("X-AsOne-Token", "")
        if not provided or not any(hmac.compare_digest(provided, tok) for tok in self.server.tokens):
            self._send_json(403, {"ok": False, "error": "Brak lub nieprawidłowy token"}, origin)
            return False
        return True

    def do_OPTIONS(self) -> None:
        origin = self.headers.get("Origin")
        if not is_extension_origin(origin):
            self._send_json(403, {"ok": False, "error": "Niedozwolony Origin"})
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-AsOne-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:
        origin = self.headers.get("Origin")
        if origin is not None and not is_extension_origin(origin):
            self._send_json(403, {"ok": False, "error": "Niedozwolony Origin"})
            return
        if not self._check_token(origin):
            return
        if self.path != "/health":
            self._send_json(404, {"ok": False, "error": "Nieznany endpoint"}, origin)
            return
        self._send_json(
            200,
            {
                "ok": True,
                "asone_found": True,
                "asone_bin": "odbiornik testowy",
                "receiver": "asone",
                "version": "test",
            },
            origin,
        )

    def do_POST(self) -> None:
        origin = self.headers.get("Origin")
        if not is_extension_origin(origin):
            self._send_json(403, {"ok": False, "error": "Niedozwolony Origin"})
            return

        if self.path not in ("/pair", "/open"):
            self._send_json(404, {"ok": False, "error": "Nieznany endpoint"}, origin)
            return

        # Dla /open najpierw weryfikujemy token — dopiero potem czytamy ciało żądania.
        if self.path != "/pair" and not self._check_token(origin):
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
        if length < 0:
            self._send_json(400, {"ok": False, "error": "Nieprawidłowy Content-Length"}, origin)
            return
        max_len = MAX_PAIR_BYTES if self.path == "/pair" else MAX_OPEN_BYTES
        if length > max_len:
            self._send_json(413, {"ok": False, "error": "Przekroczony limit rozmiaru żądania"}, origin)
            return

        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"ok": False, "error": "Nieprawidłowy JSON"}, origin)
            return

        if self.path == "/pair":
            token = secrets.token_hex(16)
            self.server.tokens.add(token)
            if not self.server.quiet:
                print(
                    f"[PAIR] browser={body.get('browser')!r} addon={body.get('addon')!r} "
                    f"version={body.get('version')!r} origin={origin}",
                    file=sys.stderr,
                )
            self._send_json(
                200,
                {"ok": True, "token": token, "receiver": "asone", "version": "test"},
                origin,
            )
            return

        images = body.get("images") if isinstance(body.get("images"), list) else []
        name = body.get("name")
        if not self.server.quiet:
            print(
                f"[OPEN] name={name!r} images={len(images)} origin={origin}",
                file=sys.stderr,
            )
        self._send_json(
            200,
            {
                "ok": True,
                "name": name,
                "saved": [f"test-{i + 1}" for i in range(len(images))],
                "count": len(images),
                "duplicates": 0,
            },
            origin,
        )


def bind_non_default_server(port: int, *, allow_default_port: bool = False, quiet: bool = False) -> MockReceiverServer:
    if port == ASONE_DEFAULT_PORT and not allow_default_port:
        raise ValueError(
            f"Port {ASONE_DEFAULT_PORT} jest zarezerwowany dla prawdziwego AsOne. "
            "Użyj domyślnego wolnego portu (--port 0) albo --allow-default-port."
        )
    if port != 0:
        return MockReceiverServer(("127.0.0.1", port), quiet=quiet)
    for _ in range(20):
        srv = MockReceiverServer(("127.0.0.1", 0), quiet=quiet)
        if srv.server_address[1] != ASONE_DEFAULT_PORT:
            return srv
        srv.server_close()
    raise RuntimeError("Nie udało się przydzielić wolnego portu różnego od 47321")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Odbiornik testowy AsOne (127.0.0.1)")
    parser.add_argument(
        "--port",
        type=int,
        default=0,
        help="Port nasłuchu (domyślnie 0 = losowy wolny port różny od 47321)",
    )
    parser.add_argument(
        "--allow-default-port",
        action="store_true",
        help="Zezwól jawnie na domyślny port 47321 (tylko gdy prawdziwe AsOne jest zatrzymane)",
    )
    args = parser.parse_args(argv)
    try:
        server = bind_non_default_server(args.port, allow_default_port=args.allow_default_port)
    except ValueError as exc:
        print(f"Błąd: {exc}", file=sys.stderr)
        return 2
    actual_port = server.server_address[1]
    print(f"Odbiornik testowy AsOne działa na http://127.0.0.1:{actual_port} (Ctrl+C, aby zatrzymać)")
    print(f"W Opcjach dodatku rozwiń „Zaawansowane” i wpisz Adres AsOne: http://127.0.0.1:{actual_port}")
    print(
        "UWAGA: to tylko atrapa testowa (nie zapisuje plików na dysku). Używaj w profilu testowym — "
        "w zwykłym profilu ponowne użycie z prawdziwym AsOne wymaga ponownego parowania i odświeżenia karty."
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
