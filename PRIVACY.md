# Polityka prywatności — dodatki AsOne

Dotyczy obu dodatków z tego repozytorium:
- **AsOne — Otwórz w AsOne** (Chrome, Brave, Edge, Vivaldi, Opera, Chromium, Firefox),
- **AsOne — Zdjęcia z poczty** (Thunderbird).

## Jakie dane przetwarzają dodatki i dokąd trafiają

- **Brak serwerów autora, telemetrii i analityki:** dodatki nie zbierają żadnych statystyk,
  analityki, identyfikatorów reklamowych ani raportów błędów i nie łączą się z żadnym serwerem
  autora ani podmiotów trzecich w celach śledzenia.
- **Przekazywanie wybranych danych wyłącznie do lokalnego programu AsOne (`127.0.0.1` / `localhost`):**
  wszystkie zapytania wysyłające obrazy, załączniki lub nazwę produktu do programu AsOne (albo
  lokalnego mostka) są twardo ograniczone w kodzie do adresu pętli zwrotnej na tym samym
  komputerze (`http://127.0.0.1:<port>` albo `http://localhost:<port>`). Inne adresy (w tym domeny
  zewnętrzne i inne adresy IP) są odrzucane przed zapisem i przed wysłaniem, a żądania z tokenem
  blokują przekierowania (`redirect: "error"`).
- **Wyświetlanie miniatur i pobieranie obrazów ze stron/CDN (tylko dodatek przeglądarkowy):**
  - Samo otwarcie okienka dodatku *AsOne — Otwórz w AsOne* renderuje podgląd miniatur zdjęć ze
    strony pod ich zdalnymi adresami URL, więc przeglądarka może pobrać te miniatury w celu
    wyświetlenia galerii jeszcze przed kliknięciem wysyłki.
  - Po kliknięciu wysyłki (albo **Otwórz obraz w AsOne** z menu kontekstowego) dodatek pobiera
    wybrane obrazy z podanego adresu URL — niezależnie od tego, czy pochodzą z serwera przeglądanej
    strony, sieci dostarczania treści (CDN), czy z innych zewnętrznych serwerów hostujących obrazy na
    stronie (zgodnie z regułami przeglądarki, sesją karty oraz uprawnieniami
    `optional_host_permissions` zatwierdzonymi przez użytkownika) — wyłącznie po to, aby sprawdzić
    wymiary wariantów i przekazać najlepszy obraz lokalnie do AsOne.
  - Dodatek *AsOne — Zdjęcia z poczty* (Thunderbird) odczytuje wyłącznie załączniki z otwartej
    wiadomości i nie wysyła żadnych zewnętrznych żądań sieciowych.
- **Działanie wyłącznie na wyraźne polecenie użytkownika:**
  - *AsOne — Otwórz w AsOne*: po kliknięciu ikony dodatku albo pozycji menu kontekstowego skrypt
    odczytuje w aktywnej karcie adresy obrazów i proponowaną nazwę produktu, a wybrane obrazy i nazwę
    przekazuje do lokalnego programu AsOne.
  - *AsOne — Zdjęcia z poczty*: po kliknięciu przycisku przy wiadomości albo menu na załączniku
    odczytuje wyłącznie załączniki graficzne oraz temat otwartej wiadomości i przekazuje je do
    lokalnego programu AsOne.
- **Uwierzytelnianie i cofanie dostępu:**
  - **Parowanie z AsOne (0.1.38 i nowszy):** przed pierwszym przesłaniem użytkownik klika **Połącz
    z AsOne** w Opcjach dodatku i zatwierdza połączenie przyciskiem **Zezwól** w oknie programu
    AsOne. Wydany token dotyczy wyłącznie tego jednego dodatku. Dostęp cofa się w programie AsOne
    w *Preferencje › Dodatki przeglądarki › Usuń*, co od razu odcina dodatek po stronie odbiornika;
    osobno użytkownik może lokalnie nadpisać lub wyczyścić pole tokenu w *Opcjach › Zaawansowane*
    i kliknąć **Zapisz** (dopiero kliknięcie **Zapisz** zapisuje pusty token w lokalnym
    `storage.local` przeglądarki lub Thunderbirda i nie powiadamia programu AsOne).
  - **Konfiguracja ręczna w Opcjach › Zaawansowane (AsOne 0.1.37 lub mostek `asone-bridge`):**
    zamiast parowania z przyciskiem *Zezwól* dodatek może korzystać ze wspólnego tokenu skopiowanego
    ręcznie z ustawień AsOne 0.1.37 albo z aktywnego pliku konfiguracji mostka `config.json` (bez
    osobnego tokenu dla każdego dodatku). Aktywną ścieżkę pliku `config.json` mostka wyznacza
    zmienna `ASONE_BRIDGE_CONFIG` (wpisywana do jednostki `asone-bridge.service`), a gdy nie jest
    ustawiona — `${XDG_CONFIG_HOME}/asone-bridge/config.json` lub domyślnie
    `~/.config/asone-bridge/config.json`. Dostęp po stronie odbiornika cofa się na stałe przez
    usunięcie wpisu *Token wklejony ręcznie* w AsOne albo — w przypadku mostka `asone-bridge` —
    przez zmianę wartości `token` w aktywnym `config.json` **i restart mostka `asone-bridge`**
    (mostek wczytuje token do pamięci przy uruchomieniu, więc dotychczasowy token pozostaje ważny
    aż do restartu). Samo zatrzymanie mostka lub wyłączenie usługi
    (`systemctl --user disable --now asone-bridge.service`) bez zmiany `token` w `config.json`
    jedynie tymczasowo wstrzymuje odbiór na czas zatrzymania usługi (ponowne uruchomienie mostka
    lub ponowna instalacja skryptem `install.sh` przy tej samej lokalizacji konfiguracji
    `XDG_CONFIG_HOME` / `~/.config` zachowuje dotychczasowy `token` z `config.json`).
    Osobno można wyczyścić pole tokenu w *Opcjach › Zaawansowane* i kliknąć **Zapisz**, aby
    nadpisać kopię w `storage.local` pustą wartością.
- **Dane przechowywane lokalnie w przeglądarce / Thunderbirdzie:**
  - `storage.local`: lokalny adres odbiornika/mostka (`127.0.0.1` / `localhost`), token oraz
    ostatnio użyty rozmiar okienka dodatku (`popupSize`).
  - `storage.session` w dodatku przeglądarkowym (**usuwane automatycznie po zamknięciu karty** lub
    zakończeniu sesji przeglądarki): zapamiętana nazwa produktu (`tabName`), powiązane **adresy URL
    stron źródłowych** (bez fragmentu `#`, mogą więc zawierać parametry zapytania) oraz **pełne
    adresy URL wysłanych obrazów wraz z parametrami zapytania** używane do oznaczania ptaszkiem `✓`.
  - `storage.session` w dodatku Thunderbirda (**przechowywane w pamięci przez czas trwania sesji
    programu Thunderbird** — nie są usuwane po zamknięciu karty wiadomości, lecz automatycznie po
    zamknięciu Thunderbirda): identyfikatory wysłanych załączników zapisane pod identyfikatorem
    wiadomości (`sentParts:<id wiadomości>`) na potrzeby znaczników `✓`.

---

# Privacy Policy — AsOne Add-ons (English)

Applies to both add-ons in this repository:
- **AsOne — Otwórz w AsOne** (Chrome, Brave, Edge, Vivaldi, Opera, Chromium, Firefox),
- **AsOne — Zdjęcia z poczty** (Thunderbird).

- **No developer servers, telemetry, or analytics:** neither add-on collects analytics, tracking
  data, or crash reports, and neither connects to any developer or third-party tracking server.
- **Loopback-only transmission to the AsOne desktop app (`127.0.0.1` / `localhost`):** all
  requests sending images, attachments, or product titles to AsOne (or the optional local bridge)
  are hardcoded-restricted in code to `http://127.0.0.1:<port>` or `http://localhost:<port>` on the
  user's own computer. Any non-loopback host is rejected before saving or sending, and token-bearing
  requests disallow HTTP redirects (`redirect: "error"`).
- **Thumbnail previews & fetching selected images from pages/CDNs (browser add-on only):**
  - Opening the *AsOne — Otwórz w AsOne* popup renders gallery thumbnails using the image URLs found
    on the active page, so the browser may fetch those thumbnail images even before clicking send.
  - Upon clicking send (or *Otwórz obraz w AsOne* in the context menu), the add-on fetches selected
    images from their URLs — whether hosted on the active website, a CDN, or any other third-party
    servers referenced on the page (per browser session rules and user-approved
    `optional_host_permissions`) — solely to compare variant dimensions and forward the best image
    locally to AsOne.
  - *AsOne — Zdjęcia z poczty* (Thunderbird) reads only attachments of the currently open message
    and makes zero outbound internet requests.
- **Strictly user-initiated:** scripts run only when the user opens the popup or invokes a context
  menu item.
- **Authentication & revocation:**
  - **Pairing with AsOne (0.1.38+):** clicking **Połącz z AsOne** and confirming **Zezwól** inside
    the local AsOne window issues a per-extension token. Revoking access happens in AsOne under
    *Preferencje › Dodatki przeglądarki › Usuń*, which immediately invalidates the token on the
    receiver; clearing the token field in *Options › Zaawansowane* and clicking **Zapisz** (Save) is
    a separate local action that stores an empty value in `storage.local` only after saving, without
    notifying AsOne.
  - **Manual token in Options › Zaawansowane (AsOne 0.1.37 or `asone-bridge`):** instead of the
    interactive *Zezwól* prompt, users may manually paste the shared token from AsOne 0.1.37 or the
    active `asone-bridge` `config.json` file (no per-extension token is issued). The active
    configuration file path is resolved via `ASONE_BRIDGE_CONFIG` (set in `asone-bridge.service`),
    or otherwise `${XDG_CONFIG_HOME}/asone-bridge/config.json`, falling back to
    `~/.config/asone-bridge/config.json` by default. Permanently revoke access on the receiver by
    removing the manual token entry in AsOne, or for `asone-bridge` by changing `token` in the
    active `config.json` **and restarting `asone-bridge`** (since `asone-bridge` loads the token
    into memory at startup, the previous token stays valid until the bridge is restarted). Merely
    stopping `asone-bridge` or disabling its unit (`systemctl --user disable --now
    asone-bridge.service`) without rotating `token` in `config.json` only suspends access while the
    service remains stopped (restarting the bridge or re-running `install.sh` with the same
    `XDG_CONFIG_HOME` / `~/.config` configuration location preserves the existing token in
    `config.json`). Separately, clearing the token field in *Options › Zaawansowane* and
    clicking **Zapisz** (Save) overwrites the local copy in `storage.local` with an empty token.
- **Local extension storage only:**
  - `storage.local`: local loopback URL (`127.0.0.1` / `localhost`), token, and popup window size
    (`popupSize`).
  - `storage.session` in the browser add-on (**cleared automatically when the tab closes** or the
    browser session ends): remembered product names (`tabName`), associated **source page URLs**
    (normalized without `#`, so they may contain query parameters), and **full URLs of sent images
    (including query parameters)** for `✓` sent markers.
  - `storage.session` in the Thunderbird add-on (**retained for the duration of the Thunderbird
    application session**, not cleared on closing a message tab, cleared automatically when
    Thunderbird closes): sent attachment part identifiers keyed by message ID (`sentParts:<messageId>`)
    for `✓` markers.
