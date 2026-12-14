# Dokumentacja techniczna

Dla osób, które rozwijają dodatek i mostek. Opis dla użytkowników jest w [README](../README.md) projektu.

| Plik | Co opisuje |
|---|---|
| [architektura.md](architektura.md) | Części projektu, przepływ danych od strony do AsOne, model bezpieczeństwa, limity |
| [dodatek.md](dodatek.md) | Dodatek przeglądarki (`chrome-asone/`): pliki, uprawnienia, komunikaty, zbieranie obrazów, wybór największej wersji |
| [galeria.md](galeria.md) | Rozpoznawanie galerii produktu na stronie (`chrome-asone/gallery.js`) |
| [mostek.md](mostek.md) | Lokalny mostek HTTP (`bridge/`): API, konfiguracja, usługa, zapis plików, uruchamianie AsOne |
| [testy.md](testy.md) | Testy, CI, narzędzie do sprawdzania galerii na zapisanych stronach, zasady pracy |

## Układ repozytorium

```
chrome-asone/          dodatek (Manifest V3), ładowany jako rozpakowany
  manifest.json
  background.js        worker: menu kontekstowe, pobieranie obrazów, wybór wersji, wysyłka do AsOne (albo mostka)
  popup.html/.js/.css  okienko pod ikoną dodatku
  options.html/.js     ustawienia: „Połącz z AsOne”, ręcznie adres i token (mostek)
  pairing.js           nazwa przeglądarki i komunikaty parowania (`POST /pair`)
  permissions.js       prośba o dostęp do domen ze zdjęciami (okienko i menu obrazu)
  content.js           skrypt wstrzykiwany do karty: obrazy strony i proponowana nazwa
  gallery.js           skrypt wstrzykiwany do karty: galeria produktu
  image_variants.js    adresy większych wersji, klucze obrazów, odczyt wymiarów z bajtów
bridge/                mostek (Python 3, sama biblioteka standardowa)
  asone_bridge.py      serwer HTTP na 127.0.0.1
  install.sh           konfiguracja z tokenem i usługa systemd --user
  asone-bridge.service wzór jednostki systemd
  test_bridge.py       testy mostka
tests/                 testy dodatku (Node, Chromium i Firefox)
tools/galeria/         sprawdzanie galerii w Chromium w kontenerze Podman
tools/firefox/         test dodatku w Firefoksie w kontenerze Podman
.github/workflows/     CI dla pull requestów
.coderabbit.yaml       ustawienia automatycznego przeglądu kodu
```

## Szybki start dla programisty

```bash
python3 -m unittest discover -s bridge -v                   # mostek
node --test tests/test_image_variants.js tests/test_gallery.js tests/test_pairing.js tests/test_permissions.js  # dodatek (Node)
tools/galeria/uruchom.sh --testy                            # galeria w Chromium (Podman)
tools/firefox/uruchom.sh                                    # dodatek w Firefoksie (Podman)
```

Po zmianie plików dodatku wystarczy kliknąć **Odśwież** przy dodatku w `chrome://extensions`. Po zmianie mostka:
`systemctl --user restart asone-bridge.service`.
