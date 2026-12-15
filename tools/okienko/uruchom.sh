#!/usr/bin/env bash
# Okienko dodatków w prawdziwym panelu Firefoksa i Thunderbirda (tests/okienko) – wirtualny ekran w kontenerze
# Podman, bez sieci; nic nie instaluje się w systemie. Obrazy budowane raz: tools/thunderbird/Containerfile
# i na nim tools/okienko/Containerfile.
#
#   tools/okienko/uruchom.sh                # wszystkie testy
#   tools/okienko/uruchom.sh -k Thunderbird # wybrane (argumenty idą do unittest)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
BASE=localhost/asone-thunderbird:geckodriver-0.37.1
IMAGE=localhost/asone-okienko:geckodriver-0.37.1
if ! podman image exists "$BASE"; then
  podman build -q -t "$BASE" -f "$REPO/tools/thunderbird/Containerfile" "$REPO/tools/thunderbird" >/dev/null
fi
if ! podman image exists "$IMAGE"; then
  podman build -q --build-arg BASE="$BASE" -t "$IMAGE" -f "$HERE/Containerfile" "$HERE" >/dev/null
fi
# Projekt tylko do odczytu; własna pamięć współdzielona zamiast --ipc=host. Xvfb uruchamia sam test.
exec podman run --rm --init --network=none --shm-size=1g -e PYTHONDONTWRITEBYTECODE=1 -v "$REPO:/work:ro,Z" -w /work \
  "$IMAGE" python3 -m unittest discover -s tests/okienko -v "$@"
