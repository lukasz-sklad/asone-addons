#!/usr/bin/env bash
# Dodatek do Thunderbirda jako plik .xpi do instalacji na stałe: Dodatki i motywy › ⚙ › „Zainstaluj dodatek
# z pliku…”. Thunderbird nie wymaga podpisu dodatku. Wynik: .cache/thunderbird/asone-thunderbird-<wersja>.xpi
# (poza gitem). Potrzebny tylko python3.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
"$REPO/tools/wspolne.sh" >/dev/null
OUT="$REPO/.cache/thunderbird"
mkdir -p "$OUT"
python3 -I - "$REPO/thunderbird-asone" "$OUT" <<'PY'
import json, pathlib, sys, zipfile
src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
version = json.loads((src / "manifest.json").read_text(encoding="utf-8"))["version"]
xpi = out / f"asone-thunderbird-{version}.xpi"
with zipfile.ZipFile(xpi, "w", zipfile.ZIP_DEFLATED) as z:
    for path in sorted(p for p in src.rglob("*") if p.is_file()):
        z.write(path, path.relative_to(src).as_posix())
print(xpi)
PY
