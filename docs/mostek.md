# Mostek (`bridge/`)

`asone_bridge.py` to serwer HTTP/JSON w czystym Pythonie 3 (tylko biblioteka standardowa), który przyjmuje
od dodatku zdjęcia i nazwę produktu, zapisuje pliki i uruchamia `asone`. Dlaczego HTTP, a nie Native Messaging –
w [architektura.md](architektura.md).

## Instalacja (`install.sh`)

1. Tworzy `~/.config/asone-bridge/config.json` (katalog `0700`, plik `0600`, zapis atomowy). Istniejąca poprawna
   konfiguracja zostaje razem z tokenem; niepełna (po przerwanej instalacji) jest odkładana jako
   `config.json.uszkodzony` i tworzona od nowa.
2. Zapisuje jednostkę `asone-bridge.service` w katalogu jednostek użytkownika, który podaje działający
   `systemd --user` (przez D-Bus; domyślnie `~/.config/systemd/user`). Ścieżka skryptu i konfiguracji trafia
   do jednostki z poprawnym cytowaniem dla systemd.
3. `systemctl --user enable --now` i restart usługi, potem wypisuje token.

Instalator jest na razie tylko dla Linuksa z `systemd --user`.

## Konfiguracja

```json
{
  "port": 47321,
  "token": "<64 znaki szesnastkowe>",
  "downloads_dir": "~/Downloads/AsOne",
  "asone_bin": "/ścieżka/do/asone"
}
```

| Pole | Domyślnie | Uwagi |
|---|---|---|
| `port` | 47321 | 1–65535; adres zawsze `127.0.0.1` |
| `token` | – | wymagany |
| `downloads_dir` | `$XDG_DOWNLOAD_DIR/AsOne` albo `~/Downloads/AsOne` | katalog zapisu zdjęć |
| `asone_bin` | – | opcjonalny; zob. niżej |

Ścieżka konfiguracji: `$ASONE_BRIDGE_CONFIG`, inaczej `$XDG_CONFIG_HOME/asone-bridge/config.json`
(domyślnie `~/.config/…`).

**Szukanie `asone`** (przy każdym żądaniu, pierwszy wykonywalny plik): `$ASONE_BIN`, `asone_bin` z konfiguracji,
`asone` w `PATH`, `~/bin/asone`, `~/.local/bin/asone`, `/usr/bin/asone`, `/usr/local/bin/asone`.

## API

Każde żądanie wymaga nagłówka `X-AsOne-Token`. Odpowiedzi to JSON z polem `ok`; przy błędzie także `error`.
Odpowiedzi dla `chrome-extension://…` i (Firefox) `moz-extension://<uuid>` mają nagłówki CORS; `OPTIONS` (preflight)
przechodzi tylko z takim `Origin`.

### `GET /health`

Test połączenia z ustawień dodatku. Odpowiedź: `{ "ok": true, "asone_found": bool, "asone_bin": "…" | null }`.
Brak nagłówka `Origin` jest dopuszczony (przeglądarki go nie wysyłają z workera dodatku), obcy `Origin` – 403.

### `POST /open`

Wymaga `Origin: chrome-extension://…` albo `moz-extension://<uuid>` i `Content-Length` (najwyżej 128 MiB).

```json
{
  "name": "Nazwa produktu",
  "images": [
    { "filename": "zdjecie-1.jpg", "data_base64": "<base64 albo data:image/…;base64,…>" }
  ]
}
```

- Potrzebna nazwa albo co najmniej jeden obraz; obrazów najwyżej 100.
- Format obrazu z sygnatury bajtów: JPEG, PNG, GIF, WebP, AVIF, TIFF, BMP. Inny – 400. AVIF jak w AsOne i dodatku
  do Thunderbirda: marka `avif`/`avis` główna albo zgodna w pudełku `ftyp`.
- Pliki: `<downloads_dir>/<nazwa produktu>/` (bez nazwy: `inbox/`). Nazwa katalogu i plików bez znaków
  niedozwolonych i elementów ścieżki, skracana z zachowaniem UTF-8; katalog musi leżeć w `downloads_dir`.
  Zapis atomowy, bez nadpisywania – przy powtórzonej nazwie `-2`, `-3`…
- Uruchomienie: `asone [--name "<nazwa>"] [-- <ścieżki>]`, bez powłoki, w osobnej sesji. Gdy `asone` się nie
  uruchomi, zapisane pliki są usuwane.
- Odpowiedź: `{ "ok": true, "name": "…" | null, "saved": ["…"], "count": N }`.

| Kod | Kiedy |
|---|---|
| 400 | zły JSON, pola, base64, format obrazu, za dużo obrazów, nieprawidłowa ścieżka |
| 403 | brak tokenu, zły token albo niedozwolony `Origin` |
| 404 | nieznany adres |
| 411 / 413 | brak `Content-Length` / za duże żądanie |
| 500 | nie znaleziono `asone`, błąd zapisu, nie udało się uruchomić `asone` |

## Po stronie AsOne

AsOne z włączonym **Preferencje › Interfejs › Jedno okno programu** przekazuje zdjęcia i nazwę z nowego
wywołania do działającego okna (IPC programu). Mostek potwierdza przekazanie do `asone`, nie ustawienie nazwy
w edytorze. Starszy AsOne (do 0.1.36) nie zna `--name`: zdjęcia się otworzą, nazwa nie dotrze, a mostek i tak
odpowie `ok`, bo nie czeka na wynik procesu.

## Praca nad mostkiem

```bash
python3 -m unittest discover -s bridge -v       # testy (serwer na losowym porcie, atrapa uruchamiania asone)
systemctl --user restart asone-bridge.service   # po zmianie kodu
journalctl --user -u asone-bridge.service -f    # start i błędy usługi (żądań mostek nie zapisuje)
```

Zasady (sprawdza je też automatyczny przegląd, `.coderabbit.yaml`): tylko biblioteka standardowa, tylko
`127.0.0.1`, token porównywany przez `hmac.compare_digest`, kontrola `Origin`, format po sygnaturze bajtów,
ochrona ścieżek (`is_relative_to`), uruchamianie bez `shell=True`.
