#!/usr/bin/env bash
# Dodatek w Firefoksie ESR bez okna (tests/firefox) – w kontenerze Podman, bez sieci; nic nie instaluje się
# w systemie. Obraz budowany raz z tools/firefox/Containerfile.
#
#   tools/firefox/uruchom.sh              # wszystkie testy
#   tools/firefox/uruchom.sh -k galerie   # wybrane (argumenty idą do unittest)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
IMAGE=localhost/asone-firefox:geckodriver-0.37.1
if ! podman image exists "$IMAGE"; then
  podman build -q -t "$IMAGE" -f "$HERE/Containerfile" "$HERE" >/dev/null
fi
# Projekt tylko do odczytu; własna pamięć współdzielona zamiast --ipc=host.
exec podman run --rm --init --network=none --shm-size=1g -e PYTHONDONTWRITEBYTECODE=1 -v "$REPO:/work:ro,Z" -w /work \
  "$IMAGE" python3 -m unittest discover -s tests/firefox -v "$@"
