"""Strony z `strony/` i sprawdzanie wyniku – wspólne dla testu w Chromium (test_galeria.py) i w Firefoksie
(tests/firefox/test_firefox.py). Bez zależności od przeglądarki."""

from __future__ import annotations

import json
import re
import struct
import unittest
import zlib
from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
ADDON = HERE.parents[1] / "chrome-asone"
PAGES = sorted((HERE / "strony").glob("*.html"))
ORIGIN = "https://sklep.test"
# Adresy, pod którymi strona dostaje obrazek (inne – 404).
IMAGE_PATH = re.compile(r"\.(?:jpe?g|png|webp|avif|gif)$")


@lru_cache(maxsize=None)
def gray_png(width: int, height: int) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    row = b"\x00" + b"\x88" * width  # filtr 0 + szarość
    raw = zlib.compress(row * height, 9)
    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", raw) + chunk(b"IEND", b"")


def expectations(html: str) -> dict:
    comment = re.search(r"<!--(.*?)-->", html, re.S).group(1)
    found = {}
    for key in ("galeria", "pierwsze", "ostatnie", "bez", "warianty", "osobno", "rozmiary"):
        match = re.search(rf"^\s*{key}:\s*(.+?)\s*$", comment, re.M)
        if match:
            found[key] = match.group(1)
    return {
        "count": int(found["galeria"]),
        "first": found.get("pierwsze"),
        "last": found.get("ostatnie"),
        "absent": [part.strip() for part in found.get("bez", "").split(",") if part.strip()],
        "variant": found.get("warianty"),
        "separate": [part.strip() for part in found.get("osobno", "").split(",") if part.strip()],
        "sizes": json.loads(found.get("rozmiary", "{}")),
    }


def is_image_path(path: str) -> bool:
    return bool(IMAGE_PATH.search(path)) or path == "/_next/image"


def image_size(url: str, sizes: dict) -> tuple[int, int]:
    query = parse_qs(urlsplit(url).query)
    if "w" in query and "h" in query:
        return int(query["w"][0]), int(query["h"][0])
    if "width" in query:
        width = int(query["width"][0])
        return width, width
    for fragment, (width, height) in sizes.items():
        if fragment in url:
            return width, height
    return 800, 800


def check_gallery(test: unittest.TestCase, result: dict, expected: dict) -> None:
    """Wynik content.js (`{ gallery, images, … }`) zgodny z komentarzem na początku strony."""
    gallery = result.get("gallery") or []
    urls = [item["url"] for item in gallery]
    test.assertEqual(len(gallery), expected["count"], f"galeria: {urls}")
    if expected["first"]:
        test.assertIn(expected["first"], urls[0])
    if expected["last"]:
        test.assertIn(expected["last"], urls[-1])
    every_url = [u for item in gallery for u in [item["url"], *item["variants"]]]
    for absent in expected["absent"]:
        test.assertFalse([u for u in every_url if absent in u], f"w galerii nie może być {absent}")
    if expected["variant"]:
        test.assertTrue([u for u in every_url if expected["variant"] in u], f"brak wariantu {expected['variant']}")
    for item in gallery:
        item_urls = [item["url"], *item["variants"]]
        mixed = [part for part in expected["separate"] if any(part in u for u in item_urls)]
        test.assertLessEqual(len(mixed), 1, f"jedno zdjęcie z {mixed}: {item_urls}")
    # Zwykła lista obrazów strony zostaje (popup pokazuje ją pod galerią).
    test.assertGreaterEqual(len(result["images"]), len(gallery))
