# Polityka prywatności — dodatki AsOne

Dotyczy obu dodatków z tego repozytorium:
- **AsOne — Otwórz w AsOne** (Chrome, Brave, Edge, Vivaldi, Opera, Chromium, Firefox),
- **AsOne — Zdjęcia z poczty** (Thunderbird).

## Jakie dane przetwarzają dodatki i dokąd trafiają

- **Brak serwerów zewnętrznych i telemetrii:** dodatki nie zbierają żadnych statystyk, analityki,
  identyfikatorów reklamowych ani raportów błędów i nie łączą się z żadnym serwerem autora ani firm
  trzecich.
- **Wyłącznie lokalne połączenie z programem AsOne na komputerze użytkownika:** wszystkie zapytania
  wysyłane są wyłącznie na adres lokalny tego samego komputera (`http://127.0.0.1:<port>` albo
  `http://localhost:<port>`). Inne adresy (w tym domeny zewnętrzne oraz inne adresy IP) są twardo
  blokowane w kodzie przed zapisem i przed wysłaniem, a żądania z tokenem blokują przekierowania.
- **Działanie wyłącznie na wyraźne polecenie użytkownika:**
  - *AsOne — Otwórz w AsOne*: po kliknięciu ikony dodatku albo pozycji menu kontekstowego skrypt
    odczytuje w aktywnej karcie adresy obrazów i proponowaną nazwę produktu, sprawdza ewentualne
    większe warianty i po kliknięciu **Otwórz zaznaczone w AsOne** / **Otwórz obraz w AsOne** /
    **Wyślij do AsOne** przekazuje wybrane obrazy i nazwę do lokalnego programu AsOne.
  - *AsOne — Zdjęcia z poczty*: po kliknięciu przycisku przy wiadomości albo menu na załączniku
    odczytuje wyłącznie załączniki graficzne oraz temat otwartej wiadomości i przekazuje je do
    lokalnego programu AsOne.
- **Zgoda i token parowania:** przed pierwszym przesłaniem użytkownik klika **Połącz z AsOne** w Opcjach
  dodatku i zatwierdza połączenie przyciskiem **Zezwól** w oknie programu AsOne. Token ważny jest
  wyłącznie dla tego jednego dodatku i można go w każdej chwili cofnąć w *Preferencje › Dodatki
  przeglądarki › Usuń*.
- **Dane przechowywane w przeglądarce / Thunderbirdzie:**
  - `storage.local`: lokalny adres mostka/odbiornika (`127.0.0.1` / `localhost`), token parowania
    oraz ostatnio użyty rozmiar okienka dodatku (`popupSize`).
  - `storage.session` (czyszczone przy zamknięciu karty lub programu): ostatnio wysłana nazwa
    produktu oraz adresy/identyfikatory zdjęć wysłanych w bieżącej sesji (ptaszek `✓`).

---

# Privacy Policy — AsOne Add-ons (English)

Applies to both add-ons in this repository:
- **AsOne — Otwórz w AsOne** (Chrome, Brave, Edge, Vivaldi, Opera, Chromium, Firefox),
- **AsOne — Zdjęcia z poczty** (Thunderbird).

- **No telemetry, analytics, or remote servers:** neither add-on collects analytics, tracking data,
  or crash reports, and neither transmits any user data to the developer or any third-party server.
- **Loopback-only communication (`127.0.0.1` / `localhost`):** selected images, attachments, and
  optional product titles are sent exclusively to the user's own local desktop instance of **AsOne**
  running on `http://127.0.0.1:<port>` or `http://localhost:<port>`. Any non-loopback host is rejected
  in code before saving settings or sending requests, and HTTP redirects are disallowed (`redirect:
  "error"`).
- **Strictly user-initiated:** scripts run only when the user opens the popup or invokes a context
  menu item, and only the items explicitly selected by the user are transmitted.
- **Explicit pairing consent:** connecting requires clicking **Połącz z AsOne** and confirming
  **Zezwól** inside the local AsOne window, issuing a per-extension token revocable at any time.
- **Local extension storage only:** `storage.local` holds only the local loopback URL, pairing token,
  and popup window size; `storage.session` stores temporary per-tab/per-message product names and
  already-sent image markers until the tab or application closes.
