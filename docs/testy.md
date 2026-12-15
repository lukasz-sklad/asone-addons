# Testy, CI i zasady pracy

## Testy

| Co | Polecenie | Wymaga |
|---|---|---|
| Mostek: API, token, `Origin`, formaty, ścieżki, zapis, uruchamianie `asone` | `python3 -m unittest discover -s bridge -v` | Python 3 |
| Warianty adresów, klucze obrazów, odczyt wymiarów z bajtów | `node --test tests/test_image_variants.js` | Node 22+ |
| Klucze ujęć z nazw plików (`looseStem`) | `node --test tests/test_gallery.js` | Node 22+ |
| Nazwa przeglądarki i komunikaty parowania z AsOne | `node --test tests/test_pairing.js` | Node 22+ |
| Prośba o dostęp do domen ze zdjęciami (od razu, bez `await` przed nią) | `node --test tests/test_permissions.js` | Node 22+ |
| Rozpoznawanie galerii w Chromium | `tools/galeria/uruchom.sh --testy` | Podman |
| Dodatek w Firefoksie: manifest, „Połącz z AsOne”, pytanie o zgodę, galerie, wysyłka, okienko bez paska przewijania strony i ze stopką w niskim okienku, adres AsOne tylko na tym komputerze | `tools/firefox/uruchom.sh` | Podman |
| Załączniki w Thunderbirdzie: wybór, format po bajtach, nazwa z tematu, podział na zgłoszenia | `node --test tests/test_attachments.js` | Node 22+ |
| Wywołanie AsOne: adres tylko na tym komputerze, limit czasu (także na odczyt odpowiedzi), błędy połączenia i tokenu | `node --test tests/test_bridge_client.js` | Node 22+ |
| Ptaszki przy zdjęciach już wysłanych z karty: zapamiętane adresy dla jednej strony, bez powtórzeń, limit | `node --test tests/test_sent.js` | Node 22+ |
| Dodatek w Thunderbirdzie: manifest, „Połącz z AsOne”, okienko, wysyłka załączników | `tools/thunderbird/uruchom.sh` | Podman |
| Okienko obu dodatków w prawdziwym panelu Firefoksa i Thunderbirda (skala 1 i 2): rozmiar, bez skakania, stopka na wierzchu, dopasowanie do niższego panelu, Thunderbird w powiększeniu 200% | `tools/okienko/uruchom.sh` | Podman |
| Pliki wspólne obu dodatków identyczne | `tools/wspolne.sh` | bash |
| Paczki do sklepów (Chromium, Firefox, Thunderbird): powtarzalność i manifesty | `python3 -m unittest discover -s tests -p "test_paczki.py" -v` | Python 3 |

Testów galerii w Chromium nie trzeba uruchamiać w systemie: `uruchom.sh` buduje raz obraz kontenera
z Playwright i Chromium (`tools/galeria/Containerfile`) i uruchamia testy w nim, bez sieci. Z zainstalowanym
Playwright (`pip install playwright==1.66.0`, `python3 -m playwright install chromium`) działa też
`python3 -m unittest discover -s tests/galeria -v`.

Test w Firefoksie (`tests/firefox/test_firefox.py`) instaluje `chrome-asone/` jako dodatek tymczasowy w Firefoksie
ESR bez okna (Selenium i geckodriver; obraz kontenera z `tools/firefox/Containerfile`, bez sieci). Udaje AsOne na
losowym porcie `127.0.0.1` (adres trafia do ustawień dodatku), więc nie zajmuje 47321 i nie przechwyci zdjęć
z dodatku w zwykłej przeglądarce. Sprawdza nagłówek `Origin` oraz nazwę przeglądarki przy parowaniu, pytanie
o dostęp do domeny ze zdjęciami po kliknięciu, a na stronach testowych galerii robi to samo co okienko dodatku.
Strony sklepu są pod innym adresem (`127.0.0.2`), a dodatek ma do nich dostęp tylko taki jak po kliknięciu ikony
(`activeTab`). Firefox nie pozwala wtedy pobrać zdjęć z tła dodatku, więc wysyłka sprawdza pobieranie w karcie sklepu.
Z Firefoksem, geckodriverem i Selenium w systemie działa też `python3 -m unittest discover -s tests/firefox -v`
(ścieżki programów w zmiennych `FIREFOX` i `GECKODRIVER`).

Test w Thunderbirdzie (`tests/thunderbird/test_thunderbird.py`, obraz z `tools/thunderbird/Containerfile`, bez sieci)
jest opisany w [thunderbird.md](thunderbird.md#test).

### Okienko w prawdziwym panelu

Testy powyżej otwierają okienko w karcie, a tam nie widać, jak Firefox i Thunderbird dopasowują panel do strony.
`tests/okienko/test_okienko.py` otwiera je naprawdę: Firefox ESR i Thunderbird ESR na wirtualnym ekranie (Xvfb,
4K, skala 1 i 2), kliknięcie ikony dodatku myszą (xdotool). Firefox pokazuje stronę testową galerii, Thunderbird –
wiadomość z trzema zdjęciami. Kopia dodatku ma dopisany pomiar (`tests/okienko/pomiar.js`): na sygnał testu (od razu
albo po powiększeniu otwartego okienka) przez 4 s co 100 ms zapisuje rozmiar okienka i strony i wysyła go do testu na
losowy port `127.0.0.1`. Test sprawdza:

- trzy kolejne otwarcia: okienko w zwykłym rozmiarze (nie pasek), w ostatnich 1,5 s bez zmian rozmiaru, bez pasków
  przewijania całej strony, stopka w okienku;
- zapamiętany rozmiar 800 × 600 i powiększenie otwartego okienka do 110%: strona potrzebuje więcej, niż panel może
  pokazać, więc przycina się do niego (`fitToPopup`), a stopka zostaje w okienku;
- Thunderbird, powiększenie 200%: panel zostaje w rozmiarze 420 × 360 px ekranu, strona ma 210 × 180 px – stopka
  z przyciskami (także wysyłki) cała w okienku.

Obraz kontenera (`tools/okienko/Containerfile`) to obraz z `tools/thunderbird` z Firefoksem ESR, Xvfb i xdotool.
Test zawsze otwiera własny wirtualny ekran, więc uruchomiony poza kontenerem nie rusza myszy na prawdziwym.

### Strony testowe galerii (`tests/galeria/strony/`)

Każda strona to mały, własnoręcznie napisany HTML z jednym typowym układem galerii (slider z miniaturami, leniwe
wczytywanie, listy równoległe, strona bez `h1`, ikony i baner obok zdjęć…). Komentarz na początku mówi,
czego test oczekuje:

```html
<!-- Opis układu.
     galeria: 4                       liczba zdjęć w galerii
     pierwsze: /zdjecia/fotel-1.jpg   fragment adresu pierwszego zdjęcia
     ostatnie: /zdjecia/fotel-4.jpg   fragment adresu ostatniego zdjęcia
     bez: /ikony/, /promocja/         fragmenty adresów, których nie może być w galerii (także wśród wariantów)
     warianty: komplet_1024.jpg       fragment adresu, który musi być wśród wariantów
     osobno: /701/, /702/             fragmenty adresów różnych zdjęć – żadne zdjęcie galerii nie ma dwóch z nich
     rozmiary: {"/ikony/": [364, 158]}  wymiary obrazków, których adres zawiera fragment -->
```

Strony i obrazki są pod `https://sklep.test/` i nie wychodzą do sieci: test podaje stronę i generuje szare PNG
(wymiary z `?w=…&h=…`, `?width=…`, z `rozmiary` albo 800×800). Na stronie uruchamiają się `image_variants.js`,
`gallery.js` i `content.js`, tak jak w okienku dodatku.

Nowy przypadek: dodaj stronę i sprawdź, że **bez** poprawki test nie przechodzi, a z poprawką – przechodzi.

## Sprawdzanie na zapisanych stronach (`tools/galeria/`)

Strony testowe pokazują znane układy; prawdziwe strony bywają bardziej pokręcone. `uruchom.sh` bez `--testy`
otwiera strony z lokalnej listy w Chromium (kontener Podman), zapisuje je i sprawdza na zapisie:

```bash
tools/galeria/uruchom.sh                    # wszystkie strony z listy
tools/galeria/uruchom.sh nazwa1 nazwa2      # wybrane
tools/galeria/uruchom.sh --na-zywo nazwa    # zapis strony od nowa
```

- **Lista:** `.cache/galeria/strony.txt`, w linii: nazwa, adres i opcjonalnie liczba zdjęć produktu policzona
  ręcznie na stronie. Plik jest lokalny (`.cache/` jest w `.gitignore`).
- **Wyniki** w `.cache/galeria/<nazwa>/`: `strona.mhtml` (zapis strony z obrazami; robiony raz, potem bez sieci),
  `adres.txt`, `wynik.json` (wynik `content.js` z opisem kotwicy i kontenera), `strona.png` (zdjęcia uznane
  za galerię w czerwonej ramce) i `podsumowanie.json` dla całej listy.
- **Kod wyjścia 1**, gdy liczba zdjęć różni się od podanej w liście albo strony nie dało się sprawdzić – wtedy
  wypisuje, które strony.
- Strona, która nie wpuszcza przeglądarki bez okna: zapisz ją w swojej przeglądarce („Zapisz stronę jako →
  jeden plik”, MHTML) jako `.cache/galeria/<nazwa>/strona.mhtml`. Taki zrzut (nowszy niż `adres.txt` albo bez
  niego, także po przerwanym zapisie automatycznym) jest używany, jaki jest, i zastępuje go tylko `--na-zywo`. Odpowiedź z błędem HTTP nigdy nie zastępuje
  zrzutu.
- Kontener widzi projekt tylko do odczytu, zapisuje wyłącznie w `.cache/galeria/`. Jedno sprawdzanie naraz.

Zapis MHTML nie zawiera skryptów strony – tak jak dodatek, który widzi tylko DOM, nie zmienne strony.
Narzędzie zachowuje dane JSON-LD i usuwa okna zgody na ciasteczka, które zasłaniają stronę.

## CI (`.github/workflows/pr.yml`)

Każdy pull request: testy mostka, składnia skryptów powłoki i Pythona, poprawność `manifest.json`, składnia JS,
testy Node, testy galerii w Chromium (Playwright instalowany w zadaniu), test dodatku w Firefoksie (Firefox
i geckodriver z obrazu GitHuba, Selenium instalowane w zadaniu), zgodność plików wspólnych obu dodatków
(`tools/wspolne.sh`), test dodatku w Thunderbirdzie (`tools/thunderbird/uruchom.sh`: ten sam kontener Podman co
lokalnie – Ubuntu ma Thunderbirda tylko jako snap) i okienko obu dodatków w prawdziwym panelu
(`tools/okienko/uruchom.sh`, kontener zbudowany na obrazie z Thunderbirdem). Wynik: `gh pr checks <numer>`.

Automatyczny przegląd kodu (CodeRabbit, `.coderabbit.yaml`) komentuje po polsku. Ma osobne zasady dla mostka
i dodatku – te same co w [mostek.md](mostek.md) i [dodatek.md](dodatek.md).

## Zasady pracy

- **Język:** kod może mieć angielskie nazwy, ale komentarze, komunikaty, dokumentacja, commity i opisy PR są
  po polsku.
- **Bez cudzych treści w repozytorium:** żadnego HTML, obrazów ani zapisów stron sklepów. Strony testowe piszemy
  sami, obrazki generuje test.
- **Bez nazw sklepów i firm** w kodzie, testach, dokumentacji, commitach i opisach PR. Lista stron do sprawdzania
  i jej wyniki zostają lokalnie w `.cache/`.
- **Żadnych tokenów, haseł ani prywatnych adresów** w repozytorium.
- Zmiana rozpoznawania galerii: testy stron w `tests/galeria/` i sprawdzenie zapisanych stron – liczby zdjęć tam,
  gdzie były dobre, nie mogą się zmienić.
