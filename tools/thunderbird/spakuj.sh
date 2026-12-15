#!/usr/bin/env bash
# Dodatek do Thunderbirda jako plik .xpi do instalacji na stałe: Dodatki i motywy › ⚙ › „Zainstaluj dodatek
# z pliku…”. Thunderbird nie wymaga podpisu dodatku. Wynik: .cache/thunderbird/asone-thunderbird-<wersja>.xpi
# (poza gitem). Potrzebny python3 (oraz git w repozytorium Git).
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
"$REPO/tools/wspolne.sh" >/dev/null
OUT="$REPO/.cache/thunderbird"
exec python3 -I "$REPO/tools/paczki/spakuj.py" --tylko-thunderbird "$REPO" "$OUT"
