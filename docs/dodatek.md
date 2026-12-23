# Dodatek przeglądarki (`chrome-asone/`)

Manifest V3, bez zależności i bez kroku budowania – katalog ładuje się w przeglądarce jako rozpakowany dodatek.
Ten sam katalog działa w Chrome i przeglądarkach na Chromium (Brave, Edge, Opera) oraz w Firefoksie (zob. [Firefox](#firefox)).

## Uprawnienia (`manifest.json`)

| Uprawnienie | Po co |
|---|---|
| `contextMenus` | pozycje „Otwórz obraz w AsOne” i `Wyślij do AsOne: "<zaznaczona nazwa>"` |
| `activeTab`, `scripting` | wstrzyknięcie skryptów do karty, w której użytkownik otworzył okienko albo menu |
| `storage` | ustawienia (`storage.local`) i nazwa produktu zapamiętana dla karty (`storage.session`) |
| `host_permissions: http://127.0.0.1:47321/*` | połączenie z AsOne (okno albo mostek na stałe AsOne – ten sam adres) |
| `optional_host_permissions: http(s)://*/*` | pobieranie zdjęć z innego serwera niż strona; prośba pojawia się przy wysyłce, tylko dla potrzebnych domen |

## Pliki i ich zadania

### `popup.js` – okienko

1. Wstrzykuje do aktywnej karty `image_variants.js`, `gallery.js` i `content.js` (w tej kolejności, w izolowanym
   świecie skryptów dodatku – widać DOM strony, nie jej zmienne JavaScriptu).
2. Nazwa w polu: zapamiętana dla karty (z menu kontekstowego), inaczej proponowana przez `content.js`.
3. Gdy jest galeria produktu: u góry „Zdjęcia produktu (N)”, zaznaczone; niżej zwinięte „Inne obrazy na stronie
   (M)”, niezaznaczone. Obraz strony, który jest już w galerii pod którymkolwiek adresem (porównanie przez
   `canonicalImageKey`), nie trafia do „Innych” – jego adresy dochodzą do wariantów zdjęcia galerii.
4. Bez galerii: wszystkie obrazy strony. Obrazy mniejsze niż 150 px są ukryte (pole „Pokaż małe”), chyba że
   w grupie jest wariant o nieznanych wymiarach (`hasUnmeasured`) – np. pełny obraz z `data-zoom-image`.
5. „Otwórz zaznaczone w AsOne”: prośba o dostęp do obcych domen (jeśli trzeba), potem komunikat `sendToAsOne`
   do workera z adresami i wariantami wybranych zdjęć. Komunikat po wysyłce podaje też, ile zdjęć AsOne już miał
   w folderze produktu (pole `duplicates` odpowiedzi – takich AsOne nie zapisuje drugi raz).
   - Ptaszek ✓: zdjęcie już wysłane z tej strony karty (`getSentUrls`). Worker zapamiętuje adresy kafelków, które
     doszły – z okienka i z menu obrazu – w `storage.session` (`sentUrls:<karta>`; `sent.js`) do zamknięcia karty,
     osobno dla każdej strony (adres bez `#`; najwyżej 20 stron i 500 adresów na kartę). Wysyłka ze strony, z której
     karta już przeszła dalej, nie zabiera więc ptaszków bieżącej, a odpowiedź, która przyjdzie po zamknięciu karty,
     nie odtwarza jej wpisu. Kafelek porównuje klucz zdjęcia
     (`canonicalImageKey`) wszystkich swoich wariantów – menu obrazu podaje adres z elementu strony, a kafelek może
     mieć inny wariant. Takie zdjęcia nie są zaznaczane przy otwarciu okienka; „Wszystkie” zaznacza także je.
6. Rozmiar: uchwyt w prawym dolnym rogu rozciąga okienko (420 × 360 do 800 × 600 px), rozmiar jest w
   `storage.local` (`popupSize`), dwuklik przywraca domyślny. Strona okienka się nie przewija (`overflow: hidden`),
   tylko galeria – pasek przewijania całej strony zasłaniałby uchwyt. Okienko dopasowuje do strony przeglądarka,
   z opóźnieniem; strona dopasowuje się do okienka (`fitToPopup`) tylko wtedy, gdy to nie może urosnąć: 250 ms po
   ostatniej zmianie rozmiaru, bez cofania przycięcia (cofa je dopiero nowy rozmiar z uchwytu) i bez najmniejszej
   wysokości 360 px – w niższym okienku kurczy się galeria, stopka zostaje. Zgłoszenia zmiany
   rozmiaru bez zmiany (powiększone okienko dostaje je co ok. 100 ms) dopasowania nie odkładają. Przycinanie od
   razu (`ResizeObserver`) łapało okienko, którego przeglądarka jeszcze nie powiększyła: w Firefoksie zostawał
   pasek szeroki na 16 px albo pusty pas pod galerią, a okienko i strona zmieniały rozmiar w kółko. Prawdziwy
   panel w Firefoksie i Thunderbirdzie sprawdza `tests/okienko` ([testy.md](testy.md#okienko-w-prawdziwym-panelu)).

### `content.js` – obrazy i nazwa ze strony

Zwraca `{ suggestedName, images, gallery, gallerySource, pageUrl }` (`pageUrl` – adres przeskanowanej strony; okienko
bierze dla niego zapamiętaną nazwę i ptaszki i dla niego zapisuje wysyłkę, bo sklep mógł zmienić produkt bez
przeładowania).

- **Nazwa:** zaznaczony tekst, inaczej `h1`, `og:title`, tytuł dokumentu.
- **Obrazy:** `img` (`currentSrc`, `src`, `srcset`, `data-srcset`, `data-zoom-image`, `data-large`,
  `data-original`, `data-src`, `data-lazy-src`), `picture source[srcset]`, linki `a[href]` do plików obrazów,
  `og:image` i `twitter:image`. Adresy jednego obrazu łączy klucz `canonicalImageKey`; każda grupa ma
  `url`, wymiary (jeśli znane), `variants` i `hasUnmeasured`.
- **Galeria:** wynik `gallery.js` – opis w [galeria.md](galeria.md).

### `image_variants.js` – wersje adresów i odczyt wymiarów

Działa w karcie (dla `content.js` i `gallery.js`), w workerze i w testach Node (`module.exports`).

- `canonicalImageKey(url)` – klucz „to samo zdjęcie”: adres bez parametrów rozmiaru (`w`, `h`, `width`, `size`…,
  lista `RESIZE_QUERY_PARAMS`), bez znaczników rozmiaru w ścieżce i po rozpakowaniu adresów pośredniczących
  (`/_next/image?url=…`, `/cdn-cgi/image/…/`).
- `buildCandidateUrls(url, extraVariants)` – do 6 kandydatów: adres oryginalny, adresy bez parametrów rozmiaru,
  ścieżki bez katalogów pamięci podręcznej i znaczników miniatur typowych platform sklepów (`buildPathUpgrades`)
  oraz warianty znalezione na stronie (2 miejsca zarezerwowane – to prawdziwe adresy, zgadywane ich nie wypychają).
  Parametry chronione (`PROTECTED_QUERY_PARAMS`, np. identyfikator pliku albo podpis adresu) zostają w adresie.
- `parseImageInfo(bytes)` – format i wymiary z nagłówka pliku (JPEG, PNG, GIF, WebP, AVIF, BMP, TIFF).
- `pickBestCandidate(candidates)` – największa powierzchnia, przy remisie większy plik, potem kolejność
  kandydatów.

Przyrostki wymiarów (np. `-800x600`) są obcinane tylko tam, gdzie na pewno oznaczają miniaturę danej platformy –
w zwykłej nazwie pliku to często wymiar produktu, a adres bez przyrostka mógłby być innym zdjęciem.

### `background.js` – worker

- **Menu kontekstowe:** nazwa produktu idzie od razu do mostka i po przyjęciu jest zapamiętywana dla karty
  (`storage.session`, klucz `tabName:<id karty>` razem z adresem strony). Obraz z menu dostaje zapamiętaną nazwę.
- **`sendToAsOne`:** dla każdego zdjęcia (po 3 naraz) `downloadBestImageVariant`:
  1. kandydaci z `buildCandidateUrls`;
  2. pobranie w karcie strony (`fetch` z `credentials: "include"`, wstrzyknięty przez `scripting`), a gdy to się
     nie uda (CSP, ramka) – z workera;
  3. odrzucenie odpowiedzi bez obrazu (sygnatura bajtów), pustych i większych niż 64 MiB; limit 12 s na adres;
  4. wymiary z `parseImageInfo`, w razie potrzeby z `createImageBitmap`;
  5. wybór `pickBestCandidate`.
  Dwa zdjęcia, które skończyły na tym samym adresie, idą raz. Zdjęcie, którego nie da się pobrać, jest pomijane
  (odpowiedź podaje `failedCount` i `failedUrls`; okienko odznacza zdjęcia z tej wysyłki, które doszły, żeby
  ponowienie nie wysłało ich drugi raz); gdy nie uda się żadne – błąd. Potem `POST /open` do mostka.
- **`testBridge`:** `GET /health` z ustawień (przycisk „Testuj połączenie”).
- Ustawienia, sprawdzenie adresu i samo wywołanie AsOne (`getSettings`, `isLocalBridgeUrl`, `callBridge`) są w `bridge_client.js`, wspólnym z dodatkiem do
  Thunderbirda ([thunderbird.md](thunderbird.md)). `callBridge` czeka na AsOne najwyżej 120 s, łącznie z odczytem
  odpowiedzi – zawieszone połączenie kończy się błędem zamiast wysyłki bez końca (`tests/test_bridge_client.js`). Wspólne są też `pairing.js`, Opcje i ikony – zmiany robi się
  w `chrome-asone/`, a `tools/wspolne.sh --kopiuj` przenosi je do `thunderbird-asone/`.
- Wynik pokazuje plakietka na ikonie dodatku („OK” albo „!” z opisem błędu w podpowiedzi).

### `options.js` – ustawienia

- **„Połącz z AsOne”:** `POST /pair` ze strony Opcji z `{ browser, addon, version }` (nazwa przeglądarki
  z `pairing.js`: `navigator.brave`, potem `navigator.userAgentData.brands`, a w Firefoksie – który nie ma
  `userAgentData` – `navigator.userAgent`). W czasie czekania Opcje pokazują identyfikator z własnego adresu
  (`location.host`) – ten sam, który okno AsOne pokazuje przy pytaniu. Gdyby w tej samej chwili zapytał inny
  dodatek, różne identyfikatory to zdradzą. AsOne pyta w swoim oknie i czeka
  na decyzję do 2 minut; po „Zezwól” odsyła token tylko dla tego dodatku, który trafia do `storage.local`.
  Zapytanie idzie ze strony Opcji, a nie z okienka – okienko dodatku zamyka się, gdy AsOne wysuwa się na
  wierzch. Zamknięcie Opcji zamyka też pytanie w AsOne.
- Odmowy mają pole `code` (`rejected`, `busy`, `cooldown`, `timeout`, `stopped`) – `pairResult` zamienia je
  na komunikat. Po `rejected` i `cooldown` AsOne podaje `retry_after`, czyli sekundy do końca przerwy po
  „Odrzuć”. Opcje odliczają je w komunikacie i do zera blokują „Połącz z AsOne”. AsOne bez tego pola: 30 s. AsOne 0.1.37 nie zna `/pair` (403 albo 404 bez `code`) – wtedy Opcje same
  otwierają część „Zaawansowane” i podpowiadają, skąd wziąć token.
- **Zaawansowane:** adres (domyślnie `http://127.0.0.1:47321`) i token wpisywane ręcznie – dla AsOne 0.1.37.
  Adres tylko na tym komputerze: `http://127.0.0.1:<port>` albo `http://localhost:<port>` (`localBridgeUrl`
  w `bridge_client.js`). AsOne nasłuchuje tylko na 127.0.0.1 i przyjmuje tylko te dwie nazwy –
  pod inny adres token, zdjęcia i nazwy szłyby przez sieć bez szyfrowania. Opcje nie zapisują
  takiego adresu i nie łączą się pod niego, a zapisany wcześniej pokazują od razu z błędem; `callBridge` też tam nie
  wysyła. Zapytania i zapis używają samego `http://host:port` (`localBridgeUrl`), a zapytania z tokenem nie idą za
  przekierowaniem (`redirect: "error"`) – AsOne nie przekierowuje.
- **„Testuj połączenie”:** `GET /health`; AsOne odpowiada `receiver: "asone"` i swoją wersją.
- Token, który przestał działać (403, np. dodatek usunięty z listy w AsOne), otwiera Opcje, żeby połączyć
  dodatek ponownie.

### Teksty i języki (`_locales/`, `i18n.js`)

Wszystkie teksty obu dodatków są w `_locales/en/messages.json` (domyślne, `default_locale`) i
`_locales/pl/messages.json`; przeglądarka albo Thunderbird wybiera język interfejsu, a dla innych języków –
angielski. Pliki są wspólne dla obu dodatków (`tools/wspolne.sh`). W kodzie: `AsOneI18n.t("klucz", …)` z
podstawieniami `$1`, `$2`…; `AsOneI18n.plural("photos", n)` – forma liczebnika (`photos_one`, `_few`, `_many`,
`_other`, wybór przez `Intl.PluralRules`); na stronach HTML atrybuty `data-i18n` (treść, `{1}` – element w środku
tekstu, np. pogrubiona nazwa przycisku), `data-i18n-title` i `data-i18n-placeholder`. Nazwa i opis w manifeście:
`__MSG_klucz__`. `tests/test_i18n.js` sprawdza, że oba języki mają te same klucze i podstawienia, każdy klucz
z kodu ma tekst i każdy tekst jest używany. Nazwy przycisków AsOne w tekstach angielskich – tak jak w angielskim
AsOne (np. *Preferences › Browser add-ons*).

### Ikony (`icons/`)

Logo AsOne z repozytorium programu (`apps/asone/assets/icon/asone.svg`): 48 i 128 px pełne, 16 i 32 px bez
wewnętrznej ramki i poświaty (w małym rozmiarze rozmywają napis). Odtworzenie po zmianie logo:

```bash
SVG=…/AsOne/apps/asone/assets/icon/asone.svg
grep -v 'fill-opacity="0.10"\|stroke-opacity="0.25"' "$SVG" > /tmp/asone-maly.svg
for n in 16 32; do rsvg-convert -w $n -h $n /tmp/asone-maly.svg -o chrome-asone/icons/icon$n.png; done
for n in 48 128; do rsvg-convert -w $n -h $n "$SVG" -o chrome-asone/icons/icon$n.png; done
```

## Komunikaty popup → worker

| `type` | Dane | Odpowiedź |
|---|---|---|
| `getTabName` | `tabId`, `tabUrl` | `{ name }` |
| `getSentUrls` | `tabId`, `tabUrl` | `{ urls }` – adresy zdjęć już wysłanych z tej strony karty; tylko dla stron dodatku (skrypt w stronie dostaje pustą listę) |
| `sendToAsOne` | `name`, `tabId`, `tabUrl`, `items: [{ url, variants }]` | odpowiedź mostka (z AsOne także `duplicates` – ile zdjęć już było w folderze produktu), `upgradedCount` (ile zdjęć wysłano w większej wersji), `failedCount` i `failedUrls` (pominięte) |
| `testBridge` | `bridgeUrl`, `token` | odpowiedź `GET /health` (AsOne albo mostek) |

## Firefox

- **Manifest:** `background` ma `service_worker` (Chrome) i `scripts` (Firefox, który w Manifest V3 nie ma service
  workera). Każda przeglądarka bierze swój klucz, a drugi pomija bez ostrzeżenia. W Firefoksie
  `bridge_client.js`, `image_variants.js`, `permissions.js` i `sent.js` ładują się z `scripts`, a w Chrome przez
  `importScripts` – `background.js` woła je tylko tam, gdzie istnieje.
- **`browser_specific_settings.gecko`:** stały identyfikator `open@asone.lmk.one` (wymagany do podpisu
  i publikacji – po publikacji nie da się go zmienić; Firefox przyjmuje tylko zapis z `@` albo GUID w klamrach)
  i Firefox od 140. Chrome pomija ten klucz.
- **`data_collection_permissions: websiteContent`:** zdjęcia i nazwa produktu ze strony trafiają do AsOne,
  czyli do programu poza przeglądarką. Mozilla liczy jako przekazanie danych wszystko, co wychodzi poza dodatek
  i przeglądarkę, także gdy zostaje na tym samym komputerze, więc Firefox pokazuje to przy instalacji. Dodatek
  niczego nie wysyła do internetu i nie zbiera danych o użytkowniku.
- **`Origin`:** `moz-extension://<uuid>`. Firefox losuje UUID przy instalacji, więc po ponownej instalacji
  AsOne widzi nowy dodatek i trzeba go połączyć od nowa. Jak w Chrome, `GET` z uprawnieniem do adresu odbiornika
  idzie bez `Origin`. AsOne i mostek przyjmują oba rodzaje adresów.
- **Skrypty na stronie:** w Firefoksie widzą obiekty strony przez osłonę (Xray). Iteratory `URLSearchParams`
  (`for…of`, `entries()`, `keys()`, `[...params]`) nie są tam iterowalne, dlatego `image_variants.js`
  i `gallery.js` czytają parametry adresu przez `forEach`.
- **Pytanie o dostęp do domeny ze zdjęciami** (`permissions.js`): Firefox pozwala na `permissions.request` tylko
  w obsłudze kliknięcia, przed pierwszym `await`. Dlatego `request` idzie od razu, bez `permissions.contains`
  przed nim. Zgoda dana wcześniej wraca od razu jako `true`, bez pytania (Chrome i Firefox).
- **Testy:** `tools/firefox/uruchom.sh` (zob. [testy.md](testy.md)).

## Zasady w kodzie dodatku

- Treści ze stron tylko przez `textContent` i API DOM – bez `innerHTML`.
- Żadnych tokenów, adresów prywatnych serwerów ani adresów konkretnych sklepów w repozytorium.
- Skrypty wstrzykiwane do karty nie wysyłają żądań same z siebie – pobieranie zaczyna się dopiero po kliknięciu
  „Otwórz zaznaczone w AsOne”, i tylko dla wybranych zdjęć.
