# Pakowanie i wysyłka dodatków do sklepów

Z jednego źródła (`chrome-asone/` i `thunderbird-asone/`) powstają trzy osobne, powtarzalne
paczki dopasowane do wymagań walidatorów poszczególnych sklepów:

```bash
tools/paczki/spakuj.sh
```

Gotowe pliki trafiają do `.cache/paczki/` (poza gitem):

| Paczka | Sklep / przeglądarki | Różnica w `manifest.json` |
|---|---|---|
| `asone-thunderbird-0.1.0.xpi` | **addons.thunderbird.net** (oraz instalacja z pliku `.xpi`) | Bez zmian względem `thunderbird-asone/manifest.json` (`mail@asone.lmk.one`) |
| `asone-firefox-0.1.0.xpi` | **addons.mozilla.org** (Firefox 140+) | Usunięte `background.service_worker` (zostają `background.scripts` i `browser_specific_settings` dla `open@asone.lmk.one`) |
| `asone-chromium-0.1.0.zip` | **Chrome Web Store** (Chrome, Brave, Edge, Vivaldi, Opera, Chromium) | Usunięte `background.scripts` oraz `browser_specific_settings` (zostaje `background.service_worker`) |

Rozpakowany katalog `chrome-asone/` zachowuje oba klucze, dzięki czemu w trybie programisty
działa bezpośrednio zarówno w przeglądarkach na Chromium, jak i w Firefoksie. Przy pakowaniu
`tools/paczki/spakuj.py` rozdziela manifest automatycznie, bo walidator Chrome Web Store odrzuca
`background.scripts` w Manifest V3, a Mozilla ostrzega na `service_worker`.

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
- **Krótka notatka dla recenzenta (Notes for Reviewers):**

> This extension works only as a local companion for the free, open-source desktop product photo editor AsOne (https://asone.lmk.one/).
> All transfers of selected images/attachments and product titles to the desktop app are hardcoded-restricted to local loopback addresses (`http://127.0.0.1:<port>` or `http://localhost:<port>`) and authenticated with a per-extension pairing token approved manually inside the desktop app. (In the browser extension, fetching the user-selected images directly from the active page/CDN occurs strictly inside the browser before forwarding them locally to AsOne.)
>
> Steps to test without installing the AsOne desktop app:
> 1. Load the extension and open any page with images, then click the toolbar icon — the popup detects the product gallery and lets you adjust the title.
> 2. To test pairing (`POST /pair`), health check (`GET /health`), and sending (`POST /open`) standalone without AsOne installed, start the included pure-Python mock loopback receiver from the repository:
>    `python3 tests/odbiornik_testowy.py`
>    Then click **Połącz z AsOne** in the extension Options (the mock issues a test token immediately) and send selected images from the popup or context menu — the mock prints received payloads in the terminal without saving files.
> 3. Note: `bridge/asone_bridge.py` is a separate optional host bridge for Linux when AsOne is closed; it does not implement `/pair`, requires pasting a token manually into Options -> Zaawansowane, and expects the `asone` desktop binary to be installed.
> 4. Alternatively, install and run the AsOne desktop app with "Preferences -> Browser add-ons -> Receive photos from browser" enabled, then click "Połącz z AsOne" in extension Options and "Zezwól" in AsOne.
