"""Okienko dodatków w prawdziwym panelu Firefoksa i Thunderbirda: wirtualny ekran (Xvfb) i kliknięcie ikony dodatku
myszą (xdotool).

Testy w tests/firefox i tests/thunderbird otwierają okienko w karcie, a tam nie widać, jak Firefox i Thunderbird
dopasowują panel do strony. Tutaj okienko otwiera się naprawdę. Kopia dodatku ma dopisany pomiar (pomiar.js): na
sygnał testu (od razu albo po powiększeniu otwartego okienka) przez 4 s co 100 ms zapisuje rozmiar okienka i strony
i wysyła go do testu. Okienko musi:
- mieć zwykły rozmiar, a nie pasek szeroki na 16 px,
- po chwili stać w miejscu, bez skakania rozmiaru,
- mieścić się w panelu: bez pasków przewijania całej strony, ze stopką na wierzchu – także w powiększeniu, gdy panel
  jest niższy niż strona.

Uruchamianie: `tools/okienko/uruchom.sh` (kontener Podman). Bez kontenera potrzeba Xvfb, xdotool, Firefoksa,
Thunderbirda, geckodrivera i Selenium. Test zawsze otwiera własny wirtualny ekran, więc nie rusza myszy na prawdziwym.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zlib
from http.server import BaseHTTPRequestHandler
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "firefox"))
sys.path.insert(0, str(HERE.parent / "thunderbird"))
import test_firefox as ff  # noqa: E402
import test_thunderbird as tb  # noqa: E402
from selenium import webdriver  # noqa: E402
from selenium.webdriver.firefox.options import Options  # noqa: E402
from selenium.webdriver.firefox.service import Service  # noqa: E402

ROOT = HERE.parents[1]
# Ekran 4K – miejsce także na okno w skali 2.
SCREEN = "3840x2160x24"
# Strona sklepu z kilkoma zdjęciami produktu (z tests/galeria/strony).
SHOP_PAGE = ROOT / "tests" / "galeria" / "strony" / "slider-miniatury.html"
# Ile zdjęć w wiadomości dla Thunderbirda.
PHOTOS = 3
MEASURE_TIMEOUT = 20

# Okienko w panelu: przeglądarka strony dodatku (Firefox i Thunderbird).
POPUP_BROWSER = r"""
for (const b of document.querySelectorAll("browser.webextension-popup-browser")) {
  if (b.getBoundingClientRect().width > 0) return b;
}
return null;
"""


def xvfb() -> None:
    """Własny wirtualny ekran dla tego modułu (`DISPLAY` dla Firefoksa, Thunderbirda i xdotool)."""
    read, write = os.pipe()
    server = subprocess.Popen(
        [ff.program("XVFB", "Xvfb"), "-displayfd", str(write), "-screen", "0", SCREEN, "-nolisten", "tcp"],
        pass_fds=(write,), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    os.close(write)
    unittest.addModuleCleanup(tb.stop, server)
    # Xvfb podaje numer ekranu, gdy jest gotowy; koniec pliku – nie wystartował.
    with os.fdopen(read) as pipe:
        number = pipe.readline().strip()
    if not number:
        raise RuntimeError("Xvfb nie wystartował")
    os.environ["DISPLAY"] = f":{number}"


def setUpModule():
    xvfb()


def click(x: int, y: int) -> None:
    subprocess.run([ff.program("XDOTOOL", "xdotool"), "mousemove", str(x), str(y), "click", "1"], check=True)


def photo_png(width: int, height: int, seed: int) -> bytes:
    """PNG z gradientem – jak zdjęcie, a mały po kompresji."""
    rows = b"".join(
        b"\x00" + bytes(((x * 7 + y * 3 + seed * 50) & 255) for x in range(width)) * 3 for y in range(height)
    )

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows, 6)) + chunk(b"IEND", b"")


class Measure(BaseHTTPRequestHandler):
    """Udawany AsOne: przyjmuje pomiary okienka i sygnały z tła dodatku, a na `GET /start` mówi okienku, czy już
    mierzyć."""

    log: list[dict] = []
    start = threading.Event()

    def log_message(self, *args) -> None:
        return

    def do_GET(self) -> None:
        body = json.dumps({"start": self.start.is_set()}).encode()
        self.send_response(200)
        origin = self.headers.get("Origin")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self.log.append({"path": self.path, "body": json.loads(body or b"{}")})
        self.send_response(204)
        self.end_headers()


def addon_copy(source: Path, receiver: str, extra: dict[str, bytes] | None = None) -> Path:
    """Kopia dodatku z pomiarem okienka: pomiar.js po popup.js i adres testu w okienko-test.json."""
    addon = Path(tempfile.mkdtemp(prefix="asone-okienko-")) / "addon"
    shutil.copytree(source, addon)
    popup = addon / "popup.html"
    html = popup.read_text(encoding="utf-8")
    assert html.count('<script src="popup.js"></script>') == 1, "popup.html bez popup.js"
    popup.write_text(
        html.replace('<script src="popup.js"></script>',
                     '<script src="popup.js"></script>\n    <script src="okienko-pomiar.js"></script>'),
        encoding="utf-8",
    )
    shutil.copy(HERE / "pomiar.js", addon / "okienko-pomiar.js")
    (addon / "okienko-test.json").write_text(json.dumps({"receiver": receiver}), encoding="utf-8")
    for name, data in (extra or {}).items():
        (addon / name).write_bytes(data)
    return addon


class PopupChecks:
    """Wspólne dla obu programów: otwarcie okienka kliknięciem, pomiar i sprawdzenie."""

    SCALE = "1.0"
    ADDON_ID = ""
    driver: webdriver.Firefox

    def icon_position(self) -> tuple[int, int]:
        raise NotImplementedError

    def setUp(self):
        Measure.log.clear()

    def open_popup(self, zoom: float | None = None) -> dict:
        """Kliknięcie ikony dodatku i pomiar z okienka; `zoom` – powiększenie samego okienka, gdy panel jest już
        otwarty."""
        x, y = self.icon_position()
        if not zoom:
            Measure.start.set()
        click(x, y)
        try:
            deadline = time.monotonic() + MEASURE_TIMEOUT
            while not any(e["path"] == "/otwarte" for e in Measure.log):
                if time.monotonic() > deadline:
                    self.fail("Okienko dodatku się nie otworzyło albo nie wczytało pomiar.js")
                time.sleep(0.05)
            if zoom:
                self.wait_for_open_panel()
                with self.driver.context(self.driver.CONTEXT_CHROME):
                    applied = self.driver.execute_script(
                        f"const b = (() => {{{POPUP_BROWSER}}})(); if (b) b.fullZoom = arguments[0]; return b?.fullZoom;",
                        zoom,
                    )
                self.assertAlmostEqual(applied, zoom, places=2, msg="powiększenie okienka")
                Measure.start.set()
            while not any(e["path"] == "/pomiar" for e in Measure.log):
                if time.monotonic() > deadline:
                    self.fail("Brak pomiaru z otwartego okienka")
                time.sleep(0.1)
            return next(e["body"] for e in Measure.log if e["path"] == "/pomiar")
        finally:
            with self.driver.context(self.driver.CONTEXT_CHROME):
                self.driver.execute_script(f"const b = (() => {{{POPUP_BROWSER}}})(); b?.closest('panel')?.hidePopup();")
                deadline = time.monotonic() + 10
                while self.driver.execute_script(f"return !!(() => {{{POPUP_BROWSER}}})();"):
                    if time.monotonic() > deadline:
                        break
                    time.sleep(0.05)
            Measure.log.clear()
            Measure.start.clear()
            time.sleep(0.5)

    def set_popup_size(self, size: dict | None) -> None:
        """Rozmiar okienka zapamiętany z uchwytu (jak po przeciągnięciu), None – domyślny. Zapis wprost do
        `storage.local` dodatku – okienko czyta go przy każdym otwarciu."""
        with self.driver.context(self.driver.CONTEXT_CHROME):
            result = self.driver.execute_async_script(
                """
const [id, size, done] = arguments;
const { ExtensionStorageIDB } = ChromeUtils.importESModule("resource://gre/modules/ExtensionStorageIDB.sys.mjs");
const extension = WebExtensionPolicy.getByID(id).extension;
ExtensionStorageIDB.open(ExtensionStorageIDB.getStoragePrincipal(extension))
  .then((db) => (size ? db.set({ popupSize: size }) : db.remove("popupSize")))
  .then(() => done(true), (e) => done(String(e)));
""",
                self.ADDON_ID,
                size,
            )
        self.assertIs(result, True, result)

    def wait_for_open_panel(self) -> None:
        """Panel otwarty i z ustalonym rozmiarem – jak wtedy, gdy użytkownik powiększa już otwarte okienko. Powiększenie
        przed otwarciem panelu Firefox wlicza w rozmiar okienka i panel nie jest wtedy niższy niż strona."""
        deadline = time.monotonic() + 10
        previous = None
        while True:
            with self.driver.context(self.driver.CONTEXT_CHROME):
                size = self.driver.execute_script(
                    f"""
const b = (() => {{{POPUP_BROWSER}}})();
if (!b || b.closest("panel")?.state !== "open") return null;
const r = b.getBoundingClientRect();
return [Math.round(r.width), Math.round(r.height)];
"""
                )
            if size and size == previous:
                return
            if time.monotonic() > deadline:
                self.fail(f"Panel okienka nie ustalił rozmiaru ({previous} → {size})")
            previous = size
            time.sleep(0.15)

    def check_popup(self, result: dict, label: str, zoom: float = 1.0) -> dict:
        """Sprawdzenie pomiaru; `zoom` – powiększenie okienka (rozmiary strony są wtedy w mniejszych pikselach)."""
        samples = result["samples"]
        last = samples[-1]
        # Ostatnie 1,5 s – po dopasowaniu (250 ms po zmianie rozmiaru) okienko ma już stać.
        settled = samples[-15:]
        trace = f"{label}: " + "\n".join(json.dumps(s, ensure_ascii=False) for s in samples)
        self.assertGreater(result["tiles"], 0, trace)
        self.assertGreaterEqual(last["width"] * zoom, 300, f"okienko jak pasek\n{trace}")
        self.assertGreaterEqual(last["height"] * zoom, 200, f"okienko jak pasek\n{trace}")
        sizes = {(s["width"], s["height"], s["bodyWidth"], s["bodyHeight"], s["maxWidth"], s["maxHeight"]) for s in settled}
        self.assertEqual(len(sizes), 1, f"rozmiar okienka skacze\n{trace}")
        self.assertEqual(last["sizeChanges"], settled[0]["sizeChanges"], f"rozmiar okienka skacze\n{trace}")
        self.assertEqual(last["scrollbars"], [0, 0], f"paski przewijania całej strony\n{trace}")
        self.assertLessEqual(last["bodyWidth"], last["width"] + 1, f"strona szersza niż okienko\n{trace}")
        self.assertLessEqual(last["bodyHeight"], last["height"] + 1, f"strona wyższa niż okienko\n{trace}")
        self.assertGreater(last["footerHeight"], 0, f"brak stopki\n{trace}")
        self.assertGreaterEqual(last["footerTop"], 0, f"stopka poza okienkiem\n{trace}")
        self.assertLessEqual(last["footerBottom"], last["height"] + 1, f"stopka poza okienkiem\n{trace}")
        self.assertLessEqual(last["footerButtonsRight"], last["width"] + 1, f"przyciski stopki poza okienkiem\n{trace}")
        return last

    def assert_fitted(self, last: dict, *sides: str) -> None:
        """Strona przycięta do panelu (popup.js, `fitToPopup`) – czyli panel naprawdę był mniejszy. `sides`:
        "height", "width"."""
        for side in sides:
            limit = last["maxHeight" if side == "height" else "maxWidth"]
            self.assertTrue(limit.endswith("px"), f"{side}: {last}")
            self.assertAlmostEqual(float(limit[:-2]), last[side], delta=1, msg=f"{side}: {last}")

    def test_okienko_otwierane_kilka_razy(self):
        """Zwykły rozmiar i spokój przy każdym otwarciu. Przed poprawką okienko bywało paskiem szerokim na 16 px,
        a przy kolejnym otwarciu jego wysokość skakała."""
        for attempt in (1, 2, 3):
            self.check_popup(self.open_popup(), f"otwarcie {attempt}")

    def test_okienko_nizsze_niz_strona(self):
        """Zapamiętany rozmiar 800×600 w powiększeniu 110%: strona potrzebuje 880×660 px ekranu, więcej niż panel
        (najwyżej 800×600) – dopasowuje się do niego, stopka zostaje na wierzchu."""
        self.set_popup_size({"width": 800, "height": 600})
        try:
            last = self.check_popup(self.open_popup(zoom=1.1), "800×600, powiększenie 110%", zoom=1.1)
        finally:
            self.set_popup_size(None)
        self.assertLess(last["height"], 600)
        self.assert_fitted(last, "height")


class FirefoxPopup(PopupChecks, unittest.TestCase):
    """Okienko ikony dodatku na pasku narzędzi Firefoksa nad stroną sklepu."""

    ADDON_ID = ff.ADDON_ID

    @classmethod
    def setUpClass(cls):
        cls.servers = [ff.serve(Measure), ff.serve(ff.Shop, "127.0.0.2")]
        for server in cls.servers:
            cls.addClassCleanup(server.server_close)
            cls.addClassCleanup(server.shutdown)
        ff.Shop.page = SHOP_PAGE
        receiver = f"http://127.0.0.1:{cls.servers[0].server_address[1]}"
        cls.shop = f"http://127.0.0.2:{cls.servers[1].server_address[1]}/{SHOP_PAGE.name}"
        addon = addon_copy(ff.ADDON, receiver)
        cls.addClassCleanup(shutil.rmtree, addon.parent, ignore_errors=True)
        options = Options()
        options.binary_location = ff.program("FIREFOX", "firefox-esr", "firefox")
        options.set_preference("layout.css.devPixelsPerPx", cls.SCALE)
        geckodriver = ff.program("GECKODRIVER", "geckodriver")
        service = Service(executable_path=geckodriver, service_args=ff.system_access(options, geckodriver))
        cls.driver = webdriver.Firefox(options=options, service=service)
        cls.addClassCleanup(cls.driver.quit)
        cls.driver.set_window_rect(0, 0, 1600, 1000)
        cls.driver.install_addon(str(addon), temporary=True)
        cls.driver.get(cls.shop)
        # Ikona na pasku narzędzi (domyślnie jest w menu dodatków).
        widget = re.sub(r"[^a-z0-9_-]", "_", ff.ADDON_ID.lower()) + "-browser-action"
        with cls.driver.context(cls.driver.CONTEXT_CHROME):
            cls.driver.execute_script("CustomizableUI.addWidgetToArea(arguments[0], CustomizableUI.AREA_NAVBAR);", widget)
        cls.widget = widget

    def icon_position(self) -> tuple[int, int]:
        with self.driver.context(self.driver.CONTEXT_CHROME):
            return tuple(self.driver.execute_script(
                """
const r = document.getElementById(arguments[0]).getBoundingClientRect();
const s = window.devicePixelRatio;
return [Math.round((window.mozInnerScreenX + r.left + r.width / 2) * s),
        Math.round((window.mozInnerScreenY + r.top + r.height / 2) * s)];
""",
                self.widget,
            ))


class FirefoxPopupScale2(FirefoxPopup):
    """Jak na ekranie 4K: skala 2."""

    SCALE = "2.0"


class ThunderbirdPopup(PopupChecks, unittest.TestCase):
    """Okienko przycisku dodatku nad wiadomością ze zdjęciami w Thunderbirdzie."""

    ADDON_ID = tb.ADDON_ID

    @classmethod
    def setUpClass(cls):
        server = ff.serve(Measure)
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        receiver = f"http://127.0.0.1:{server.server_address[1]}"
        message = tb.eml("Kubek ceramiczny 300 ml", [
            ("image/png", f"kubek-ceramiczny-{i}.png", "attachment", photo_png(800, 600, i)) for i in range(PHOTOS)
        ])
        addon = addon_copy(tb.ADDON, receiver, {
            "okienko-test.eml": message.encode(),
            "okienko-tlo.js": (HERE / "tlo_thunderbird.js").read_bytes(),
        })
        cls.addClassCleanup(shutil.rmtree, addon.parent, ignore_errors=True)
        manifest = json.loads((addon / "manifest.json").read_text(encoding="utf-8"))
        manifest["background"]["scripts"].append("okienko-tlo.js")
        (addon / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

        profile = tempfile.mkdtemp(prefix="asone-okienko-tb-")
        cls.addClassCleanup(shutil.rmtree, profile, ignore_errors=True)
        marionette = tb.free_port()
        prefs = {
            "marionette.port": marionette,
            "layout.css.devPixelsPerPx": cls.SCALE,
            "mail.provider.suppress_dialog_on_startup": True,
            "mail.shell.checkDefaultClient": False,
            "mailnews.start_page.enabled": False,
        }
        Path(profile, "user.js").write_text(
            "".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items()), encoding="utf-8"
        )
        thunderbird = subprocess.Popen(
            [ff.program("THUNDERBIRD", "thunderbird"), "-no-remote", "-profile", profile, "-marionette",
             "-remote-allow-system-access"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        cls.addClassCleanup(tb.stop, thunderbird)
        deadline = time.monotonic() + 60
        while True:
            try:
                socket.create_connection(("127.0.0.1", marionette), timeout=1).close()
                break
            except OSError:
                if time.monotonic() > deadline or thunderbird.poll() is not None:
                    raise RuntimeError("Thunderbird nie wystartował z Marionette")
                time.sleep(0.2)
        service = Service(executable_path=ff.program("GECKODRIVER", "geckodriver"),
                          service_args=["--connect-existing", "--marionette-port", str(marionette), "--allow-system-access"])
        cls.driver = webdriver.Firefox(options=Options(), service=service)
        cls.addClassCleanup(cls.driver.quit)
        Measure.log.clear()
        cls.driver.install_addon(str(addon), temporary=True)
        deadline = time.monotonic() + 30
        while not any(e["path"] in ("/gotowe", "/blad") for e in Measure.log):
            if time.monotonic() > deadline:
                raise RuntimeError("Tło dodatku nie otworzyło wiadomości")
            time.sleep(0.1)
        error = next((e["body"] for e in Measure.log if e["path"] == "/blad"), None)
        if error:
            raise RuntimeError(f"Tło dodatku nie otworzyło wiadomości: {error}")
        # Przycisk dodatku nad wiadomością.
        deadline = time.monotonic() + 10
        while cls.icon_position_of(cls.driver) is None:
            if time.monotonic() > deadline:
                raise RuntimeError("Brak przycisku dodatku nad wiadomością")
            time.sleep(0.1)

    @staticmethod
    def icon_position_of(driver) -> tuple[int, int] | None:
        with driver.context(driver.CONTEXT_CHROME):
            position = driver.execute_script(
                """
const about = document.getElementById("tabmail").currentAboutMessage;
const button = about?.document.querySelector('[id$="messageDisplayAction-toolbarbutton"]');
if (!button) return null;
const r = button.getBoundingClientRect();
if (!r.width) return null;
const s = about.devicePixelRatio;
// Lewa część przycisku – prawa bywa strzałką menu.
return [Math.round((about.mozInnerScreenX + r.left + Math.min(20, r.width / 2)) * s),
        Math.round((about.mozInnerScreenY + r.top + r.height / 2) * s)];
"""
            )
        return tuple(position) if position else None

    def icon_position(self) -> tuple[int, int]:
        return self.icon_position_of(self.driver)

    def test_okienko_w_powiekszeniu_200(self):
        """Powiększenie otwartego okienka do 200%: strona (420×360) potrzebuje 840×720 px ekranu, więcej niż panel
        (najwyżej 800×600). Thunderbird zostawia wtedy panel w dotychczasowym rozmiarze, więc strona ma tylko
        210×180 px: nazwa i lista się przewijają, a stopka z przyciskiem wysyłki zostaje cała w okienku."""
        last = self.check_popup(self.open_popup(zoom=2.0), "powiększenie 200%", zoom=2.0)
        self.assert_fitted(last, "height", "width")


class ThunderbirdPopupScale2(ThunderbirdPopup):
    """Jak na ekranie 4K: skala 2."""

    SCALE = "2.0"


if __name__ == "__main__":
    unittest.main()
