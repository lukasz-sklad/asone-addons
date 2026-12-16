# Galeria produktu (`chrome-asone/gallery.js`)

Strona produktu ma zwykle kilkadziesiąt, czasem kilkaset obrazów: menu, banery, ikony, polecane produkty, a także
kilka rozmiarów każdego zdjęcia produktu (miniatura, slajd, powiększenie). `gallery.js` wybiera z tego zdjęcia
samego produktu – każde ujęcie raz, ze wszystkimi znanymi adresami jego wersji.

Skrypt działa w karcie (wstrzykiwany przez `popup.js` przed `content.js`), widzi tylko DOM strony i nie wysyła
żadnych żądań. API: `AsOneGallery.create({ resolveUrl, bestFromSrcset, variantsHelper }).findProductGallery()`
zwraca `{ items, source, container, anchor }` albo `null`, gdy galerii nie rozpozna (okienko pokazuje wtedy
wszystkie obrazy strony). `items[i]` ma postać jak obraz z `content.js`: `{ url, width, height, variants,
hasUnmeasured, source: "gallery" }`; pierwszy element to główne zdjęcie produktu.

## Kroki

### 1. Kotwica – główne zdjęcie produktu (`findAnchor`)

Kandydaci: widoczne `img` poza nagłówkiem, menu i stopką strony (`OUTSIDE`), poza klonami slajdów (`CLONE`),
o polu co najmniej 100×100 px i proporcjach nie większych niż 2,5 : 1 (bez banerów).

- **Wskazanie strony** (`source: "hint"`): obraz, którego któryś adres pasuje do `og:image`, `twitter:image`,
  `link[rel=image_src]`, `[itemprop=image]` albo obrazów produktu w JSON-LD (`Product`, `ProductGroup`, także
  `@graph` i `hasVariant`) – po kluczu adresu albo nazwie pliku. Wskazanie ma pierwszeństwo przed rozmiarem.
- **Największy przy nazwie** (`source: "largest"`): gdy nic nie pasuje – największe zdjęcie w odległości mniejszej
  niż wysokość okna od `h1` (bez `h1` – od góry strony).
- W obu przypadkach najpierw widoczne obrazy, z wynikiem liczonym z widocznej części (`visibleFraction`). Slajd
  całkowicie przesunięty poza okno slidera (przycięty przez przodka z `overflow`) wygrywa tylko wtedy, gdy nie ma
  widocznego kandydata tego samego rodzaju. Wskazanie strony w ukrytym slajdzie wygrywa jednak z widocznym zdjęciem
  bez wskazania: po przewinięciu slidera galeria dalej zaczyna się od głównego zdjęcia.

### 2. Kontener (`galleryContainer`)

Od kotwicy w górę drzewa DOM, dopóki następny przodek:

- nie zawiera nazwy produktu (`h1`),
- nie zawiera ceny ani przycisku zakupu (`BUY`) spoza dotychczasowego kontenera,
- nie ma więcej niż 60 różnych obrazów (`MAX_GALLERY_KEYS`),
- nie jest `main`, `body`, nagłówkiem, menu ani stopką.

Bez `h1` działa jeszcze granica wysokości (przodek nie może być dużo wyższy od kotwicy), chyba że kotwica stoi
w liście podobnych elementów (zdjęcia jedno pod drugim).

### 3. Ujęcia (`collectGroups`)

- Z każdego `img`: `currentSrc`, `src`, najlepszy z `srcset` (adres kończy odstęp, nie przecinek – ten bywa częścią
  adresu, np. `…/c_fill,w_690,h_690/…`), adresy obrazów z atrybutów (`data-zoom-image`,
  `data-src`, `data-lazy`, `href`…; lista `IMAGE_ATTR`, wartość musi wyglądać jak adres pliku obrazu),
  `picture > source` i atrybuty do 3 poziomów przodków (dopóki przodek nie obejmuje innych obrazków).
- Z elementów bez `img`, które mają adres obrazu w atrybucie albo w `background-image`.
- Obraz w linku do innej strony (promocja, inny produkt) jest pomijany (`linksElsewhere`).
- **Obrazki „ładowania”** przy leniwym wczytywaniu (`findPlaceholders`): adres w `src` kilku obrazków czekających
  na różne zdjęcia (`data-src`…) albo obrazek rzędu 1×1 przy `data-src`. Nie łączy ujęć i nie jest obrazem karty.

### 4. Łączenie wersji jednego ujęcia

Union-find po dwóch kluczach każdego adresu:

- `canonicalImageKey` z `image_variants.js` – ten sam adres bez parametrów i znaczników rozmiaru;
- `looseStem` – nazwa pliku bez rozszerzenia, `@2x`-podobnych przyrostków, słów rozmiaru (`thumb`, `large`,
  `zoom`…), wymiarów `WxH` i przedrostków rozmiaru. Adres pośredniczący (`/_next/image?url=…`) jest najpierw
  rozpakowywany. Gdy ta sama nazwa występuje w kilku katalogach (np. każde zdjęcie nazwane jak produkt, w katalogu
  z numerem), klucz obejmuje katalog. Katalog ze skrótem (hash) bywa inny dla każdego rozmiaru jednego zdjęcia,
  więc odróżnia ujęcia tylko wtedy, gdy ta sama nazwa stoi pod różnymi skrótami w różnych komórkach jednej listy
  (różne slajdy albo miniatury – `namesAcrossCells`), a ich znane wymiary nie różnią się więcej niż 1,5 raza
  (wymiar obrazka, z którego pochodzi adres – także dla jego adresów bez pomiaru, np. ze `srcset`).
  Krótka albo ogólna nazwa (`1.jpg`, `thumbnail.jpg`) daje klucz z całej
  ścieżki i parametrów adresu innych niż rozmiar – lepiej nie połączyć dwóch wersji zdjęcia niż skleić dwa zdjęcia.

**Listy równoległe** (`pairParallelLists`): slajdy i miniatury o zupełnie różnych adresach łączone są parami według
kolejności, gdy:

- obie listy mają tyle samo ujęć (co najmniej 3) i nie mają wspólnych ujęć,
- w parach o znanych wymiarach proporcje są takie same (±15 %) – lista ikon cech czy innych produktów ma inne,
- mediana boków jednej listy jest co najmniej 1,5 raza większa, bez pary, w której byłoby odwrotnie.

### 5. Wybór (`findProductGallery`)

- Pierwsze jest ujęcie kotwicy, potem kolejność na stronie (klony slajdów nie ustalają kolejności). Lista, której
  każda komórka ma numer slajdu (`data-swiper-slide-index`, `data-slick-index`), idzie według numerów – slider
  w pętli stawia w kodzie ostatni slajd przed pierwszym (`slideOrder`).
- **Listy galerii:** lista, w której stoi kotwica, i każda lista mająca z nią wspólne ujęcie (np. miniatury slajdów).
- Odpadają ikony i etykiety: bok mniejszy niż 100 px albo pasek węższy niż 40 px – w pliku i na stronie
  (chyba że ujęcie ma wersję o nieznanych wymiarach).
- Zostaje: kotwica, każde ujęcie duże na stronie (bok ≥ 300 px; dla ukrytych – w pliku) i ujęcia z list galerii.
  Inne listy w kontenerze (ikony cech, warianty kolorystyczne) – tylko duże zdjęcia.

### 6. Większe wersje miniatur (`learnSizeSwaps`)

Gdy jedno ujęcie ma dwa adresy różniące się tylko znacznikiem rozmiaru, a klucz adresu ich nie łączy, ta zamiana
(najwyżej 4 różne) jest proponowana miniaturom (bok < 300 px), których duża wersja nie jest wczytana na stronie.
Znacznik to liczba albo dwie liczby z separatorem, większe w drugim adresie (`…_128.jpg` → `…_1024.jpg`,
`…/galeria_100_100/…` → `…/galeria_500_500/…`), albo znacznik zaczynający się od separatora, którego w drugim
adresie nie ma (`…/galeria_100_100/…` → `…/galeria/…`). Zamiana dotyczy tylko ścieżki i parametrów adresu na tym samym serwerze – nigdy nazwy
serwera ani portu. Taki adres to tylko kandydat – `background.js` pobiera go i wybiera największy poprawny obraz.

## Ograniczenia

- Galeria wczytywana dopiero po kliknięciu (zdjęcia nie są w DOM) nie zostanie znaleziona – okienko pokaże to,
  co jest na stronie.
- Treści w zamkniętym shadow DOM i w ramkach (`iframe`) z innej domeny są niewidoczne.
- Bez `og:image`/JSON-LD i bez `h1` kotwica to największe zdjęcie w górnej części strony – na nietypowych stronach
  może to być baner.

## Jak poprawić rozpoznawanie na nowym układzie strony

1. Zapisz stronę lokalnie i sprawdź wynik narzędziem z `tools/galeria/` ([testy.md](testy.md)): zrzut ekranu
   pokazuje zdjęcia uznane za galerię w czerwonej ramce, a `wynik.json` – kotwicę, kontener i wszystkie adresy.
2. Odtwórz układ w małej, własnej stronie w `tests/galeria/strony/` (bez kodu i obrazów ze sklepu – tylko układ).
   Komentarz na początku strony mówi, czego test oczekuje; obrazki generuje test.
3. Popraw `gallery.js` tak, żeby nowa strona przeszła, a pozostałe – nadal. Na koniec uruchom narzędzie na
   wszystkich zapisanych stronach: liczby zdjęć nie mogą się zmienić tam, gdzie były dobre.
