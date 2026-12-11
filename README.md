# AsOne Addons — dodatki przeglądarkowe i lokalny mostek

Dodatki przeglądarkowe (Chrome / Brave) i lokalny mostek HTTP współpracujące z edytorem **AsOne**.

## Dlaczego lokalny mostek HTTP (`127.0.0.1`)?

Na SteamOS przeglądarki **Brave** (`com.brave.Browser`) oraz **Google Chrome Dev** (`com.google.ChromeDev`)
działają w sandboxie Flatpak. Klasyczny Native Messaging Host uruchamiany z wnętrza sandboxa przeglądarki
nie miałby dostępu do natywnej binarki `asone` na hoście bez osłabiania izolacji przeglądarki.

`bridge/asone_bridge.py` działa po stronie hosta (czysty Python 3 stdlib, usługa `systemd --user`)
na `127.0.0.1:47321`, uwierzytelnia każde żądanie losowym tokenem (`X-AsOne-Token`) i dopuszcza
wyłącznie rozszerzenia (`Origin: chrome-extension://…`). Dzięki temu ten sam dodatek działa w Brave/Chrome
z Flatpaka i w zwykłej instalacji Chrome/Chromium. Skrypt instalacyjny mostka jest na razie tylko dla Linuksa
(`systemd --user`).

## Szybka instalacja

1. **Wymagania w AsOne:**
   - Włącz **Preferencje › Interfejs › Jedno okno programu**, aby zdjęcia i nazwy trafiały do otwartego okna.
   - Do przekazywania nazwy z `--name` potrzebna jest wersja AsOne z gałęzi `feat/cli-name` (lub nowsza po scaleniu).

2. **Uruchom mostek na hoście:**
   ```bash
   ./bridge/install.sh
   ```
   Skrypt utworzy `~/.config/asone-bridge/config.json` (z prawami `0600` i losowym tokenem),
   zainstaluje oraz uruchomi usługę `systemd --user` (`asone-bridge.service`) i wypisze **Token**.

3. **Załaduj rozszerzenie w Brave lub Chrome:**
   - Otwórz `brave://extensions` albo `chrome://extensions`.
   - Włącz **Tryb programisty** (Developer mode).
   - Kliknij **Załaduj rozpakowane** (Load unpacked) i wskaż katalog `chrome-asone/`.

4. **Wklej token:**
   - Otwórz **Opcje** rozszerzenia (albo kliknij ikonę dodatku → `⚙ Opcje`).
   - Wklej token wypisany przez `./bridge/install.sh` i kliknij **Testuj połączenie**.

## Jak używać

- **Zaznaczony tekst → nazwa produktu:** zaznacz tytuł produktu na stronie, kliknij PPM i wybierz
  **Wyślij do AsOne — nazwa produktu: „…”**. Nazwa z zachowaną wielkością liter trafi wprost
  do pola nazwy w otwartym oknie AsOne.
- **Pojedyncze zdjęcie:** kliknij PPM na obrazie → **Wyślij obraz do AsOne** (jeśli wcześniej wysłałeś
  na tej karcie nazwę produktu, zostanie dołączona automatycznie).
- **Zdjęcia produktu (popup pod ikoną rozszerzenia):** na stronie produktu u góry są zdjęcia z galerii
  produktu – zaznaczone, każde raz (miniatura i duże zdjęcie tego samego ujęcia to jedna pozycja).
  Pozostałe obrazy strony (menu, banery, polecane produkty) są niżej, zwinięte w „Inne obrazy na stronie”
  i niezaznaczone. Gdy dodatek nie rozpozna galerii, pokazuje wszystkie obrazy jak dotąd. Obrazy zbiera
  z aktywnej karty z użyciem sesji i ciasteczek przeglądarki (działa także w hurtowniach za logowaniem).
- **Automatyczny wybór największej wersji obrazu:** przed wysłaniem do AsOne dodatek sprawdza także
  warianty o wyższej rozdzielczości (m.in. usuwa parametry rozmiaru typu `?w=1530&h=1530`, katalogi
  pamięci podręcznej i znaczniki rozmiaru w adresach popularnych platform sklepów i serwerów obrazów),
  mierzy rzeczywiste wymiary pobrań i przesyła wyłącznie największy poprawny wariant każdego zdjęcia.

## Testy

```bash
python3 -m unittest discover -s bridge -v
node --test tests/test_image_variants.js tests/test_gallery.js
tools/galeria/uruchom.sh --testy   # wykrywanie galerii w Chromium (kontener Podman z Playwright)
```
