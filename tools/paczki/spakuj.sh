#!/usr/bin/env bash
# Buduje wszystkie trzy paczki do wysłania do sklepów i instalacji z pliku:
#   - asone-chromium-<wersja>.zip    (Chrome Web Store: Chrome, Brave, Edge, Vivaldi, Opera, Chromium)
#   - asone-firefox-<wersja>.xpi     (addons.mozilla.org)
#   - asone-thunderbird-<wersja>.xpi (addons.thunderbird.net / instalacja z pliku)
# Wynik domyślnie trafia do .cache/paczki/ (poza gitem). Wymaga python3 oraz czystej rewizji HEAD w repozytorium Git.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
"$REPO/tools/wspolne.sh" >/dev/null
OUT="${1:-$REPO/.cache/paczki}"
exec python3 -I "$REPO/tools/paczki/spakuj.py" "$REPO" "$OUT"
