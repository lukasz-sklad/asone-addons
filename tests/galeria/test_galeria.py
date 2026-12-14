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

import unittest
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from strony_testowe import ADDON, ORIGIN, PAGES, check_gallery, expectations, gray_png, image_size, is_image_path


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
            elif is_image_path(path):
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
                check_gallery(self, result, expected)


if __name__ == "__main__":
    unittest.main()
