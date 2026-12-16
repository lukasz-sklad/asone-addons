# Pakowanie i wysyłka dodatków do sklepów

Z jednego źródła (`chrome-asone/` i `thunderbird-asone/`) powstają trzy osobne, powtarzalne
paczki dopasowane do wymagań walidatorów poszczególnych sklepów:

```bash
tools/paczki/spakuj.sh
```

Gotowe pliki trafiają do nowego podkatalogu uruchomienia `.cache/paczki/wydanie-<skrót-HEAD>-<id>/`
(poza gitem, bez nadpisywania wcześniejszych wydań), a skrypt wypisuje dokładne ścieżki wszystkich
trzech paczek:

| Paczka | Sklep / przeglądarki | Różnica w `manifest.json` |
|---|---|---|
| `asone-thunderbird-0.1.0.xpi` | **addons.thunderbird.net** (oraz instalacja z pliku `.xpi`) | Bez zmian względem `thunderbird-asone/manifest.json` (`mail@asone.lmk.one`) |
| `asone-firefox-0.1.0.xpi` | **addons.mozilla.org** (Firefox 140+) | Usunięte `background.service_worker` (zostają `background.scripts` i `browser_specific_settings` dla `open@asone.lmk.one`) |
| `asone-chromium-0.1.0.zip` | **Chrome Web Store** (Chrome, Brave, Edge, Vivaldi, Opera, Chromium) | Usunięte `background.scripts` oraz `browser_specific_settings` (zostaje `background.service_worker`) |

Rozpakowany katalog `chrome-asone/` zachowuje oba klucze, dzięki czemu w trybie programisty
działa bezpośrednio zarówno w przeglądarkach na Chromium, jak i w Firefoksie. Przy pakowaniu
`tools/paczki/spakuj.py` rozdziela manifest automatycznie, bo walidator Chrome Web Store odrzuca
`background.scripts` w Manifest V3, a Mozilla ostrzega na `service_worker`.
Paczki do sklepów (`tools/paczki/spakuj.sh`) budowane są wyłącznie z jednej przypiętej rewizji
`HEAD` w repozytorium Git (niezależnie od ustawienia `core.autocrlf`), a pakowarka dodatkowo
weryfikuje ścisłą listę dozwolonych plików obu dodatków, odwołania z manifestu i HTML oraz
zgodność plików współdzielonych w gotowym archiwum.

Dodatkowe pliki wymagane przy zgłoszeniu:
- Licencje: [LICENSE-MIT](../LICENSE-MIT) / [LICENSE-APACHE](../LICENSE-APACHE)
- Polityka prywatności: [PRIVACY.md](../PRIVACY.md)

---

## Gotowe opisy i uzasadnienia do formularzy sklepów

### 1. Thunderbird (`addons.thunderbird.net`) — `asone-thunderbird-0.1.0.xpi`
- **Identyfikator:** `mail@asone.lmk.one` (wymaga Thunderbirda ≥ 140)
- **Licencja:** MIT / Apache-2.0
- **Uprawnienia:**
  - `messagesRead` — odczyt listy załączników, ich treści oraz tematu otwartej wiadomości wyłącznie po kliknięciu użytkownika.
  - `menus` — dodanie pozycji **Otwórz w AsOne** pod prawym przyciskiem na załącznikach.
  - `storage` — zapisanie lokalnego adresu odbiornika (`127.0.0.1` / `localhost`), tokenu parowania oraz rozmiaru okienka.
- **Data Collection (`personalCommunications`):** zdjęcia i temat wiadomości są przekazywane wyłącznie na lokalny adres loopback (`http://127.0.0.1:47321`) do desktopowego programu **AsOne** na tym samym komputerze po jawnym sparowaniu.

### 2. Firefox (`addons.mozilla.org`, AMO) — `asone-firefox-0.1.0.xpi`
- **Identyfikator:** `open@asone.lmk.one` (wymaga Firefoksa ≥ 140)
- **Licencja:** MIT / Apache-2.0
- **Uprawnienia:**
  - `contextMenus` — pozycje **Otwórz obraz w AsOne** oraz **Wyślij do AsOne: „…”**.
  - `activeTab`, `scripting` — odczyt obrazów oraz tytułu z bieżącej karty i pobranie wybranych plików w kontekście sesji użytkownika po kliknięciu.
  - `storage` — zapisanie lokalnego adresu (`127.0.0.1` / `localhost`), tokenu parowania, rozmiaru okienka oraz listy wysłanych obrazów w sesji karty.
  - `http://127.0.0.1:47321/*` oraz opcjonalne `http(s)://*/*` — komunikacja wyłącznie z lokalnym odbiornikiem AsOne oraz opcjonalne zapytanie o dostęp do zewnętrznej domeny CDN, gdy obraz wymaga pobrania spoza domeny strony.
- **Data Collection (`websiteContent`):** wybrane obrazy i nazwa ze strony opuszczają przeglądarkę wyłącznie na lokalny komputer użytkownika (`127.0.0.1` / `localhost`) po sparowaniu z AsOne.

### 3. Chrome Web Store (Chrome, Brave, Edge, Vivaldi, Opera, Chromium) — `asone-chromium-0.1.0.zip`
- **Jedno rozszerzenie w Chrome Web Store** działa bezpośrednio w Chrome, Brave, Edge (z opcją dodatków ze sklepu Chrome), Vivaldi, Operze i Chromium.
- **Single purpose:** wysyłanie wybranych zdjęć produktów i nazwy ze strony internetowej do lokalnego edytora zdjęć AsOne działającego na komputerze użytkownika.
- **Uzasadnienia uprawnień** (zakładka *Privacy practices*, osobne pole na każde uprawnienie):

| Uprawnienie | Tekst do formularza |
|---|---|
| `contextMenus` | Adds two context menu items: one opens the clicked image in AsOne, the other sends the selected text as the product name. |
| `activeTab` | Reads image addresses and the product title from the current tab, only after the user clicks the toolbar icon or a context menu item. |
| `scripting` | Runs the bundled gallery detection script in the current tab and downloads the selected images with the page's own session. |
| `storage` | Stores the local AsOne address, the pairing token and the popup size. Until the tab is closed, it also keeps the product name and the list of images already sent. |
| Host permissions | `http://127.0.0.1:47321/*` is the AsOne desktop app on the same computer. Access to other sites is optional and requested only when the user sends images hosted on a different domain than the page. |

- **Remote code:** *No, I am not using remote code* — cały kod jest w paczce.
- **Data usage:** zaznacz *Website content* (wybrane obrazy i nazwa produktu trafiają do AsOne na tym samym komputerze).
- **Opis na stronie sklepu:**

> Wybierz zdjęcia produktu na stronie i jednym kliknięciem otwórz je w AsOne – darmowym programie open source do obróbki zdjęć produktowych.
>
> • Kliknij ikonę dodatku: zdjęcia produktu są już zaznaczone, a nazwa wpisana.
> • Dodatek sprawdza większe wersje każdego zdjęcia i wysyła największą, jaką znajdzie.
> • Pojedyncze zdjęcie albo zaznaczoną nazwę wyślesz prawym przyciskiem myszy.
> • Zdjęcia trafiają tylko do programu AsOne na Twoim komputerze. Bez konta, reklam i statystyk.
>
> Potrzebny jest program AsOne (https://asone.lmk.one/) z włączonym odbiorem zdjęć: Preferencje › Dodatki przeglądarki.

- **Grafiki:** ikona 128×128 (`chrome-asone/icons/icon128.png`) i co najmniej jeden zrzut ekranu 1280×800.
- **Krótka notatka dla recenzenta (Notes for Reviewers):**

> This extension works only as a local companion for the free, open-source desktop product photo editor AsOne (https://asone.lmk.one/).
> All transfers of selected images/attachments and product titles to the desktop app are hardcoded-restricted to local loopback addresses (`http://127.0.0.1:<port>` or `http://localhost:<port>`) and authenticated either with a per-extension pairing token approved via **Zezwól** inside AsOne (0.1.38+) or with a shared token pasted manually in Options -> Zaawansowane (AsOne 0.1.37 or the optional `asone-bridge` host service). (In the browser extension, fetching gallery thumbnails and user-selected images directly from the active page/CDN occurs inside the browser before forwarding them locally to AsOne.)
>
> Steps to test without installing the AsOne desktop app (use a clean/test browser profile if you also use AsOne locally):
> 1. Load the extension and open any page with images, then click the toolbar icon — the popup detects the product gallery and lets you adjust the title.
> 2. To test pairing (`POST /pair`), connection check (`GET /health`), and sending (`POST /open`) standalone without AsOne installed, clone or download `tests/odbiornik_testowy.py` from the public source repository (`https://github.com/lukasz-sklad/asone-addons`, since store `.zip`/`.xpi` packages contain only extension runtime files):
>    `git clone https://github.com/lukasz-sklad/asone-addons.git && cd asone-addons && python3 tests/odbiornik_testowy.py`
>    By default `odbiornik_testowy.py` binds a free ephemeral loopback port (`http://127.0.0.1:<port>`, different from production port `47321`, so it cannot interfere with a running AsOne instance). *(If you explicitly want to test on the default `http://127.0.0.1:47321` URL without changing settings, stop AsOne / `asone-bridge` first and pass `--port 47321 --allow-default-port`.)*
>    Then in your test browser/Thunderbird profile:
>    - open extension Options, expand **Zaawansowane**, paste the `http://127.0.0.1:<port>` address printed by the script (or keep `http://127.0.0.1:47321` if started with `--allow-default-port`), and click **Połącz z AsOne** (`POST /pair`, issues a test token immediately),
>    - click **Testuj połączenie** (`GET /health`, verifies the token and mock status),
>    - send selected images/attachments from the popup or context menu (`POST /open`) — the terminal prints the paired browser/addon info and the received product `name` and `images` count without writing files to disk.
> 3. Note: `bridge/asone_bridge.py` is a separate optional host bridge for Linux when AsOne is closed; it does not implement `/pair`, requires pasting a token manually into Options -> Zaawansowane, and expects the `asone` desktop binary to be installed.
> 4. Alternatively, install and run the AsOne desktop app with "Preferences -> Browser add-ons -> Receive photos from browser" enabled, then click "Połącz z AsOne" in extension Options and "Zezwól" in AsOne.
