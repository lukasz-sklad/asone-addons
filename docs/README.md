# Dokumentacja techniczna

Dla osób, które rozwijają dodatek i mostek. Opis dla użytkowników jest w [README](../README.md) projektu.

| Plik | Co opisuje |
|---|---|
| [architektura.md](architektura.md) | Części projektu, przepływ danych od strony do AsOne, model bezpieczeństwa, limity |
| [dodatek.md](dodatek.md) | Dodatek przeglądarki (`chrome-asone/`): pliki, uprawnienia, komunikaty, zbieranie obrazów, wybór największej wersji |
| [thunderbird.md](thunderbird.md) | Dodatek do Thunderbirda (`thunderbird-asone/`): zdjęcia z załączników, pliki wspólne z dodatkiem przeglądarki, test |
| [galeria.md](galeria.md) | Rozpoznawanie galerii produktu na stronie (`chrome-asone/gallery.js`) |
| [mostek.md](mostek.md) | Lokalny mostek HTTP (`bridge/`): API, konfiguracja, usługa, zapis plików, uruchamianie AsOne |
| [publikacja.md](publikacja.md) | Pakowanie dodatków do sklepów (`tools/paczki/spakuj.sh`), opisy uprawnień i polityka prywatności |
| [testy.md](testy.md) | Testy, CI, narzędzie do sprawdzania galerii na zapisanych stronach, zasady pracy |

## Układ repozytorium

```
chrome-asone/          dodatek (Manifest V3), ładowany jako rozpakowany
  manifest.json
  background.js        worker: menu kontekstowe, pobieranie obrazów, wybór wersji, wysyłka do AsOne (albo mostka)
  bridge_client.js     ustawienia (adres, token) i wywołanie AsOne z tła – wspólne z dodatkiem do Thunderbirda
  popup.html/.js/.css  okienko pod ikoną dodatku
  options.html/.js     ustawienia: „Połącz z AsOne”, ręcznie adres i token (mostek)
  pairing.js           nazwa przeglądarki i komunikaty parowania (`POST /pair`)
  permissions.js       prośba o dostęp do domen ze zdjęciami (okienko i menu obrazu)
  content.js           skrypt wstrzykiwany do karty: obrazy strony i proponowana nazwa
  gallery.js           skrypt wstrzykiwany do karty: galeria produktu
  image_variants.js    adresy większych wersji, klucze obrazów, odczyt wymiarów z bajtów
thunderbird-asone/     dodatek do Thunderbirda: zdjęcia z załączników (opis w thunderbird.md)
  background.js        menu na załącznikach, wysyłka zdjęć z wiadomości
  popup.html/.js/.css  okienko przycisku przy wiadomości
  attachments.js       wybór załączników, format po bajtach, nazwa z tematu, podział na zgłoszenia
  …                    kopie plików wspólnych z chrome-asone/ (tools/wspolne.sh)
bridge/                mostek (Python 3, sama biblioteka standardowa)
  asone_bridge.py      serwer HTTP na 127.0.0.1
  install.sh           konfiguracja z tokenem i usługa systemd --user
  asone-bridge.service wzór jednostki systemd
  test_bridge.py       testy mostka
tests/                 testy dodatków (Node, Chromium, Firefox i Thunderbird)
tools/galeria/         sprawdzanie galerii w Chromium w kontenerze Podman
tools/firefox/         test dodatku w Firefoksie w kontenerze Podman
tools/thunderbird/     test dodatku w Thunderbirdzie w kontenerze Podman, pakowanie do .xpi
tools/paczki/          pakowanie trzech czystych paczek dla sklepów (Chromium, Firefox, Thunderbird)
tools/wspolne.sh       sprawdzanie i kopiowanie plików wspólnych obu dodatków
.github/workflows/     CI dla pull requestów
.coderabbit.yaml       ustawienia automatycznego przeglądu kodu
```

## Szybki start dla programisty

```bash
python3 -m unittest discover -s bridge -v                   # mostek
node --test tests/test_*.js                                 # dodatki (Node)
tools/galeria/uruchom.sh --testy                            # galeria w Chromium (Podman)
tools/firefox/uruchom.sh                                    # dodatek w Firefoksie (Podman)
tools/thunderbird/uruchom.sh                                # dodatek w Thunderbirdzie (Podman)
tools/wspolne.sh                                            # pliki wspólne obu dodatków identyczne
tools/paczki/spakuj.sh                                      # trzy paczki do sklepów (.cache/paczki/)
```

Po zmianie plików dodatku wystarczy kliknąć **Odśwież** przy dodatku w `chrome://extensions`. Po zmianie mostka:
`systemctl --user restart asone-bridge.service`.
