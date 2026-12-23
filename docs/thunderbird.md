# Dodatek do Thunderbirda (`thunderbird-asone/`)

Wysyła do AsOne zdjęcia z załączników otwartej wiadomości, a temat jako nazwę produktu. Odbiornik w AsOne
jest ten sam co dla dodatku przeglądarki: `POST /pair`, `GET /health` i `POST /open` z nagłówkiem
`Origin: moz-extension://<uuid>`. AsOne nie potrzebuje zmian. Thunderbird losuje UUID przy instalacji, więc na liście
w Preferencjach AsOne dodatek jest osobnym połączeniem („Thunderbird, dodatek 0.1.0”).

## Uprawnienia (`manifest.json`)

Manifest V3, Thunderbird 140 lub nowszy (`strict_min_version`), identyfikator `mail@asone.lmk.one`.

| Uprawnienie | Po co |
|---|---|
| `messagesRead` | lista załączników otwartej wiadomości, ich treść (`messages.getAttachmentFile`) i temat |
| `menus` | „Otwórz w AsOne” pod prawym przyciskiem na załączniku i na pasku wszystkich załączników |
| `storage` | adres AsOne i token |

Dodatek nie ma dostępu do stron WWW, kont ani wysyłania poczty. `data_collection_permissions` podaje
`personalCommunications`: treść wiadomości (zdjęcia z załączników) wychodzi z Thunderbirda, choć tylko do AsOne na
tym komputerze – innego adresu dodatek nie przyjmuje (`isLocalBridgeUrl`, opis w [dodatek.md](dodatek.md)). Do AsOne nie są potrzebne uprawnienia do adresów – odbiornik odpowiada z nagłówkami CORS dla `Origin`
dodatku.

## Pliki

- **`background.js` – tło** (strona tła z `background.scripts`, jak w Firefoksie):
  - menu `message_attachments` i `all_message_attachments`. Kliknięcie wysyła zdjęcia spośród zaznaczonych
    załączników, z nazwą z tematu wiadomości wyświetlanej w karcie (`getDisplayedMessages`; `attachment.message`
    to co innego – nagłówek wiadomości, która sama jest załącznikiem);
  - `sendAttachments` (`messageId`, `partNames`, `name`): każdy załącznik z `getAttachmentFile`, format po
    pierwszych bajtach (inne pliki są pomijane), base64 przez `FileReader`, `POST /open`. Więcej niż 100 zdjęć albo
    ok. 90 MiB – kilka zgłoszeń z tą samą nazwą (odbiornik przyjmuje do 100 zdjęć i 128 MiB). Thunderbird podaje
    załącznik jako plik w pamięci, więc zdjęcia są czytane po kolei i dokładane do bieżącego zgłoszenia, które
    wychodzi, gdy następne się w nim nie zmieści – w pamięci jest najwyżej jedno zgłoszenie. Odpowiedź:
    `{ ok, sent, skipped, sentParts, error?, missingToken? }`; `sentParts` to załączniki z przyjętych zgłoszeń,
    także gdy kolejne się nie uda. Po każdym przyjętym zgłoszeniu tło dopisuje jego załączniki do
    `storage.session` (`sentParts:<id wiadomości>`, do zamknięcia Thunderbirda). Druga wysyłka z tej samej
    wiadomości w trakcie pierwszej jest odrzucana; `sendState` mówi okienku, czy wysyłka trwa;
  - `testBridge` dla Opcji;
  - wynik na plakietce przycisku przy wiadomości. Brak tokenu albo 403 otwiera Opcje.
- **`popup.html`/`popup.js` – okienko przycisku przy wiadomości** (`message_display_action`): wiadomość z aktywnej
  karty (`messageDisplay.getDisplayedMessages`), miniatury zdjęć z załączników (TIFF bez miniatury – Thunderbird go
  nie wyświetla), nazwa z tematu do poprawienia i wysyłka zaznaczonych przez tło. Okienko zamyka się, gdy AsOne
  wysuwa się na wierzch – wysyłkę kończy tło.
  - Zdjęcia, które już doszły do AsOne z tej wiadomości, mają ptaszek ✓ (po każdej wysyłce i po ponownym
    otwarciu) i są odznaczone: po błędzie (`sentParts` z odpowiedzi) i po ponownym otwarciu (wpis tła
    w `storage.session`); „Wszystkie” pozwala wysłać je jeszcze raz. Komunikat po wysyłce podaje też, ile zdjęć
    AsOne już miał w folderze produktu (suma pól `duplicates` odpowiedzi), także po częściowej wysyłce. Do końca
    wczytywania przycisk jest zablokowany, także po zmianie zaznaczenia; otwarte w trakcie wysyłki czeka na jej
    koniec.
  - Nazwy plików skrócone w środku do 15 znaków (`shortName`: „zaslo…50-3.webp”), pełne w podpowiedzi; zdjęcie
    wklejone w treść bez nazwy ma podpis „z treści”.
  - Uchwyt w prawym dolnym rogu rozciąga okienko (360 × 260 do 800 × 600 px – więcej Thunderbird nie pokaże),
    a lista zdjęć dostaje więcej kolumn. W najmniejszym kurczy się (i przewija) lista, przycisk wysyłki zostaje. Dwuklik w uchwyt rozciąga je pionowo na pełną wysokość, drugi wraca do
    rozmiaru sprzed rozciągnięcia. Rozmiar jest w `storage.local` (`popupSize`); rozciągnięty niesie poprzedni
    (`before`), więc drugi dwuklik działa także po ponownym otwarciu okienka.
  - Strona okienka się nie przewija (`overflow: hidden`), tylko lista zdjęć. Gdy panel jest choć trochę niższy niż
    strona, pasek przewijania całej strony sięgałby do prawego dolnego rogu i zasłaniał uchwyt. W okienku za niskim
    nawet na nazwę i pasek listy (powiększenie 200 %: Thunderbird nie powiększa już panelu ponad 800 × 600, zostawia
    go w starym rozmiarze, a strona ma 210 × 180 px) przewija się cały środek – nazwa i lista (`.middle`) – a stopka
    zostaje; w wąskim okienku przycisk wysyłki przechodzi do drugiego wiersza.
  - Panel dopasowuje do strony Thunderbird, z opóźnieniem. Strona dopasowuje się do panelu (`fitToPopup`) tylko
    wtedy, gdy ten nie może urosnąć: 250 ms po ostatniej zmianie rozmiaru i bez cofania przycięcia (cofa je dopiero
    nowy rozmiar z uchwytu). Zgłoszenia zmiany rozmiaru bez zmiany (powiększony panel dostaje je co ok. 100 ms)
    dopasowania nie odkładają. Przycinanie od razu (`ResizeObserver`) łapało stary, mały panel, zanim Thunderbird
    go powiększył: zapamiętany rozmiar nie działał, podpisy były ucięte, a panel i strona zmieniały rozmiar
    w kółko (ok. 60 razy na sekundę).
- **`attachments.js`** – same funkcje, testy w Node (`tests/test_attachments.js`):
  - `isImageCandidate`: typ `image/*` albo rozszerzenie zdjęcia (część poczty podaje
    `application/octet-stream`); tylko zwykłe załączniki, bez usuniętych, odłączonych i linków do chmury;
  - `imageFormat`: JPEG, PNG, WebP, AVIF, TIFF i BMP po pierwszych 4 KiB – te, które AsOne otwiera. AVIF jak
    w AsOne: marka `avif`/`avis` główna albo zgodna. GIF, HEIC i pliki z fałszywym rozszerzeniem odpadają;
  - `imageFilename`: nazwa dla AsOne; zdjęcie wklejone w treść (`cid:`) często nie ma nazwy – wtedy
    `zdjecie-<nr>` z rozszerzeniem z formatu;
  - `cleanSubject`: temat bez „Re:”, „Fwd:”, „Fw:”, „Odp:”, „PD:” (także „Re[2]:” i powtórzonych);
  - `startsNewBatch` (czy zdjęcie zaczyna nowe zgłoszenie), `photos` (liczba zdjęć w języku dodatku).
- **Wspólne z dodatkiem przeglądarki** (kopie z `chrome-asone/`): `bridge_client.js`, `pairing.js`, `options.html`,
  `options.js` i ikony. Zmiany robi się w `chrome-asone/`, potem `tools/wspolne.sh --kopiuj`; CI sprawdza, że
  kopie są identyczne. `pairing.js` rozpoznaje Thunderbirda po `Thunderbird/` w nagłówku przeglądarki
  (bez „Firefox/”). Opcje otwierają się w karcie (`options_ui.open_in_tab`).

Zdjęcia wklejone w treść wiadomości (`multipart/related` z `Content-ID`) Thunderbird podaje razem z załącznikami,
więc okienko je pokazuje. Logo ze stopki też – można je odznaczyć.

## Instalacja do testów

- **Na stałe:** `tools/thunderbird/spakuj.sh` tworzy `.cache/thunderbird/asone-thunderbird-<wersja>.xpi`, a w
  Thunderbirdzie **Dodatki i motywy** › ⚙ › **Zainstaluj dodatek z pliku…**. Thunderbird nie wymaga podpisu
  (`xpinstall.signatures.required` = false).
- **Tymczasowo:** w **Dodatkach i motywach** ⚙ › debugowanie dodatków (`about:debugging`), potem **Załaduj
  tymczasowy dodatek…** i `thunderbird-asone/manifest.json`. Thunderbird usuwa taki dodatek po zamknięciu.

## Test

`tests/thunderbird/test_thunderbird.py`, uruchamiany przez `tools/thunderbird/uruchom.sh`: Thunderbird ESR z Debiana
bez okna w kontenerze Podman, bez sieci.

- **Uruchomienie:** geckodriver nie uruchamia Thunderbirda („not a Firefox executable”), więc test uruchamia go
  sam z Marionette na wolnym porcie, a geckodriver się podłącza (`--connect-existing`).
- **Dostęp do stron dodatku:** Selenium nie widzi kart Thunderbirda jako okien. Strony dodatku są w głównym
  procesie (`extensions.webextensions.remote` = false), a kod testu wykonuje się z poziomu Thunderbirda
  w piaskownicy z uprawnieniami strony dodatku (`Cu.Sandbox`). Inaczej obiekty z kodu Thunderbirda nie mogą trafić
  do API dodatku.
- **Wiadomości:** pliki `.eml` otwierane przez `messageDisplay.open({ file })`, bez konta pocztowego.
- **Okienko:** przy dodatkach w głównym procesie Thunderbird nie wczytuje panelu okienka (także z ekranem), więc
  test otwiera `popup.html` jako kartę w tle. Aktywna zostaje karta z wiadomością, którą okienko znajduje tak jak
  po kliknięciu przycisku. Rozmiar prawdziwego panelu sprawdza osobny test na wirtualnym ekranie
  ([testy.md](testy.md#okienko-w-prawdziwym-panelu)); przeciąganie uchwytu – ręcznie.
- **Sprawdza:**
  - manifest bez ostrzeżeń;
  - „Połącz z AsOne” (`Origin`, nazwa „Thunderbird”, token) i test połączenia;
  - wysyłkę wszystkich załączników: zdjęcia z nazwą z tematu (także wklejone, bez nazwy), a GIF, PDF i PDF
    udający JPEG pominięte;
  - okienko: miniatury, nazwę z tematu, wysyłkę tylko zaznaczonych z poprawioną nazwą;
  - 101 zdjęć (dwa zgłoszenia), gdy AsOne odrzuci drugie: okienko odznacza 100 zdjęć, które już doszły, także
    otwarte ponownie (do końca wczytywania przycisk zablokowany także po zmianie zaznaczenia); ponowienie wysyła
    tylko brakujące, potem odznaczone są wszystkie;
  - okienko zamknięte w trakcie wysyłki i otwarte ponownie: „Trwa wysyłka…” z zablokowanym przyciskiem, druga
    wysyłka z tej wiadomości odrzucona, po końcu odznaczone to, co doszło;
  - skróconą nazwę długiego pliku, brak paska przewijania całej strony przy treści wyższej niż panel i dwuklik
    w uchwyt: pełna wysokość, po ponownym otwarciu nadal, drugi dwuklik – rozmiar domyślny; w najmniejszym
    okienku (360 × 260) przycisk wysyłki widoczny.
- **Udawany AsOne** działa na losowym porcie, innym niż 47321.

Menu pod prawym przyciskiem sprawdza się ręcznie: Thunderbird bez ekranu nie pokazuje menu załączników.
