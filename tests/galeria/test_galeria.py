"""Wykrywanie galerii produktu (chrome-asone/gallery.js) na małych, własnych stronach z `strony/`.

Każda strona to jeden typowy układ galerii. Komentarz na jej początku mówi, czego test się spodziewa:

    galeria: 4                      – liczba zdjęć w galerii
    pierwsze: /img/kubek-1.jpg      – fragment adresu pierwszego zdjęcia (główne zdjęcie produktu)
    ostatnie: /img/kubek-4.jpg      – fragment adresu ostatniego zdjęcia
    bez: /menu/, /polecane/         – fragmenty adresów, których w galerii nie może być
    warianty: kubek_1024.jpg        – fragment adresu, który musi być wśród wariantów któregoś zdjęcia
    osobno: /701/, /702/            – fragmenty adresów różnych zdjęć: żadne zdjęcie galerii nie ma dwóch z nich
    rozmiary: {"_128": [128, 128]}  – wymiary obrazków, których adres zawiera dany fragment

Strony i obrazki są pod https://sklep.test/ i nie wychodzą do sieci: obrazki to szare PNG generowane przez test
(wymiary z `?w=…&h=…`, z `rozmiary` albo 800×800). Na stronie uruchamiają się image_variants.js, gallery.js
i content.js – tak jak w okienku dodatku.

Uruchamianie: `tools/galeria/uruchom.sh --testy` (kontener Podman z Playwright) albo, z zainstalowanym Playwright,
`python3 -m unittest discover -s tests/galeria -v`.
"""

from __future__ import annotations

import json
import re
import struct
import unittest
import zlib
from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ADDON = HERE.parents[1] / "chrome-asone"
PAGES = sorted((HERE / "strony").glob("*.html"))
ORIGIN = "https://sklep.test"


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


class GalleryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch()
        cls.scripts = [(ADDON / name).read_text(encoding="utf-8") for name in ("image_variants.js", "gallery.js", "content.js")]

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def run_page(self, page_file: Path, expected: dict) -> dict:
        html = page_file.read_text(encoding="utf-8")
        context = self.browser.new_context(viewport={"width": 1366, "height": 900})

        def serve(route):
            url = route.request.url
            path = urlsplit(url).path
            if path == f"/{page_file.name}":
                route.fulfill(status=200, content_type="text/html; charset=utf-8", body=html)
            elif re.search(r"\.(?:jpe?g|png|webp|avif|gif)$", path) or path == "/_next/image":
                route.fulfill(status=200, content_type="image/png", body=gray_png(*image_size(url, expected["sizes"])))
            else:
                route.fulfill(status=404, body="")

        context.route("**/*", serve)
        try:
            page = context.new_page()
            page.goto(f"{ORIGIN}/{page_file.name}", wait_until="load")
            for script in self.scripts[:-1]:
                page.evaluate(script)
            return page.evaluate(self.scripts[-1])
        finally:
            context.close()

    def test_strony(self):
        self.assertTrue(PAGES, "brak stron testowych")
        for page_file in PAGES:
            with self.subTest(strona=page_file.name):
                expected = expectations(page_file.read_text(encoding="utf-8"))
                result = self.run_page(page_file, expected)
                gallery = result.get("gallery") or []
                urls = [item["url"] for item in gallery]
                self.assertEqual(len(gallery), expected["count"], f"galeria: {urls}")
                if expected["first"]:
                    self.assertIn(expected["first"], urls[0])
                if expected["last"]:
                    self.assertIn(expected["last"], urls[-1])
                every_url = [u for item in gallery for u in [item["url"], *item["variants"]]]
                for absent in expected["absent"]:
                    self.assertFalse([u for u in every_url if absent in u], f"w galerii nie może być {absent}")
                if expected["variant"]:
                    self.assertTrue([u for u in every_url if expected["variant"] in u], f"brak wariantu {expected['variant']}")
                for item in gallery:
                    item_urls = [item["url"], *item["variants"]]
                    mixed = [part for part in expected["separate"] if any(part in u for u in item_urls)]
                    self.assertLessEqual(len(mixed), 1, f"jedno zdjęcie z {mixed}: {item_urls}")
                # Zwykła lista obrazów strony zostaje (popup pokazuje ją pod galerią).
                self.assertGreaterEqual(len(result["images"]), len(gallery))


if __name__ == "__main__":
    unittest.main()
