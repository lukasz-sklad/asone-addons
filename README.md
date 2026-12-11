# AsOne – dodatek do przeglądarki

Dodatek do Chrome i Brave, którym zaznaczasz na stronie zdjęcia produktu i jego nazwę, a potem jednym kliknięciem
wysyłasz je do programu [AsOne](https://github.com/LucasTerg/AsOne). Zdjęcia trafiają do otwartego okna AsOne,
gotowe do dalszej pracy.

## Instalacja

1. W AsOne włącz **Preferencje › Interfejs › Jedno okno programu**. Przekazywanie nazwy produktu wymaga AsOne
   nowszego niż 0.1.36.
2. Uruchom `./bridge/install.sh`. Instaluje mały program pomocniczy, przez który dodatek przekazuje zdjęcia
   do AsOne (na razie tylko Linux), i wypisuje **token**.
3. Otwórz `chrome://extensions` albo `brave://extensions`, włącz **Tryb programisty**, kliknij
   **Załaduj rozpakowane** i wskaż katalog `chrome-asone/`.
4. W **Opcjach** dodatku wklej token i kliknij **Testuj połączenie**.

## Jak używać

- **Zdjęcia produktu:** na stronie produktu kliknij ikonę dodatku. Zdjęcia produktu są już zaznaczone –
  popraw wybór, jeśli trzeba, i kliknij **Wyślij do AsOne**. Pozostałe obrazy strony są niżej, zwinięte.
- **Nazwa produktu:** zaznacz nazwę na stronie, kliknij prawym przyciskiem i wybierz
  **Wyślij do AsOne — nazwa produktu**.
- **Jedno zdjęcie:** kliknij zdjęcie prawym przyciskiem i wybierz **Wyślij obraz do AsOne**.

Dodatek sprawdza też większe wersje każdego zdjęcia i wysyła największą, jaką znajdzie.

## Dokumentacja techniczna

Budowa, działanie, testy i zasady pracy nad projektem: [docs/](docs/README.md).
