# Architektura

## Części

| Część | Gdzie działa | Zadanie |
|---|---|---|
| Dodatek (`chrome-asone/`) | przeglądarka (Chrome, Brave, Chromium; także z Flatpaka) | wybór zdjęć i nazwy na stronie, pobranie największej wersji każdego zdjęcia z sesją przeglądarki |
| Mostek (`bridge/asone_bridge.py`) | system, usługa `systemd --user`, `127.0.0.1:47321` | przyjęcie zdjęć i nazwy, zapis plików, uruchomienie AsOne |
| AsOne | system | otwiera zdjęcia w działającym oknie (tryb „Jedno okno programu”) i ustawia nazwę produktu (`--name`, AsOne nowszy niż 0.1.36) |

## Przepływ danych

```
strona sklepu ──(DOM)──▶ content.js + gallery.js ──▶ popup.js ──(chrome.runtime)──▶ background.js
                                                                                    │
                  pobieranie wariantów w karcie (fetch z ciasteczkami strony) ◀─────┤
                                                                                    │
                                    POST /open (JSON: nazwa + obrazy base64) ◀──────┘
                                                   │
                                                   ▼
                                     mostek: zapis ~/Downloads/AsOne/<nazwa>/…
                                                   │
                                                   ▼
                                   asone --name "<nazwa>" -- <ścieżki plików>
```

1. Popup wstrzykuje do aktywnej karty `image_variants.js`, `gallery.js` i `content.js`
   (`chrome.scripting.executeScript`). Wynik to proponowana nazwa, lista obrazów strony i galeria produktu.
2. Użytkownik wybiera zdjęcia. Popup wysyła do workera `sendToAsOne` z adresami i znanymi wariantami adresów.
3. Worker (`background.js`) dla każdego zdjęcia buduje listę kandydatów (większe wersje adresu), pobiera je
   w karcie strony – z jej ciasteczkami, więc działają też sklepy i hurtownie za logowaniem – odczytuje
   wymiary z bajtów i wybiera największy poprawny obraz.
4. Worker wysyła obrazy (base64) i nazwę pod `http://127.0.0.1:47321`: `POST /open`. Odbiera je otwarte okno
   AsOne (Preferencje › Dodatki przeglądarki) albo mostek – oba mają to samo API.
5. AsOne zapisuje zdjęcia i od razu je otwiera. Mostek sprawdza żądanie i format obrazów, zapisuje pliki
   i uruchamia `asone`; działające okno AsOne przejmuje zdjęcia i nazwę przez własny kanał IPC programu.

Token do AsOne dodatek dostaje przez parowanie: „Połącz z AsOne” w Opcjach (`POST /pair`), zgoda w oknie AsOne,
osobny token dla każdego dodatku. Szczegóły odbiornika: `docs/integracje.md` w repozytorium AsOne.

Menu kontekstowe („Otwórz obraz w AsOne” i `Wyślij do AsOne: "<zaznaczona nazwa>"`) idą tą samą drogą od kroku 3.

## Dlaczego mostek HTTP na `127.0.0.1`, a nie Native Messaging

Na SteamOS przeglądarki są instalowane jako Flatpak i działają w piaskownicy. Program Native Messaging
uruchamiany przez przeglądarkę startowałby wewnątrz tej piaskownicy i nie miałby dostępu do `asone` w systemie
bez osłabiania izolacji przeglądarki. Mostek działa poza piaskownicą jako usługa użytkownika, a przeglądarka łączy
się z nim przez sieć lokalną – to działa tak samo w przeglądarce z Flatpaka i w zwykłej instalacji.

## Bezpieczeństwo

- Mostek nasłuchuje wyłącznie na `127.0.0.1` (bez dostępu z sieci).
- Każde żądanie wymaga tokenu `X-AsOne-Token` (64 znaki szesnastkowe, losowany przy instalacji), porównywanego
  w stałym czasie (`hmac.compare_digest`).
- `POST /open` przyjmuje tylko nagłówek `Origin: chrome-extension://…` albo (Firefox) `moz-extension://<uuid>`;
  strona internetowa dostaje 403.
  `GET /health` dopuszcza brak nagłówka `Origin` (przeglądarki go nie dodają do GET z workera dodatku),
  ale obcy `Origin` też odrzuca.
- Obrazy są rozpoznawane po sygnaturze bajtów, nie po nazwie ani typie MIME. Nazwy plików i katalogów są czyszczone
  z elementów ścieżki, a katalog docelowy musi leżeć w katalogu pobrań (ochrona przed path traversal).
- `asone` jest uruchamiany listą argumentów, bez powłoki; nazwa i ścieżki są oddzielone `--`.
- Konfiguracja z tokenem: `~/.config/asone-bridge/config.json` z prawami `0600` (katalog `0700`).
- Dodatek ma stałe uprawnienie tylko do mostka. Dostęp do innych domen (`optional_host_permissions`) prosi
  przy wysyłce, gdy zdjęcia leżą na innym serwerze niż strona.
- Treści ze stron trafiają do okienka wyłącznie przez `textContent` i API DOM, nigdy przez `innerHTML`.

## Limity

| Limit | Wartość | Gdzie |
|---|---|---|
| zdjęć w jednej wysyłce | 100 | `background.js`, `popup.js`, mostek |
| rozmiar jednego pobranego wariantu | 64 MiB | `background.js` (`MAX_CANDIDATE_BYTES`) |
| czas pobrania jednego wariantu | 12 s | `background.js` (`FETCH_TIMEOUT_MS`) |
| równoległe pobierania zdjęć | 3 | `background.js` (`BATCH_CONCURRENCY`) |
| kandydatów (wersji adresu) na zdjęcie | 6, w tym 2 miejsca dla adresów znalezionych na stronie | `image_variants.js` |
| rozmiar żądania do mostka | 128 MiB | mostek (`MAX_CONTENT_BYTES`) |
