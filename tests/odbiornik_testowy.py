#!/usr/bin/env python3
"""Samodzielny odbiornik testowy dla recenzentów sklepów (bez instalacji AsOne).

Obsługuje `POST /pair`, `GET /health` oraz `POST /open` na adresie `127.0.0.1`
(domyślnie port 47321), nie zapisuje plików na dysku i wypisuje odebrane
informacje w konsoli.
"""

from __future__ import annotations

import argparse
import hmac
import json
import secrets
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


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

        length = int(self.headers.get("Content-Length") or 0)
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

        if not self._check_token(origin):
            return

        if self.path == "/open":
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
            return

        self._send_json(404, {"ok": False, "error": "Nieznany endpoint"}, origin)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Odbiornik testowy AsOne (127.0.0.1)")
    parser.add_argument("--port", type=int, default=47321, help="Port nasłuchu (domyślnie 47321)")
    args = parser.parse_args(argv)
    server = MockReceiverServer(("127.0.0.1", args.port))
    print(f"Odbiornik testowy AsOne działa na http://127.0.0.1:{args.port} (Ctrl+C, aby zatrzymać)")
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
