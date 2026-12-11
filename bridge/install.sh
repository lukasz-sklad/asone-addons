#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRIDGE_SCRIPT="$SCRIPT_DIR/asone_bridge.py"
SERVICE_SRC="$SCRIPT_DIR/asone-bridge.service"

CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/asone-bridge"
CONFIG_FILE="$CONFIG_DIR/config.json"
# Gdzie szukać jednostek, decyduje działający menedżer `systemd --user`, a nie środowisko tej powłoki.
# Bierzemy więc jego ścieżki wyszukiwania (właściwość UnitPath) przez D-Bus w formacie JSON – bez
# kodowania powłoki – i wybieramy stały katalog użytkownika (ten sam, w którym leży `user.control`).
# Ścieżkę konfiguracji jednostka i tak dostaje jawnie (ASONE_BRIDGE_CONFIG niżej).
SYSTEMD_DIR="$(busctl --user --json=short get-property org.freedesktop.systemd1 /org/freedesktop/systemd1 \
  org.freedesktop.systemd1.Manager UnitPath 2>/dev/null | python3 -c '
import json, sys
try:
    paths = json.load(sys.stdin)["data"]
except (ValueError, KeyError, TypeError):
    sys.exit(0)
for path in paths:
    if path.endswith("/systemd/user.control") and not path.startswith("/run/"):
        print(path[: -len(".control")])
        break
' || true)"
SYSTEMD_DIR="${SYSTEMD_DIR:-$HOME/.config/systemd/user}"
SERVICE_DEST="$SYSTEMD_DIR/asone-bridge.service"

mkdir -p "$CONFIG_DIR" "$SYSTEMD_DIR"
chmod 700 "$CONFIG_DIR"

if [[ ! -f "$CONFIG_FILE" ]]; then
  ASONE_FOUND="$(command -v asone || true)"
  if [[ -z "$ASONE_FOUND" && -x "$HOME/bin/asone" ]]; then
    ASONE_FOUND="$HOME/bin/asone"
  elif [[ -z "$ASONE_FOUND" && -x "$HOME/.local/bin/asone" ]]; then
    ASONE_FOUND="$HOME/.local/bin/asone"
  fi
  python3 - "$CONFIG_FILE" "$ASONE_FOUND" <<'PY'
import json, os, secrets, sys
cfg_path, asone_bin = sys.argv[1], sys.argv[2]
data = {
    "port": 47321,
    "token": secrets.token_hex(32),
    "downloads_dir": os.path.expanduser("~/Downloads/AsOne"),
}
if asone_bin:
    data["asone_bin"] = asone_bin
with open(cfg_path, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2, ensure_ascii=False)
    f.write("\n")
os.chmod(cfg_path, 0o600)
PY
else
  chmod 600 "$CONFIG_FILE"
fi

python3 - "$SERVICE_SRC" "$SERVICE_DEST" "$BRIDGE_SCRIPT" "$CONFIG_FILE" <<'PY'
import sys

src, dest, bridge, config_file = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]


def escape_systemd_quoted(value: str, *, expands_dollar: bool) -> str:
    """Treść napisu w cudzysłowie dla pliku jednostki systemd.

    Obie dyrektywy rozwijają specyfikatory (`%`) i znaki ucieczki C, ale `$` rozwija tylko
    `ExecStart=` – w `Environment=` podwojony dolar zostałby w wartości dosłownie.
    """
    out = value.replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%")
    if expands_dollar:
        out = out.replace("$", "$$")
    return out


content = open(src, encoding="utf-8").read()
out_lines: list[str] = []
for line in content.splitlines():
    if line.startswith("ExecStart="):
        env_value = escape_systemd_quoted(config_file, expands_dollar=False)
        exec_arg = escape_systemd_quoted(bridge, expands_dollar=True)
        out_lines.append(f'Environment="ASONE_BRIDGE_CONFIG={env_value}"')
        out_lines.append(f'ExecStart=/usr/bin/python3 "{exec_arg}"')
    elif not line.startswith("Environment=\"ASONE_BRIDGE_CONFIG="):
        out_lines.append(line)

with open(dest, "w", encoding="utf-8") as f:
    f.write("\n".join(out_lines) + "\n")
PY

systemctl --user daemon-reload
systemctl --user enable --now asone-bridge.service
systemctl --user restart asone-bridge.service

python3 - "$CONFIG_FILE" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1], encoding="utf-8"))
print("==============================================")
print("AsOne Bridge uruchomiony (systemd --user)")
print(f"Adres : http://127.0.0.1:{cfg.get('port', 47321)}")
print(f"Token : {cfg['token']}")
print(f"Plik  : {sys.argv[1]}")
print("==============================================")
PY
systemctl --user --no-pager --full status asone-bridge.service || true
