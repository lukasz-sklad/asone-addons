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
- **Pobieranie obrazów ze stron i serwerów CDN (tylko dodatek przeglądarkowy):** po kliknięciu
  wysyłki przez użytkownika dodatek *AsOne — Otwórz w AsOne* pobiera wybrane obrazy bezpośrednio
  z serwera przeglądanej strony lub powiązanego serwera CDN (zgodnie z regułami przeglądarki,
  sesją karty oraz uprawnieniami `optional_host_permissions` zatwierdzonymi przez użytkownika),
  wyłącznie po to, aby sprawdzić wymiary wariantów i przekazać najlepszy obraz lokalnie do AsOne.
  Dodatek *AsOne — Zdjęcia z poczty* (Thunderbird) odczytuje wyłącznie załączniki z otwartej
  wiadomości i nie wysyła żadnych zewnętrznych żądań sieciowych.
- **Działanie wyłącznie na wyraźne polecenie użytkownika:**
  - *AsOne — Otwórz w AsOne*: po kliknięciu ikony dodatku albo pozycji menu kontekstowego skrypt
    odczytuje w aktywnej karcie adresy obrazów i proponowaną nazwę produktu, a wybrane obrazy i nazwę
    przekazuje do lokalnego programu AsOne.
  - *AsOne — Zdjęcia z poczty*: po kliknięciu przycisku przy wiadomości albo menu na załączniku
    odczytuje wyłącznie załączniki graficzne oraz temat otwartej wiadomości i przekazuje je do
    lokalnego programu AsOne.
- **Zgoda i token parowania:** przed pierwszym przesłaniem użytkownik klika **Połącz z AsOne**
  w Opcjach dodatku i zatwierdza połączenie przyciskiem **Zezwól** w oknie programu AsOne. Token
  ważny jest wyłącznie dla tego jednego dodatku i można go w każdej chwili cofnąć w *Preferencje ›
  Dodatki przeglądarki › Usuń*.
- **Dane przechowywane w przeglądarce / Thunderbirdzie:**
  - `storage.local`: lokalny adres odbiornika/mostka (`127.0.0.1` / `localhost`), token parowania
    oraz ostatnio użyty rozmiar okienka dodatku (`popupSize`).
  - `storage.session` (czyszczone automatycznie po zamknięciu karty lub programu): ostatnio
    zapamiętana nazwa produktu (`tabName`), powiązane z nią oraz z historią wysłanych zdjęć
    (`✓`) **adresy URL stron źródłowych** (znormalizowane bez fragmentu `#`, mogą więc zawierać
    parametry zapytania URL), a także adresy/identyfikatory załączników wysłanych w bieżącej sesji.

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
- **Fetching selected images from pages and CDNs (browser add-on only):** upon explicit user action,
  *AsOne — Otwórz w AsOne* fetches selected images directly from the active website or its CDN (per
  browser session rules and user-approved `optional_host_permissions`) solely to inspect candidate
  dimensions and forward the highest-resolution image locally to AsOne. *AsOne — Zdjęcia z poczty*
  (Thunderbird) reads only attachments of the currently open message and makes no outbound internet
  requests.
- **Strictly user-initiated & explicit pairing consent:** scripts run only when the user opens the
  popup or invokes a context menu item; connecting requires clicking **Połącz z AsOne** and
  confirming **Zezwól** inside the local AsOne window, issuing a revocable per-extension token.
- **Local extension storage only:**
  - `storage.local`: local loopback URL (`127.0.0.1` / `localhost`), pairing token, and popup
    window size (`popupSize`).
  - `storage.session` (automatically cleared when the tab or application closes): remembered product
    names (`tabName`), sent image markers (`✓`) / attachment IDs, and the associated **source page
    URLs** (normalized without the `#` fragment, which may still include URL query parameters).
