"""Dodatek w Thunderbirdzie: wczytanie manifestu, „Połącz z AsOne”, test połączenia i wysyłka zdjęć z załączników.

Thunderbird bez okna uruchamia się z Marionette, a geckodriver się do niego podłącza (sam uruchamia tylko Firefoksa).
`thunderbird-asone/` instaluje się jako dodatek tymczasowy. AsOne udaje mały serwer na losowym porcie 127.0.0.1
(adres w ustawieniach dodatku), więc zwykły dodatek, który wysyła do AsOne na 47321, nigdy do niego nie trafi.
Wiadomość z załącznikami to plik `.eml` otwierany przez `messageDisplay.open` – bez konta pocztowego. Nic nie
wychodzi do sieci.

Selenium nie widzi kart Thunderbirda jako okien, więc test działa w kodzie samego Thunderbirda: strony dodatku są
w głównym procesie (`extensions.webextensions.remote` = false), a kod testu wykonuje się z uprawnieniami strony
Opcji dodatku. Okienko przycisku przy wiadomości bez ekranu się nie wczytuje, więc test otwiera `popup.html` jako
kartę w tle: aktywna zostaje karta z wiadomością, którą okienko znajduje tak samo jak przy kliknięciu przycisku.

Uruchamianie: `tools/thunderbird/uruchom.sh` (kontener Podman z Thunderbirdem ESR) albo, z Thunderbirdem,
geckodriverem i Selenium w systemie, `python3 -m unittest discover -s tests/thunderbird -v`. Zmienne THUNDERBIRD
i GECKODRIVER wskazują programy, gdy nie ma ich w PATH.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ.setdefault("SE_AVOID_STATS", "true")  # Selenium Manager bez statystyk (i tak go nie używamy)

from selenium import webdriver  # noqa: E402
from selenium.webdriver.firefox.options import Options  # noqa: E402
from selenium.webdriver.firefox.service import Service  # noqa: E402
from selenium.webdriver.support.ui import WebDriverWait  # noqa: E402

ADDON = Path(__file__).resolve().parents[2] / "thunderbird-asone"
MANIFEST = json.loads((ADDON / "manifest.json").read_text(encoding="utf-8"))
# Nazwa dodatku w manifeście to `__MSG_…__`; przy parowaniu dodatek wysyła tekst (tu: angielski, język testu).
EN_MESSAGES = json.loads((ADDON / "_locales" / "en" / "messages.json").read_text(encoding="utf-8"))
ADDON_NAME = EN_MESSAGES[MANIFEST["name"].removeprefix("__MSG_").removesuffix("__")]["message"]
ADDON_ID = MANIFEST["browser_specific_settings"]["gecko"]["id"]
# Stały UUID dodatku w teście – w zwykłym Thunderbirdzie jest losowany przy instalacji.
UUID = "22222222-3333-4444-8555-666666666666"
EXT_ORIGIN = f"moz-extension://{UUID}"
TOKEN = "token-z-testu"
# Adres AsOne i mostka – serwer testu nigdy go nie bierze.
ASONE_PORT = 47321

# Pliki w wiadomości testowej: najmniejszy PNG 1×1, początek JPEG, GIF, PDF i PDF udający JPEG.
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
GIF = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;"
PDF = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"


def program(env: str, *names: str) -> str:
    found = os.environ.get(env) or next((p for p in map(shutil.which, names) if p), None)
    if not found:
        raise RuntimeError(f"Nie znaleziono {' ani '.join(names)} – podaj ścieżkę w zmiennej {env}.")
    return found


def free_port() -> int:
    """Wolny port 127.0.0.1, inny niż port AsOne."""
    while True:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        if port != ASONE_PORT:
            return port


def eml(subject: str, parts: list[tuple[str, str, str, bytes]]) -> str:
    """Wiadomość z treścią i załącznikami `(typ, nazwa, Content-Disposition, bajty)`."""
    lines = [
        "From: Dostawca <dostawca@example.test>",
        "To: Sklep <sklep@example.test>",
        f"Subject: {subject}",
        "Date: Mon, 14 Dec 2026 10:00:00 +0100",
        "Message-ID: <zdjecia@example.test>",
        "MIME-Version: 1.0",
        'Content-Type: multipart/mixed; boundary="GRANICA"',
        "",
        "--GRANICA",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Zdjęcia produktu w załączniku.",
    ]
    for kind, name, disposition, data in parts:
        encoded = base64.encodebytes(data).decode().strip()
        # Bez nazwy – jak zdjęcie wklejone w treść (`cid:`).
        lines += [
            "--GRANICA",
            f'Content-Type: {kind}; name="{name}"' if name else f"Content-Type: {kind}",
            f'Content-Disposition: {disposition}; filename="{name}"' if name else f"Content-Disposition: {disposition}",
            "Content-Transfer-Encoding: base64",
            "",
            encoded,
        ]
    lines += ["--GRANICA--", ""]
    return "\r\n".join(lines)


class Receiver(BaseHTTPRequestHandler):
    """Odbiornik AsOne: zapisuje zgłoszenia, na `/pair` od razu się zgadza."""

    log: list[dict] = []
    # Ile zdjęć ze zgłoszenia „AsOne już ma” (pole `duplicates` odpowiedzi; 0 – bez pola, jak starszy AsOne).
    duplicates = 0
    # Ile zgłoszeń `/open` przyjąć, zanim kolejne dostanie błąd (None – wszystkie).
    open_limit: int | None = None
    # Zatrzymuje odpowiedzi na `/open` do zwolnienia – wysyłka trwa, a test w tym czasie otwiera okienko ponownie.
    open_gate: threading.Event | None = None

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
            self.reply(200, {"ok": True, "token": TOKEN, "receiver": "asone", "version": "test"})
        elif self.path == "/open" and self.open_gate is not None:
            self.open_gate.wait(60)
            self.reply(200, {"ok": True, "count": len(body.get("images", []))})
        elif self.open_limit is not None and sum(e["method"] == "POST" and e["path"] == "/open" for e in self.log) > self.open_limit:
            self.reply(507, {"ok": False, "error": "Brak miejsca na dysku"})
        else:
            reply = {"ok": True, "count": len(body.get("images", []))}
            if self.duplicates:
                reply["duplicates"] = self.duplicates
            self.reply(200, reply)


# Kod testu w karcie dodatku: piaskownica z uprawnieniami strony (obiekty z kodu Thunderbirda nie mogą trafiać do
# API dodatku). Wynik wraca jako JSON, wyjątek jako `{ error }`.
IN_TAB = r"""
const [uuid, page, code, done] = arguments;
const tabmail = document.getElementById("tabmail");
const prefix = `moz-extension://${uuid}/${page}`;
const info = tabmail.tabInfo.find((t) => t.browser && t.browser.currentURI.spec.startsWith(prefix));
if (!info || info.browser.contentDocument?.readyState !== "complete") {
  done({ error: `brak karty ${page}` });
  return;
}
const win = info.browser.contentWindow;
const sandbox = Cu.Sandbox(win, { sandboxPrototype: win, wantXrays: false });
const source = "(async () => {\n" + code + "\n})().then((r) => JSON.stringify(r === undefined ? null : r), " +
  "(e) => JSON.stringify({ error: String(e) }))";
Promise.resolve(Cu.evalInSandbox(source, sandbox)).then((r) => done(JSON.parse(r)), (e) => done({ error: String(e) }));
"""


def stop(process: subprocess.Popen) -> None:
    process.terminate()
    try:
        process.wait(timeout=20)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


class ThunderbirdTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Sprzątanie od razu po utworzeniu każdej części – działa także wtedy, gdy dalszy start się nie uda
        # (po błędzie w setUpClass unittest nie woła tearDownClass). Kolejność odwrotna do rejestracji.
        cls.server = ThreadingHTTPServer(("127.0.0.1", free_port()), Receiver)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.addClassCleanup(cls.server.server_close)
        cls.addClassCleanup(cls.server.shutdown)
        cls.receiver = f"http://127.0.0.1:{cls.server.server_address[1]}"
        cls.profile = tempfile.mkdtemp(prefix="asone-thunderbird-")
        cls.addClassCleanup(shutil.rmtree, cls.profile, ignore_errors=True)
        marionette = free_port()
        prefs = {
            "extensions.webextensions.uuids": json.dumps({ADDON_ID: UUID}),
            # Teksty dodatku po angielsku (domyślny język dodatku), także w Thunderbirdzie z polskim interfejsem.
            "intl.locale.requested": "en-US",
            # Strony dodatku w głównym procesie – kod testu sięga do nich z Thunderbirda.
            "extensions.webextensions.remote": False,
            "marionette.port": marionette,
            "mail.provider.suppress_dialog_on_startup": True,
            "mail.shell.checkDefaultClient": False,
            "mailnews.start_page.enabled": False,
        }
        Path(cls.profile, "user.js").write_text(
            "".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items()), encoding="utf-8"
        )
        cls.thunderbird = subprocess.Popen(
            [program("THUNDERBIRD", "thunderbird"), "-headless", "-no-remote", "-profile", cls.profile,
             "-marionette", "-remote-allow-system-access"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        cls.addClassCleanup(stop, cls.thunderbird)
        deadline = time.monotonic() + 60
        while True:
            try:
                socket.create_connection(("127.0.0.1", marionette), timeout=1).close()
                break
            except OSError:
                if time.monotonic() > deadline or cls.thunderbird.poll() is not None:
                    raise RuntimeError("Thunderbird nie wystartował z Marionette")
                time.sleep(0.2)
        service = Service(executable_path=program("GECKODRIVER", "geckodriver"),
                          service_args=["--connect-existing", "--marionette-port", str(marionette), "--allow-system-access"])
        cls.driver = webdriver.Firefox(options=Options(), service=service)
        cls.addClassCleanup(cls.driver.quit)
        cls.driver.set_script_timeout(60)
        cls.driver.install_addon(str(ADDON), temporary=True)
        cls.open_tab("options.html")
        # Adres udawanego AsOne w ustawieniach dodatku; Opcje czytają go przy wczytaniu.
        cls.run_in("options.html", "await chrome.storage.local.set({ bridgeUrl: args[0] });", cls.receiver)
        with cls.driver.context(cls.driver.CONTEXT_CHROME):
            cls.driver.execute_script("document.getElementById('tabmail').currentTabInfo.browser.reload();")
        WebDriverWait(cls.driver, 10).until(
            lambda _: cls.run_in("options.html", "return document.getElementById('bridge-url').value;") == cls.receiver
        )

    @classmethod
    def open_tab(cls, page: str, background: bool = False) -> None:
        with cls.driver.context(cls.driver.CONTEXT_CHROME):
            cls.driver.execute_script(
                "document.getElementById('tabmail').openTab('contentTab', { url: arguments[0], background: arguments[1] });",
                f"{EXT_ORIGIN}/{page}",
                background,
            )
        WebDriverWait(cls.driver, 10).until(lambda _: cls.run_in(page, "return 'gotowe';") == "gotowe")

    @classmethod
    def run_in(cls, page: str, code: str, *args):
        """Kod w karcie dodatku (z jego API); `args` to argumenty jako JSON."""
        with cls.driver.context(cls.driver.CONTEXT_CHROME):
            return cls.driver.execute_async_script(IN_TAB, UUID, page, f"const args = {json.dumps(list(args))};\n{code}")

    def close_tab(self, page: str) -> None:
        with self.driver.context(self.driver.CONTEXT_CHROME):
            self.driver.execute_script(
                """
const tabmail = document.getElementById("tabmail");
const info = tabmail.tabInfo.find((t) => t.browser && t.browser.currentURI.spec.startsWith(arguments[0]));
if (info) tabmail.closeTab(info);
""",
                f"{EXT_ORIGIN}/{page}",
            )

    def ext(self, code: str, *args, page: str = "options.html"):
        result = self.run_in(page, code, *args)
        if isinstance(result, dict) and "error" in result:
            self.fail(result["error"])
        return result

    def setUp(self):
        Receiver.log.clear()
        Receiver.open_limit = None
        Receiver.open_gate = None
        Receiver.duplicates = 0

    def test_manifest_bez_ostrzezen(self):
        with self.driver.context(self.driver.CONTEXT_CHROME):
            warnings = self.driver.execute_script("return WebExtensionPolicy.getByID(arguments[0]).extension.warnings;", ADDON_ID)
        self.assertEqual(warnings, [])

    def test_polacz_z_asone(self):
        self.ext("await chrome.storage.local.set({ token: '' }); document.getElementById('pair').click();")
        status = "return document.getElementById('status').textContent;"
        WebDriverWait(self.driver, 10).until(lambda _: "Connected" in self.ext(status))
        pair = next(e for e in Receiver.log if e["method"] == "POST" and e["path"] == "/pair")
        self.assertEqual(pair["origin"], EXT_ORIGIN)
        self.assertEqual(pair["body"]["browser"], "Thunderbird")
        self.assertEqual((pair["body"]["addon"], pair["body"]["version"]), (ADDON_NAME, MANIFEST["version"]))
        self.assertEqual(self.ext("return (await chrome.storage.local.get({ token: '' })).token;"), TOKEN)

        self.ext("document.getElementById('test').click();")
        WebDriverWait(self.driver, 10).until(lambda _: "Connection works" in self.ext(status))
        health = next(e for e in Receiver.log if e["method"] == "GET" and e["path"] == "/health")
        self.assertEqual(health["token"], TOKEN)

    def test_wysylka_zdjec_z_wiadomosci(self):
        """Wszystkie załączniki wiadomości do tła: zdjęcia (także wklejone w treść) idą do AsOne z nazwą z tematu,
        reszta jest pomijana."""
        self.ext("await chrome.storage.local.set({ token: args[0] });", TOKEN)
        message = eml("Re: Fwd: Kubek ceramiczny 300 ml", [
            ("image/png", "kubek-przod.png", "attachment", PNG),
            ("application/octet-stream", "kubek-bok.jpg", "attachment", JPEG),
            ("image/gif", "logo.gif", "attachment", GIF),
            ("application/octet-stream", "skan.jpg", "attachment", PDF),
            ("application/pdf", "faktura.pdf", "attachment", PDF),
            ("image/png", "", "inline", PNG),
        ])
        result = self.ext(
            """
const file = new File([args[0]], "zdjecia.eml", { type: "message/rfc822" });
const tab = await messenger.messageDisplay.open({ file, location: "tab", active: false });
const { messages } = await messenger.messageDisplay.getDisplayedMessages(tab.id);
const attachments = await messenger.messages.listAttachments(messages[0].id);
const response = await chrome.runtime.sendMessage({
  type: "sendAttachments",
  messageId: messages[0].id,
  partNames: attachments.map((a) => a.partName),
  name: "Kubek ceramiczny 300 ml",
});
await messenger.tabs.remove(tab.id);
return { response, names: attachments.map((a) => a.name) };
""",
            message,
        )
        self.assertEqual(result["names"], ["kubek-przod.png", "kubek-bok.jpg", "logo.gif", "skan.jpg", "faktura.pdf", ""])
        self.assertEqual({k: result["response"].get(k) for k in ("ok", "sent", "skipped")}, {"ok": True, "sent": 3, "skipped": 3})
        sent = [e for e in Receiver.log if e["method"] == "POST" and e["path"] == "/open"]
        self.assertEqual(len(sent), 1)
        self.assertEqual((sent[0]["origin"], sent[0]["token"]), (EXT_ORIGIN, TOKEN))
        self.assertEqual(sent[0]["body"]["name"], "Kubek ceramiczny 300 ml")
        images = {i["filename"]: base64.b64decode(i["data_base64"]) for i in sent[0]["body"]["images"]}
        # Zdjęcie wklejone w treść, bez nazwy – nazwa z numeru i rozszerzenie z formatu.
        self.assertEqual(images, {"kubek-przod.png": PNG, "kubek-bok.jpg": JPEG, "zdjecie-3.png": PNG})

    POPUP_STATE = """
return {
  name: document.getElementById("product-name").value,
  tiles: [...document.querySelectorAll(".caption")].map((c) => c.title),
  checked: document.querySelectorAll(".tile input:checked").length,
  status: document.getElementById("status").textContent,
  send: document.getElementById("send").textContent,
};
"""

    def open_message(self, message: str) -> int:
        """Wiadomość z pliku .eml w aktywnej karcie; zwraca identyfikator karty."""
        return self.ext(
            """
const file = new File([args[0]], "zdjecia.eml", { type: "message/rfc822" });
return (await messenger.messageDisplay.open({ file, location: "tab", active: true })).id;
""",
            message,
        )

    def test_okienko_przy_wiadomosci(self):
        """Okienko: zdjęcia z załączników otwartej wiadomości, nazwa z tematu, wysyłka zaznaczonych."""
        self.ext("await chrome.storage.local.set({ token: args[0] });", TOKEN)
        message = eml("RE: Fwd:  Kubek ceramiczny 300 ml", [
            ("image/png", "kubek-przod.png", "attachment", PNG),
            ("application/pdf", "faktura.pdf", "attachment", PDF),
            ("application/octet-stream", "kubek-bok.jpg", "attachment", JPEG),
            ("image/gif", "logo.gif", "attachment", GIF),
        ])
        tab = self.open_message(message)
        self.open_tab("popup.html", background=True)
        try:
            state = self.POPUP_STATE
            WebDriverWait(self.driver, 10).until(lambda _: "Photos in the message" in self.ext(state, page="popup.html")["status"])
            self.assertEqual(self.ext(state, page="popup.html"), {
                "name": "Kubek ceramiczny 300 ml",
                "tiles": ["kubek-przod.png", "kubek-bok.jpg"],
                "checked": 2,
                "status": "Photos in the message: 2.",
                "send": "Send to AsOne (2)",
            })
            self.ext(
                """
const boxes = document.querySelectorAll(".tile input");
boxes[1].click();
document.getElementById("product-name").value = "Kubek biały 300 ml";
document.getElementById("send").click();
""",
                page="popup.html",
            )
            WebDriverWait(self.driver, 10).until(lambda _: "Sent" in self.ext(state, page="popup.html")["status"])
            self.assertEqual(self.ext(state, page="popup.html")["status"], "Sent to AsOne: 1 photo.")
            # Ptaszek tylko przy zdjęciu, które doszło.
            marked = "return [...document.querySelectorAll('.tile.sent')].map((t) => t.title);"
            self.assertEqual(self.ext(marked, page="popup.html"), ["kubek-przod.png"])

            # To samo zdjęcie jeszcze raz: AsOne już je ma.
            Receiver.duplicates = 1
            self.ext("document.getElementById('status').textContent = ''; document.getElementById('send').click();",
                     page="popup.html")
            WebDriverWait(self.driver, 10).until(lambda _: "Sent" in self.ext(state, page="popup.html")["status"])
            self.assertEqual(self.ext(state, page="popup.html")["status"],
                             "Sent to AsOne: 1 photo. Already in AsOne: 1.")
            self.assertEqual(self.ext(marked, page="popup.html"), ["kubek-przod.png"])
        finally:
            self.close_tab("popup.html")
            self.ext("await messenger.tabs.remove(args[0]);", tab)
        sent = [e for e in Receiver.log if e["method"] == "POST" and e["path"] == "/open"]
        self.assertEqual(len(sent), 2)
        self.assertEqual(sent[0]["body"]["name"], "Kubek biały 300 ml")
        self.assertEqual([(i["filename"], base64.b64decode(i["data_base64"])) for i in sent[0]["body"]["images"]],
                         [("kubek-przod.png", PNG)])

    def test_okienko_krotkie_nazwy_i_rozciaganie(self):
        """Długa nazwa pliku skrócona w środku (pełna w podpowiedzi). Dwuklik w prawy dolny róg rozciąga okienko
        pionowo na pełną wysokość, drugi wraca do rozmiaru domyślnego; oba stany są zapamiętane."""
        long = "zaslona-welwetowa-musztardowa-z-polyskiem-140x250-cm-przelotka-samanta-374435-2b1050-3.webp"
        tab = self.open_message(eml("Zasłona", [("image/png", long, "attachment", PNG)]))
        self.open_tab("popup.html", background=True)
        size = """
return {
  height: document.body.style.getPropertyValue("--popup-height"),
  stored: (await messenger.storage.local.get("popupSize")).popupSize ?? null,
};
"""
        dblclick = "document.getElementById('resize-grip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));"
        try:
            WebDriverWait(self.driver, 20).until(lambda _: self.ext(self.POPUP_STATE, page="popup.html")["tiles"])
            caption = self.ext(
                "const c = document.querySelector('.caption'); return [c.textContent, c.title];", page="popup.html"
            )
            self.assertEqual(caption, ["zaslo…50-3.webp", long])
            self.assertEqual(self.ext(size, page="popup.html"), {"height": "", "stored": None})

            # Strona wyższa niż panel: bez paska przewijania całej strony – nakładany pasek przy prawej
            # krawędzi zasłaniałby uchwyt w rogu.
            scrollbars = self.ext(
                """
document.body.style.minHeight = "2000px";
const html = document.documentElement;
const result = [innerWidth - html.clientWidth, innerHeight - html.clientHeight];
document.body.style.minHeight = "";
return result;
""",
                page="popup.html",
            )
            self.assertEqual(scrollbars, [0, 0])

            self.ext(dblclick, page="popup.html")
            stretched = {"height": "600px", "stored": {"width": 420, "height": 600, "before": None}}
            WebDriverWait(self.driver, 10).until(lambda _: self.ext(size, page="popup.html") == stretched)

            # Po ponownym otwarciu okienko jest nadal rozciągnięte, a dwuklik przywraca rozmiar domyślny.
            self.close_tab("popup.html")
            self.open_tab("popup.html", background=True)
            WebDriverWait(self.driver, 10).until(lambda _: self.ext(size, page="popup.html") == stretched)
            self.ext(dblclick, page="popup.html")
            WebDriverWait(self.driver, 10).until(
                lambda _: self.ext(size, page="popup.html") == {"height": "", "stored": None}
            )

            # Najmniejsze okienko: lista zdjęć się kurczy (i przewija), a przycisk wysyłki zostaje widoczny.
            self.ext("await messenger.storage.local.set({ popupSize: { width: 360, height: 260 } });")
            self.close_tab("popup.html")
            self.open_tab("popup.html", background=True)
            smallest = """
const body = document.body.getBoundingClientRect();
const send = document.getElementById("send").getBoundingClientRect();
const images = document.getElementById("images").getBoundingClientRect();
return { height: Math.round(body.height), sendVisible: send.bottom <= body.bottom + 0.5, images: images.height > 30 };
"""
            WebDriverWait(self.driver, 10).until(
                lambda _: self.ext(size, page="popup.html")["height"] == "260px"
                and self.ext(self.POPUP_STATE, page="popup.html")["tiles"]
            )
            self.assertEqual(self.ext(smallest, page="popup.html"), {"height": 260, "sendVisible": True, "images": True})
        finally:
            self.close_tab("popup.html")
            self.ext("await messenger.storage.local.remove('popupSize'); await messenger.tabs.remove(args[0]);", tab)

    def test_czesciowa_wysylka(self):
        """101 zdjęć to dwa zgłoszenia. Gdy drugie się nie uda, okienko odznacza 100 zdjęć, które już doszły –
        także otwarte ponownie (zamyka się, gdy AsOne wysuwa się na wierzch). Ponowienie wysyła tylko brakujące."""
        self.ext("await chrome.storage.local.set({ token: args[0] });", TOKEN)
        Receiver.open_limit = 1
        # Pierwsze zgłoszenie: AsOne miał już 2 z tych zdjęć – liczba widoczna także przy błędzie drugiego.
        Receiver.duplicates = 2
        tab = self.open_message(eml("Kubek", [("image/png", f"kubek-{i:03}.png", "attachment", PNG) for i in range(101)]))
        state = self.POPUP_STATE

        def reopen(expected_status: str) -> dict:
            self.close_tab("popup.html")
            self.open_tab("popup.html", background=True)
            WebDriverWait(self.driver, 20).until(lambda _: self.ext(state, page="popup.html")["status"] == expected_status)
            return self.ext(state, page="popup.html")

        self.open_tab("popup.html", background=True)
        try:
            WebDriverWait(self.driver, 20).until(lambda _: "Photos in the message" in self.ext(state, page="popup.html")["status"])
            self.ext("document.getElementById('send').click();", page="popup.html")
            WebDriverWait(self.driver, 20).until(lambda _: "Brak miejsca" in self.ext(state, page="popup.html")["status"])
            Receiver.duplicates = 0
            result = self.ext(state, page="popup.html")
            self.assertEqual(result["status"], "Brak miejsca na dysku Already delivered: 100 photos (deselected). Already in AsOne: 2.")
            self.assertEqual((result["checked"], result["send"]), (1, "Send to AsOne (1)"))
            self.assertEqual(result["tiles"][-1], "kubek-100.png")
            self.assertEqual(self.ext("return document.querySelector('.tile:last-child input').checked;", page="popup.html"), True)

            # Okienko otwarte ponownie pamięta, co doszło. Zanim odznaczy (101 załączników czyta się kilka
            # sekund), przycisk jest zablokowany także po zmianie zaznaczenia. Odczytu załączników w Thunderbirdzie
            # nie da się z testu wstrzymać: sonda, która trafi już po wczytaniu, próbuje z nowym okienkiem.
            probe = """
const images = document.getElementById("images");
const first = () => images.querySelector(".tile input");
if (!first()) {
  await new Promise((resolve) => {
    new MutationObserver((_, observer) => {
      if (first()) {
        observer.disconnect();
        resolve();
      }
    }).observe(images, { childList: true });
  });
}
if (document.getElementById("status").textContent !== "Loading attachments…") {
  return "za późno";
}
// Odznaczenie i ponowne zaznaczenie: przycisk sprawdzony przy co najmniej jednym zaznaczonym zdjęciu (bez
// zaznaczonych jest zablokowany i tak). Bez `await` – wczytywanie trwa dalej.
const box = first();
const toggle = () => {
  box.checked = !box.checked;
  box.dispatchEvent(new Event("change"));
};
toggle();
toggle();
if (images.querySelectorAll(".tile input:checked").length === 0) {
  return "nic nie zaznaczone";
}
return document.getElementById("send").disabled;
"""
            for _ in range(5):
                self.close_tab("popup.html")
                self.open_tab("popup.html", background=True)
                while_loading = self.ext(probe, page="popup.html")
                if while_loading != "za późno":
                    break
            self.assertIs(while_loading, True)
            expected = "Photos in the message: 101. Already sent to AsOne: 100 photos (deselected)."
            WebDriverWait(self.driver, 20).until(lambda _: self.ext(state, page="popup.html")["status"] == expected)
            result = self.ext(state, page="popup.html")
            self.assertEqual(result["checked"], 1)
            self.assertEqual(self.ext("return document.querySelector('.tile:last-child input').checked;", page="popup.html"), True)
            # Ptaszki przy zdjęciach, które doszły, także po ponownym otwarciu okienka.
            marks = "return [document.querySelectorAll('.tile.sent').length, !!document.querySelector('.tile:last-child.sent')];"
            self.assertEqual(self.ext(marks, page="popup.html"), [100, False])

            # Ponowienie wysyła tylko brakujące; potem odznaczone są wszystkie – doszły.
            Receiver.open_limit = None
            self.ext("document.getElementById('send').click();", page="popup.html")
            WebDriverWait(self.driver, 20).until(lambda _: self.ext(state, page="popup.html")["status"] == "Sent to AsOne: 1 photo.")
            self.assertEqual(reopen("Photos in the message: 101. Already sent to AsOne: 101 photos (deselected).")["checked"], 0)
        finally:
            self.close_tab("popup.html")
            self.ext("await messenger.storage.session.clear(); await messenger.tabs.remove(args[0]);", tab)
        sent = [e for e in Receiver.log if e["method"] == "POST" and e["path"] == "/open"]
        self.assertEqual([len(e["body"]["images"]) for e in sent], [100, 1, 1])
        self.assertEqual(sent[-1]["body"]["images"][0]["filename"], "kubek-100.png")

    def test_okienko_otwarte_w_trakcie_wysylki(self):
        """Okienko zamknięte w trakcie wysyłki i otwarte ponownie: czeka na koniec, potem odznacza to, co doszło.
        Druga wysyłka z tej samej wiadomości nie rusza, dopóki trwa pierwsza."""
        self.ext("await chrome.storage.local.set({ token: args[0] });", TOKEN)
        gate = Receiver.open_gate = threading.Event()
        tab = self.open_message(eml("Kubek", [("image/png", f"kubek-{i}.png", "attachment", PNG) for i in range(3)]))
        state = self.POPUP_STATE
        self.open_tab("popup.html", background=True)
        try:
            WebDriverWait(self.driver, 20).until(lambda _: self.ext(state, page="popup.html")["status"] == "Photos in the message: 3.")
            self.ext("document.getElementById('send').click();", page="popup.html")
            self.close_tab("popup.html")
            self.open_tab("popup.html", background=True)
            WebDriverWait(self.driver, 10).until(
                lambda _: self.ext(state, page="popup.html")["status"] == "Photos from this message are being sent to AsOne…"
            )
            self.assertEqual(self.ext("return document.getElementById('send').disabled;", page="popup.html"), True)
            parallel = self.ext(
                """
const [message] = (await messenger.messageDisplay.getDisplayedMessages(args[0])).messages;
const { ok, error } = await messenger.runtime.sendMessage({
  type: "sendAttachments", messageId: message.id, partNames: ["1.2"], name: "Kubek",
});
return { ok, message: error };
""",
                tab,
            )
            self.assertEqual(parallel, {"ok": False, "message": "Photos from this message are still being sent – wait until it finishes."})
            gate.set()
            WebDriverWait(self.driver, 20).until(
                lambda _: self.ext(state, page="popup.html")["status"]
                == "Photos in the message: 3. Already sent to AsOne: 3 photos (deselected)."
            )
            result = self.ext(state, page="popup.html")
            self.assertEqual((result["checked"], result["send"]), (0, "Send to AsOne"))
        finally:
            gate.set()
            self.close_tab("popup.html")
            self.ext("await messenger.storage.session.clear(); await messenger.tabs.remove(args[0]);", tab)
        sent = [e for e in Receiver.log if e["method"] == "POST" and e["path"] == "/open"]
        self.assertEqual(len(sent), 1)


if __name__ == "__main__":
    unittest.main()
