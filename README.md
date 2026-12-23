# AsOne – dodatki do przeglądarki i Thunderbirda

**Polski** · [English](README.en.md)

Dodatek do Chrome, Brave i Firefoksa, którym zaznaczasz na stronie zdjęcia produktu i jego nazwę, a potem jednym kliknięciem
wysyłasz je do programu [AsOne](https://github.com/LucasTerg/AsOne). Zdjęcia trafiają do otwartego okna AsOne,
gotowe do dalszej pracy. Osobny dodatek do Thunderbirda wysyła do AsOne zdjęcia z załączników wiadomości
([niżej](#thunderbird)). Od wersji 0.1.1 dodatki mówią po polsku albo po angielsku – jak przeglądarka
lub Thunderbird.

## Instalacja

Potrzebny AsOne 0.1.38 lub nowszy (Windows, macOS, Linux).

1. Otwórz `chrome://extensions` albo `brave://extensions`, włącz **Tryb programisty**, kliknij
   **Załaduj rozpakowane** i wskaż katalog `chrome-asone/`.
2. W AsOne włącz **Preferencje › Dodatki przeglądarki › Odbieraj zdjęcia z przeglądarki**.
3. W **Opcjach** dodatku kliknij **Połącz z AsOne**, a w oknie AsOne **Zezwól**.

Połączone dodatki widać w AsOne w tej samej sekcji Preferencji. **Usuń** odcina dodatek od razu.
Dodatek łączy się tylko z AsOne na tym komputerze – zdjęcia i token nie wychodzą z komputera.

### Firefox

Potrzebny Firefox 140 lub nowszy. Zainstaluj dodatek z
[katalogu dodatków Firefoksa](https://addons.mozilla.org/pl/firefox/addon/asone/), dalej jak wyżej, od kroku 2.
Wersję z tego repozytorium można załadować tymczasowo: `about:debugging#/runtime/this-firefox` ›
**Załaduj tymczasowy dodatek…** › plik `chrome-asone/manifest.json` (Firefox usuwa ją po zamknięciu).

### Gdy AsOne jest zamknięty

Na Linuksie i FreeBSD w AsOne 0.1.39 lub nowszym kliknij **Preferencje › Dodatki przeglądarki › Zaawansowane ›
Zainstaluj mostek na stałe** i włącz **Preferencje › Interfejs › Jedno okno programu**. Zdjęcia dotrą wtedy
także przy zamkniętym AsOne, a gdy AsOne jest otwarty – do tego samego okna. Dodatków nie trzeba łączyć od nowa.
Wersja Flatpak AsOne dostanie to w następnym wydaniu (po 0.1.39) – system może wtedy zapytać o zgodę na działanie
w tle. Windows i macOS jeszcze tego nie mają.

## Jak używać

- **Zdjęcia produktu:** na stronie produktu kliknij ikonę dodatku. Zdjęcia produktu są już zaznaczone –
  popraw wybór, jeśli trzeba, i kliknij **Otwórz zaznaczone w AsOne**. Pozostałe obrazy strony są niżej, zwinięte.
  Zdjęcia, które już wysłałeś z tej strony, mają ptaszek ✓ i nie są zaznaczone (do zamknięcia karty).
- **Nazwa produktu:** zaznacz nazwę na stronie, kliknij prawym przyciskiem i wybierz
  **Wyślij do AsOne: "…"**.
- **Jedno zdjęcie:** kliknij zdjęcie prawym przyciskiem i wybierz **Otwórz obraz w AsOne**.

Dodatek sprawdza też większe wersje każdego zdjęcia i wysyła największą, jaką znajdzie.

## Thunderbird

Dodatek `thunderbird-asone/` wysyła do AsOne zdjęcia z otwartej wiadomości, a temat jako nazwę produktu.
Potrzebny Thunderbird 140 lub nowszy.

1. Pobierz plik dodatku: w AsOne 0.1.39 lub nowszym otwórz **Preferencje › Dodatki przeglądarki** i przy
   Thunderbirdzie kliknij **Pobierz** (plik trafi do folderu pobranych). Możesz też pobrać plik `.xpi`
   z [najnowszego wydania](https://github.com/lukasz-sklad/asone-addons/releases/latest)
   albo spakować dodatek sam: `tools/thunderbird/spakuj.sh`.
2. W Thunderbirdzie otwórz **Dodatki i motywy**, kliknij ⚙ › **Zainstaluj dodatek z pliku…** i wskaż ten plik.
   Thunderbird nie wymaga podpisu dodatku, więc zostaje on zainstalowany na stałe.
3. W AsOne włącz **Preferencje › Dodatki przeglądarki › Odbieraj zdjęcia z przeglądarki**, w Opcjach dodatku
   kliknij **Połącz z AsOne**, a w oknie AsOne **Zezwól**. Na liście w AsOne dodatek jest jako „Thunderbird”.

- **Zdjęcia z wiadomości:** w otwartej wiadomości kliknij przycisk **Otwórz w AsOne**. Zdjęcia z załączników (także
  wklejone w treść) są zaznaczone, a nazwa pochodzi z tematu, bez „Re:” i „Fwd:”. Popraw wybór albo nazwę
  i kliknij **Wyślij do AsOne**. Zdjęcia, które już wysłałeś z tej wiadomości, mają ptaszek ✓ i są odznaczone
  (do zamknięcia Thunderbirda). Okienko powiększysz, przeciągając prawy dolny róg; dwuklik w róg rozciąga je na pełną wysokość,
  kolejny przywraca poprzedni rozmiar.
- **Wybrane załączniki:** kliknij załącznik (albo pasek wszystkich załączników) prawym przyciskiem i wybierz
  **Otwórz w AsOne**.

Dodatek wysyła tylko zdjęcia w formatach, które AsOne otwiera (JPEG, PNG, WebP, AVIF, TIFF, BMP). Pozostałe
załączniki pomija.

## Dokumentacja techniczna

Budowa, działanie, testy i zasady pracy nad projektem: [docs/](docs/README.md).
