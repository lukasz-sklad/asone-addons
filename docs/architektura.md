# Architektura

## Części

| Część | Gdzie działa | Zadanie |
|---|---|---|
| Dodatek (`chrome-asone/`) | przeglądarka (Chrome, Brave, Chromium; także z Flatpaka) | wybór zdjęć i nazwy na stronie, pobranie największej wersji każdego zdjęcia z sesją przeglądarki |
| AsOne | system, `127.0.0.1:47321` (Preferencje › Dodatki przeglądarki) | przyjęcie zdjęć i nazwy, zapis w folderze produktu i otwarcie w oknie; na Linuksie i FreeBSD także przy zamkniętym oknie (mostek na stałe AsOne) |

## Przepływ danych

```
strona sklepu ──(DOM)──▶ content.js + gallery.js ──▶ popup.js ──(chrome.runtime)──▶ background.js
                                                                                    │
                  pobieranie wariantów w karcie (fetch z ciasteczkami strony) ◀─────┤
                                                                                    │
                                    POST /open (JSON: nazwa + obrazy base64) ◀──────┘
                                                   │
                                                   ▼
                                     AsOne: zapis w Pobrane/AsOne/<nazwa>/…
                                                   │
                                                   ▼
                                     zdjęcia i nazwa w oknie AsOne
```

1. Popup wstrzykuje do aktywnej karty `image_variants.js`, `gallery.js` i `content.js`
   (`chrome.scripting.executeScript`). Wynik to proponowana nazwa, lista obrazów strony i galeria produktu.
2. Użytkownik wybiera zdjęcia. Popup wysyła do workera `sendToAsOne` z adresami i znanymi wariantami adresów.
3. Worker (`background.js`) dla każdego zdjęcia buduje listę kandydatów (większe wersje adresu), pobiera je
   w karcie strony – z jej ciasteczkami, więc działają też sklepy i hurtownie za logowaniem – odczytuje
   wymiary z bajtów i wybiera największy poprawny obraz.
4. Worker wysyła obrazy (base64) i nazwę pod `http://127.0.0.1:47321`: `POST /open`. Odbiera je otwarte okno
   AsOne (Preferencje › Dodatki przeglądarki) albo, na Linuksie i FreeBSD, mostek na stałe AsOne, który przekazuje
   je do okna.
5. AsOne sprawdza żądanie i format obrazów, zapisuje zdjęcia w folderze produktu i od razu je otwiera.

Token do AsOne dodatek dostaje przez parowanie: „Połącz z AsOne” w Opcjach (`POST /pair`), zgoda w oknie AsOne,
osobny token dla każdego dodatku. Szczegóły odbiornika: `docs/integracje.md` w repozytorium AsOne.

Menu kontekstowe („Otwórz obraz w AsOne” i `Wyślij do AsOne: "<zaznaczona nazwa>"`) idą tą samą drogą od kroku 3.

## Dlaczego HTTP na `127.0.0.1`, a nie Native Messaging

Na SteamOS przeglądarki są instalowane jako Flatpak i działają w piaskownicy. Program Native Messaging
uruchamiany przez przeglądarkę startowałby wewnątrz tej piaskownicy i nie miałby dostępu do `asone` w systemie
bez osłabiania izolacji przeglądarki. AsOne działa poza piaskownicą, a przeglądarka łączy
się z nim przez sieć lokalną – to działa tak samo w przeglądarce z Flatpaka i w zwykłej instalacji.

## Bezpieczeństwo

Szczegóły odbiornika opisuje `docs/integracje.md` w repozytorium AsOne. W skrócie:

- AsOne nasłuchuje wyłącznie na `127.0.0.1` (bez dostępu z sieci) i przyjmuje tylko nagłówek `Host`
  z `127.0.0.1` albo `localhost`.
- Każde żądanie poza `/pair` wymaga tokenu `X-AsOne-Token`. Każdy dodatek dostaje własny token po zgodzie w oknie
  AsOne; token działa tylko z `Origin` tego dodatku, a AsOne przechowuje tylko jego skrót SHA-256.
- `POST` przyjmuje tylko nagłówek `Origin: chrome-extension://…` albo (Firefox, Thunderbird) `moz-extension://<uuid>`;
  strona internetowa dostaje 403.
  `GET /health` dopuszcza brak nagłówka `Origin` (przeglądarki go nie dodają do GET z workera dodatku),
  ale obcy `Origin` też odrzuca.
- Obrazy są rozpoznawane po zawartości, nie po nazwie ani typie MIME. Pliki nigdy nie są nadpisywane.
- Dodatek ma stałe uprawnienie tylko do adresu AsOne. Dostęp do innych domen (`optional_host_permissions`) prosi
  przy wysyłce, gdy zdjęcia leżą na innym serwerze niż strona.
- Treści ze stron trafiają do okienka wyłącznie przez `textContent` i API DOM, nigdy przez `innerHTML`.

## Limity

| Limit | Wartość | Gdzie |
|---|---|---|
| zdjęć w jednej wysyłce | 100 | `background.js`, `popup.js`, AsOne |
| rozmiar jednego pobranego wariantu | 64 MiB | `background.js` (`MAX_CANDIDATE_BYTES`) |
| czas pobrania jednego wariantu | 12 s | `background.js` (`FETCH_TIMEOUT_MS`) |
| równoległe pobierania zdjęć | 3 | `background.js` (`BATCH_CONCURRENCY`) |
| kandydatów (wersji adresu) na zdjęcie | 6, w tym 2 miejsca dla adresów znalezionych na stronie | `image_variants.js` |
| rozmiar żądania `POST /open` | 128 MiB | AsOne |
