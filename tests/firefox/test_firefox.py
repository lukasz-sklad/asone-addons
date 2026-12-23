"""Dodatek w Firefoksie: wczytanie manifestu, „Połącz z AsOne”, test połączenia i galerie na stronach testowych.

Firefox bez okna (Selenium i geckodriver) instaluje `chrome-asone/` jako dodatek tymczasowy. AsOne udaje mały
serwer na losowym porcie 127.0.0.1 (adres w ustawieniach dodatku), więc zwykły dodatek, który wysyła do AsOne
na 47321, nigdy do niego nie trafi. Strony z `tests/galeria/strony/` są pod http://127.0.0.2:<port>/ zamiast
https://sklep.test/. Nic nie wychodzi do sieci.

Okienka dodatku nie da się otworzyć z testu, więc test robi to samo co popup.js: z karty Opcji wstrzykuje
image_variants.js, gallery.js i content.js do karty sklepu i wysyła wynik do tła (`sendToAsOne`). Sklep jest pod
innym adresem niż odbiornik (127.0.0.2), a dostęp do niego test daje tak jak kliknięcie ikony dodatku (`activeTab`,
przez API samego Firefoksa) – bez stałej zgody na domenę, jak w prawdziwym sklepie. Firefox nie pozwala wtedy pobrać
zdjęć z tła dodatku, więc muszą przyjść z karty sklepu.

Uruchamianie: `tools/firefox/uruchom.sh` (kontener Podman z Firefoksem ESR) albo, z Firefoksem, geckodriverem
i Selenium w systemie, `python3 -m unittest discover -s tests/firefox -v`. Zmienne FIREFOX i GECKODRIVER
wskazują programy, gdy nie ma ich w PATH.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

os.environ.setdefault("SE_AVOID_STATS", "true")  # Selenium Manager bez statystyk (i tak go nie używamy)

from selenium import webdriver  # noqa: E402
from selenium.webdriver.common.by import By  # noqa: E402
from selenium.webdriver.firefox.options import Options  # noqa: E402
from selenium.webdriver.firefox.service import Service  # noqa: E402
from selenium.webdriver.support.ui import WebDriverWait  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "galeria"))
from strony_testowe import ADDON, ORIGIN, PAGES, check_gallery, expectations, gray_png, image_size, is_image_path  # noqa: E402

ADDON_ID = json.loads((ADDON / "manifest.json").read_text(encoding="utf-8"))["browser_specific_settings"]["gecko"]["id"]
# Stały UUID dodatku w teście – w zwykłym Firefoksie jest losowany przy instalacji.
UUID = "11111111-2222-4333-8444-555555555555"
EXT_ORIGIN = f"moz-extension://{UUID}"
TOKEN = "token-z-testu"


def program(env: str, *names: str) -> str:
    found = os.environ.get(env) or next((p for p in map(shutil.which, names) if p), None)
    if not found:
        raise RuntimeError(f"Nie znaleziono {' ani '.join(names)} – podaj ścieżkę w zmiennej {env}.")
    return found


def system_access(options: Options, geckodriver: str) -> list[str]:
    """Dostęp do API samego Firefoksa (karta Opcji, uprawnienia, ostrzeżenia manifestu). geckodriver od 0.37
    włącza go własnym argumentem i nie przyjmuje już argumentu Firefoksa; starszy – tylko przez argument Firefoksa."""
    help_text = subprocess.run([geckodriver, "--help"], capture_output=True, text=True, check=False).stdout
    if "--allow-system-access" in help_text:
        return ["--allow-system-access"]
    options.add_argument("-remote-allow-system-access")
    return []


class Shop(BaseHTTPRequestHandler):
    """Strona sklepu z `strony/` i szare obrazki o wymiarach z adresu."""

    page: Path | None = None
    sizes: dict = {}

    def log_message(self, *args) -> None:
        return

    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        if self.page and path == f"/{self.page.name}":
            body = self.page.read_text(encoding="utf-8").replace(ORIGIN, self.origin()).encode()
            kind = "text/html; charset=utf-8"
        elif is_image_path(path):
            body = gray_png(*image_size(self.path, self.sizes))
            kind = "image/png"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def origin(self) -> str:
        host, port = self.server.server_address[:2]
        return f"http://{host}:{port}"


class Receiver(BaseHTTPRequestHandler):
    """Odbiornik AsOne: zapisuje zgłoszenia, na `/pair` od razu się zgadza."""

    log: list[dict] = []
    # „Okno AsOne” odpowiada na `/pair` dopiero po zwolnieniu blokady – test czyta w tym czasie komunikat czekania.
    pair_gate: threading.Event | None = None

    def log_message(self, *args) -> None:
        return

    def reply(self, status: int, payload: dict | None) -> None:
        body = json.dumps(payload).encode() if payload is not None else b""
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        if self.command == "OPTIONS":
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-AsOne-Token")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def record(self, body: dict | None = None) -> None:
        self.log.append({"method": self.command, "path": self.path, "origin": self.headers.get("Origin"),
                         "token": self.headers.get("X-AsOne-Token"), "body": body})

    def do_OPTIONS(self) -> None:
        self.record()
        self.reply(204, None)

    def do_GET(self) -> None:
        self.record()
        self.reply(200, {"ok": True, "receiver": "asone", "version": "test"})

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        self.record(body)
        if self.path == "/pair":
            gate = self.pair_gate  # raz: test może w tej chwili zwolnić i wyzerować blokadę
            if gate:
                gate.wait(timeout=30)
            self.reply(200, {"ok": True, "token": TOKEN, "receiver": "asone", "version": "test"})
        else:
            self.reply(200, {"ok": True, "opened": len(body.get("images", []))})


# Adres AsOne i mostka. Leży w zakresie portów, które system przydziela losowo – serwery testu nigdy go nie biorą.
ASONE_PORT = 47321


def serve(handler: type, host: str = "127.0.0.1") -> ThreadingHTTPServer:
    """Serwer na wolnym porcie, innym niż port AsOne."""
    for _ in range(20):
        server = ThreadingHTTPServer((host, 0), handler)
        if server.server_address[1] != ASONE_PORT:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            return server
        server.server_close()
    raise RuntimeError(f"System uparcie przydziela port {ASONE_PORT}")


class FirefoxTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.servers = [serve(Receiver), serve(Shop, "127.0.0.2")]
        cls.receiver = f"http://127.0.0.1:{cls.servers[0].server_address[1]}"
        cls.shop = f"http://127.0.0.2:{cls.servers[1].server_address[1]}"
        options = Options()
        options.binary_location = program("FIREFOX", "firefox-esr", "firefox")
        options.add_argument("-headless")
        options.set_preference("extensions.webextensions.uuids", json.dumps({ADDON_ID: UUID}))
        # Teksty dodatku po angielsku (domyślny język dodatku), także w Firefoksie z polskim interfejsem.
        options.set_preference("intl.locale.requested", "en-US")
        geckodriver = program("GECKODRIVER", "geckodriver")
        service = Service(executable_path=geckodriver, service_args=system_access(options, geckodriver))
        cls.driver = webdriver.Firefox(options=options, service=service)
        cls.driver.set_script_timeout(60)
        cls.driver.install_addon(str(ADDON), temporary=True)
        cls.shop_tab = cls.driver.current_window_handle
        with cls.driver.context(cls.driver.CONTEXT_CHROME):
            granted = cls.driver.execute_async_script(
                """
const [id, origins, done] = arguments;
const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
ExtensionPermissions.add(id, { permissions: [], origins }, WebExtensionPolicy.getByID(id).extension)
  .then(() => done(true), (e) => done(String(e)));
""",
                ADDON_ID,
                # Odbiornik, jak `host_permissions` z manifestu (Firefox nie rozróżnia tu portów), i domena ze zdjęciami,
                # na którą zgoda już jest. Na sklep (127.0.0.2) zgody nie ma – tylko `activeTab` w `gallery`.
                ["http://127.0.0.1/*", "https://juz-dozwolona.test/*"],
            )
            assert granted is True, granted
            cls.driver.execute_script(
                "gBrowser.selectedTab = gBrowser.addTab(arguments[0], "
                "{ triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });",
                f"{EXT_ORIGIN}/options.html",
            )
        WebDriverWait(cls.driver, 10).until(lambda d: len(d.window_handles) == 2)
        cls.options_tab = next(h for h in cls.driver.window_handles if h != cls.shop_tab)
        cls.driver.switch_to.window(cls.options_tab)
        WebDriverWait(cls.driver, 10).until(lambda d: d.execute_script("return document.readyState") == "complete")
        # Adres udawanego AsOne w ustawieniach dodatku; Opcje czytają go przy wczytaniu.
        cls.driver.execute_async_script(
            "const [url, done] = arguments; chrome.storage.local.set({ bridgeUrl: url }).then(() => done(true));",
            cls.receiver,
        )
        cls.driver.refresh()
        WebDriverWait(cls.driver, 10).until(
            lambda d: d.find_element(By.ID, "bridge-url").get_attribute("value") == cls.receiver
        )

    @classmethod
    def tearDownClass(cls):
        cls.driver.quit()
        for server in cls.servers:
            server.shutdown()

    def setUp(self):
        Receiver.log.clear()
        self.driver.switch_to.window(self.options_tab)

    def ext(self, script: str, *args):
        """Kod w karcie Opcji (z API dodatku); `done(wynik)` kończy, wyjątek wraca jako `{ error }`."""
        return self.driver.execute_async_script(
            f"const done = arguments[arguments.length - 1]; const args = arguments;"
            f"(async () => {{ {script} }})().then(done, (e) => done({{ error: String(e) }}));",
            *args,
        )

    def test_manifest_bez_ostrzezen(self):
        with self.driver.context(self.driver.CONTEXT_CHROME):
            warnings = self.driver.execute_script("return WebExtensionPolicy.getByID(arguments[0]).extension.warnings;", ADDON_ID)
        self.assertEqual(warnings, [])

    def test_pytanie_o_zgode_na_domene_zdjec(self):
        """Prośba o dostęp do domeny ze zdjęciami w obsłudze kliknięcia – jak w okienku i w menu obrazu. W Firefoksie
        `permissions.request` po pierwszym `await` kończy się błędem i pytanie się nie pokazuje."""
        self.driver.execute_script(
            "const s = document.createElement('script'); s.src = 'permissions.js'; document.head.append(s);"
        )
        WebDriverWait(self.driver, 5).until(lambda d: d.execute_script("return !!window.AsOnePermissions"))
        self.driver.execute_script(
            """
window.__zgoda = {};
for (const [id, url] of [["dana", "https://juz-dozwolona.test/a.jpg"], ["nowa", "https://nowa-domena.test/a.jpg"]]) {
  const button = document.createElement("button");
  button.id = `zgoda-${id}`;
  button.addEventListener("click", () => {
    AsOnePermissions.requestOrigins(chrome.permissions, [url], "https://sklep.test/").then((ok) => { window.__zgoda[id] = ok; });
  });
  document.body.append(button);
}
"""
        )
        # Zgoda dana wcześniej: od razu `true`, bez pytania.
        self.driver.find_element(By.ID, "zgoda-dana").click()
        WebDriverWait(self.driver, 5).until(lambda d: d.execute_script("return window.__zgoda.dana") is True)
        # Nowa domena: Firefox pokazuje pytanie o zgodę.
        self.driver.find_element(By.ID, "zgoda-nowa").click()
        find = "gBrowser.browsers.map((b) => PopupNotifications.getNotification('addon-webext-permissions', b)).find(Boolean)"
        with self.driver.context(self.driver.CONTEXT_CHROME):
            WebDriverWait(self.driver, 5).until(lambda d: d.execute_script(f"return !!({find});"))
        self.assertNotIn("nowa", self.driver.execute_script("return window.__zgoda"), "prośba czeka na odpowiedź")
        with self.driver.context(self.driver.CONTEXT_CHROME):
            self.driver.execute_script(f"({find}).remove();")  # zamknięte pytanie to odmowa
        WebDriverWait(self.driver, 5).until(lambda d: d.execute_script("return window.__zgoda.nowa") is False)

    def test_polacz_z_asone(self):
        self.ext("await chrome.storage.local.set({ token: '' });")
        gate = Receiver.pair_gate = threading.Event()
        try:
            self.driver.find_element(By.ID, "pair").click()
            status = self.driver.find_element(By.ID, "status")
            # W czasie czekania: identyfikator, który okno AsOne pokazuje przy pytaniu (UUID z `Origin`).
            WebDriverWait(self.driver, 10).until(lambda d: f"identifier {UUID}" in status.text)
        finally:
            gate.set()
            Receiver.pair_gate = None
        WebDriverWait(self.driver, 10).until(lambda d: "Connected" in status.text)
        pair = next(e for e in Receiver.log if e["method"] == "POST" and e["path"] == "/pair")
        self.assertEqual(pair["origin"], EXT_ORIGIN)
        self.assertEqual(pair["body"]["browser"], "Firefox")
        self.assertEqual(self.ext("return (await chrome.storage.local.get({ token: '' })).token;"), TOKEN)

        self.driver.find_element(By.ID, "test").click()
        WebDriverWait(self.driver, 10).until(lambda d: "Connection works" in status.text)
        health = next(e for e in Receiver.log if e["method"] == "GET" and e["path"] == "/health")
        # GET ma `Origin` tylko bez uprawnienia do adresu odbiornika (jak w Chrome) – AsOne przyjmuje oba.
        self.assertIn(health["origin"], (None, EXT_ORIGIN))
        self.assertEqual(health["token"], TOKEN)

    def test_adres_tylko_ten_komputer(self):
        """Adres AsOne spoza tego komputera: Opcje go nie zapisują i nie łączą się pod niego, a zapisany wcześniej
        widać po otwarciu Opcji i wysyłka z tła tam nie idzie."""
        remote = "http://192.168.1.20:47321"
        error = (
            "The AsOne address must point to this computer: http://127.0.0.1:<port> or http://localhost:<port> "
            f"(it is: {remote}). Correct it in the options, under “Advanced”."
        )
        stored = "return (await chrome.storage.local.get({ bridgeUrl: '', token: '' }));"
        self.ext("await chrome.storage.local.set({ token: args[0] });", TOKEN)
        try:
            self.driver.execute_script("document.getElementById('advanced').open = true;")
            url = self.driver.find_element(By.ID, "bridge-url")
            url.clear()
            url.send_keys(remote)
            status = self.driver.find_element(By.ID, "status")
            for button in ("save", "pair", "test"):
                self.driver.execute_script("document.getElementById('status').textContent = '';")
                self.driver.find_element(By.ID, button).click()
                WebDriverWait(self.driver, 10).until(lambda d: status.text == error)
            self.assertEqual(self.ext(stored), {"bridgeUrl": self.receiver, "token": TOKEN})

            # Adres zapisany wcześniej (np. przez starszą wersję): Opcje pokazują błąd od razu, tło nie wysyła.
            self.ext("await chrome.storage.local.set({ bridgeUrl: args[0] });", remote)
            self.driver.refresh()
            WebDriverWait(self.driver, 10).until(lambda d: d.find_element(By.ID, "status").text == error)
            self.assertTrue(self.driver.execute_script("return document.getElementById('advanced').open;"))
            self.assertEqual(self.ext("return chrome.runtime.sendMessage({ type: 'testBridge' });"), {"ok": False, "error": error})
            self.assertEqual([e for e in Receiver.log if e["path"] in ("/pair", "/health", "/open")], [])
        finally:
            self.ext("await chrome.storage.local.set({ bridgeUrl: args[0] });", self.receiver)
            self.driver.refresh()
            WebDriverWait(self.driver, 10).until(
                lambda d: d.find_element(By.ID, "bridge-url").get_attribute("value") == self.receiver
            )

    def gallery(self, page: Path) -> dict:
        expected = expectations(page.read_text(encoding="utf-8"))
        Shop.page, Shop.sizes = page, expected["sizes"]
        self.driver.switch_to.window(self.shop_tab)
        self.driver.get(f"{self.shop}/{page.name}")
        with self.driver.context(self.driver.CONTEXT_CHROME):
            # Jak kliknięcie ikony dodatku: dostęp do tej karty do czasu przejścia na inną stronę.
            granted = self.driver.execute_script(
                """
const [id, url] = arguments;
const tab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec === url);
if (!tab) return false;
WebExtensionPolicy.getByID(id).extension.tabManager.addActiveTabPermission(tab);
return true;
""",
                ADDON_ID,
                f"{self.shop}/{page.name}",
            )
        self.assertTrue(granted, "brak karty sklepu")
        self.driver.switch_to.window(self.options_tab)
        result = self.ext(
            """
const me = await chrome.tabs.getCurrent();
const shop = (await chrome.tabs.query({})).find((t) => t.id !== me.id);
const [injection] = await chrome.scripting.executeScript({
  target: { tabId: shop.id }, files: ["image_variants.js", "gallery.js", "content.js"] });
if (!injection.result) return { error: String(injection.error && injection.error.message || injection.error) };
return { ...injection.result, tabId: shop.id };
"""
        )
        self.assertNotIn("error", result, result.get("error"))
        return {**result, "expected": expected}

    def test_okienko_bez_paska_przewijania_strony_i_w_niskim_okienku(self):
        """Strona okienka wyższa i szersza niż okienko: bez pasków przewijania całej strony – pionowy sięgałby do
        prawego dolnego rogu i zasłaniał uchwyt. W niskim okienku stopka zostaje widoczna. Okienko otwarte w karcie
        (prawdziwego nie da się otworzyć z testu)."""
        with self.driver.context(self.driver.CONTEXT_CHROME):
            self.driver.execute_script(
                "gBrowser.selectedTab = gBrowser.addTab(arguments[0], "
                "{ triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });",
                f"{EXT_ORIGIN}/popup.html",
            )
        WebDriverWait(self.driver, 10).until(lambda d: len(d.window_handles) == 3)
        popup = next(h for h in self.driver.window_handles if h not in (self.shop_tab, self.options_tab))
        self.driver.switch_to.window(popup)
        try:
            WebDriverWait(self.driver, 10).until(lambda d: d.execute_script("return document.readyState") == "complete")
            scrollbars = self.driver.execute_script(
                """
document.body.style.minHeight = "2000px";
document.body.style.minWidth = "3000px";
const html = document.documentElement;
return [innerWidth - html.clientWidth, innerHeight - html.clientHeight];
"""
            )
            self.assertEqual(scrollbars, [0, 0])

            # Okienko niższe niż najmniejsza wysokość strony (360 px), np. przy braku miejsca na ekranie: strona
            # dopasowuje się do okienka, kurczy się galeria, a stopka zostaje widoczna.
            fitted = self.driver.execute_script(
                """
document.body.style.minHeight = "";
document.body.style.minWidth = "";
window.visualViewport = { width: 420, height: 300 };
fitToPopup();
const footer = document.querySelector(".footer").getBoundingClientRect();
return [document.body.style.maxHeight, document.body.getBoundingClientRect().height <= 300.5, footer.bottom <= 300.5];
"""
            )
            self.assertEqual(fitted, ["300px", True, True])
        finally:
            self.driver.close()
            self.driver.switch_to.window(self.options_tab)

    def test_galerie_na_stronach_testowych(self):
        self.assertTrue(PAGES, "brak stron testowych")
        for page in PAGES:
            with self.subTest(strona=page.name):
                result = self.gallery(page)
                check_gallery(self, result, result["expected"])

    def test_wysylka_galerii_do_asone(self):
        self.ext("await chrome.storage.local.set({ token: args[0] });", TOKEN)
        result = self.gallery(PAGES[0])
        items = [{"url": item["url"], "variants": item.get("variants", [])} for item in result["gallery"]]
        page_url = f"{self.shop}/{PAGES[0].name}"
        self.assertEqual(result["pageUrl"], page_url, "adres przeskanowanej strony – do ptaszków okienka")
        response = self.ext(
            "return chrome.runtime.sendMessage({ type: 'sendToAsOne', tabId: args[0], tabUrl: args[3], name: args[1], items: args[2] });",
            result["tabId"],
            result["suggestedName"],
            items,
            f"{page_url}#zdjecie-2",
        )
        self.assertTrue(response.get("ok"), response)
        # Wysłane zdjęcia zapamiętane dla tej strony karty (bez kotwicy) – okienko pokaże przy nich ptaszek.
        sent_urls = "return (await chrome.runtime.sendMessage({ type: 'getSentUrls', tabId: args[0], tabUrl: args[1] })).urls;"
        self.assertEqual(self.ext(sent_urls, result["tabId"], page_url), [item["url"] for item in items])
        self.assertEqual(self.ext(sent_urls, result["tabId"], f"{self.shop}/inny-produkt"), [])
        # Skrypt w stronie (nie strona dodatku) listy nie dostaje.
        from_page = self.ext(
            """
const [injection] = await chrome.scripting.executeScript({
  target: { tabId: args[0] },
  func: (tabId, tabUrl) => chrome.runtime.sendMessage({ type: "getSentUrls", tabId, tabUrl }),
  args: [args[0], args[1]],
});
return injection.result;
""",
            result["tabId"],
            page_url,
        )
        self.assertEqual(from_page, {"urls": []})
        sent = next(e for e in Receiver.log if e["method"] == "POST" and e["path"] == "/open")
        self.assertEqual((sent["origin"], sent["token"]), (EXT_ORIGIN, TOKEN))
        self.assertEqual(sent["body"].get("name"), result["suggestedName"])
        images = sent["body"].get("images", [])
        self.assertEqual(len(images), len(items))
        for image in images:
            self.assertTrue(base64.b64decode(image["data_base64"]).startswith(b"\x89PNG"), image["filename"])


if __name__ == "__main__":
    unittest.main()
