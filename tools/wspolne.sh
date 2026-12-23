#!/usr/bin/env bash
# Pliki wspólne dla dodatku przeglądarki (chrome-asone/) i Thunderbirda (thunderbird-asone/): parowanie, Opcje,
# wywołanie AsOne, teksty w obu językach i ikony. Źródłem jest chrome-asone/; oba dodatki ładują się prosto z folderu, więc
# thunderbird-asone/ ma kopie.
#
#   tools/wspolne.sh            # sprawdza, czy kopie są identyczne (CI)
#   tools/wspolne.sh --kopiuj   # kopiuje pliki z chrome-asone/ do thunderbird-asone/
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FILES=(
  i18n.js
  _locales/en/messages.json
  _locales/pl/messages.json
  bridge_client.js
  pairing.js
  options.html
  options.js
  icons/icon16.png
  icons/icon32.png
  icons/icon48.png
  icons/icon128.png
)
if [ "${1:-}" = "--kopiuj" ]; then
  for f in "${FILES[@]}"; do
    mkdir -p "$(dirname "$REPO/thunderbird-asone/$f")"
    cp "$REPO/chrome-asone/$f" "$REPO/thunderbird-asone/$f"
  done
  echo "Skopiowano ${#FILES[@]} plików do thunderbird-asone/."
  exit 0
fi
status=0
for f in "${FILES[@]}"; do
  if ! cmp -s "$REPO/chrome-asone/$f" "$REPO/thunderbird-asone/$f"; then
    echo "Różni się: thunderbird-asone/$f (popraw w chrome-asone/ i uruchom tools/wspolne.sh --kopiuj)" >&2
    status=1
  fi
done
[ "$status" = 0 ] && echo "Wspólne pliki są identyczne (${#FILES[@]})."
exit "$status"
