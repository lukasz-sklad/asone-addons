# AsOne – dodatek do przeglądarki

Dodatek do Chrome, Brave i Firefoksa, którym zaznaczasz na stronie zdjęcia produktu i jego nazwę, a potem jednym kliknięciem
wysyłasz je do programu [AsOne](https://github.com/LucasTerg/AsOne). Zdjęcia trafiają do otwartego okna AsOne,
gotowe do dalszej pracy.

## Instalacja

1. Otwórz `chrome://extensions` albo `brave://extensions`, włącz **Tryb programisty**, kliknij
   **Załaduj rozpakowane** i wskaż katalog `chrome-asone/`.
2. W AsOne włącz **Preferencje › Dodatki przeglądarki › Odbieraj zdjęcia z przeglądarki**. Jeśli działa mostek
   `asone-bridge` (niżej), najpierw go wyłącz: `systemctl --user disable --now asone-bridge.service`.
3. W **Opcjach** dodatku kliknij **Połącz z AsOne**, a w oknie AsOne **Zezwól**.

AsOne 0.1.37 nie zna jeszcze **Połącz z AsOne**. Zamiast kroku 3 skopiuj token z tej samej sekcji Preferencji,
wklej go w Opcjach dodatku w części **Zaawansowane** i kliknij **Zapisz**.

Połączone dodatki widać w AsOne w tej samej sekcji Preferencji. **Usuń** odcina dodatek od razu.

### Firefox

Potrzebny Firefox 140 lub nowszy i AsOne nowszy niż 0.1.37. Dopóki dodatku nie ma w katalogu dodatków Firefoksa,
ładuje się go tymczasowo: otwórz `about:debugging#/runtime/this-firefox`, kliknij **Załaduj tymczasowy dodatek…**
i wskaż plik `chrome-asone/manifest.json`. Dalej jak wyżej, od kroku 2. Firefox usuwa taki dodatek po zamknięciu –
po ponownym załadowaniu połącz go z AsOne jeszcze raz.

### Gdy AsOne jest zamknięty (Linux)

Mostek `asone-bridge` przyjmuje zdjęcia także wtedy, gdy AsOne nie jest otwarty, i sam go uruchamia. Wymaga
**Preferencje › Interfejs › Jedno okno programu** w AsOne. Uruchom `./bridge/install.sh` – wypisze **token** –
wklej go w Opcjach dodatku w części **Zaawansowane** i kliknij **Zapisz**. Mostek i odbiór w AsOne używają
tego samego adresu, więc działa tylko jedno z nich naraz: przed uruchomieniem instalatora wyłącz w AsOne
**Odbieraj zdjęcia z przeglądarki**.

## Jak używać

- **Zdjęcia produktu:** na stronie produktu kliknij ikonę dodatku. Zdjęcia produktu są już zaznaczone –
  popraw wybór, jeśli trzeba, i kliknij **Otwórz zaznaczone w AsOne**. Pozostałe obrazy strony są niżej, zwinięte.
- **Nazwa produktu:** zaznacz nazwę na stronie, kliknij prawym przyciskiem i wybierz
  **Wyślij do AsOne: "…"**.
- **Jedno zdjęcie:** kliknij zdjęcie prawym przyciskiem i wybierz **Otwórz obraz w AsOne**.

Dodatek sprawdza też większe wersje każdego zdjęcia i wysyła największą, jaką znajdzie.

## Dokumentacja techniczna

Budowa, działanie, testy i zasady pracy nad projektem: [docs/](docs/README.md).
