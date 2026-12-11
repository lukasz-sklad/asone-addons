#!/usr/bin/env bash
# Wykrywanie galerii produktu przez dodatek – Chromium bez okna w kontenerze Podman (obraz z Playwright,
# budowany raz z tools/galeria/Containerfile), nic nie instaluje się w systemie.
# Lista stron: .cache/galeria/strony.txt (nazwa i adres w linii; plik lokalny, poza gitem).
# Wyniki: .cache/galeria/<nazwa>/.
#
#   tools/galeria/uruchom.sh                  # wszystkie strony (zrzut robiony raz, potem bez sieci)
#   tools/galeria/uruchom.sh strona1 strona2  # wybrane
#   tools/galeria/uruchom.sh --na-zywo strona # zrzut strony od nowa
#   tools/galeria/uruchom.sh --testy          # testy na własnych stronach z tests/galeria/ (bez sieci)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
IMAGE=localhost/asone-galeria:1.66.0
if ! podman image exists "$IMAGE"; then
  podman build -q -t "$IMAGE" -f "$HERE/Containerfile" "$HERE" >/dev/null
fi
if [ "${1:-}" = "--testy" ]; then
  exec podman run --rm --init --ipc=host --network=none -v "$REPO:/work:Z" -w /work "$IMAGE" \
    python3 -m unittest discover -s tests/galeria -v
fi
mkdir -p "$REPO/.cache/galeria"
exec podman run --rm --init --ipc=host -v "$REPO:/work:Z" -w /work "$IMAGE" \
  python3 -u tools/galeria/sprawdz.py "$@"
