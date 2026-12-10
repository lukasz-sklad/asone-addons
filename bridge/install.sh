#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRIDGE_SCRIPT="$SCRIPT_DIR/asone_bridge.py"
SERVICE_SRC="$SCRIPT_DIR/asone-bridge.service"

CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/asone-bridge"
CONFIG_FILE="$CONFIG_DIR/config.json"
MGR_XDG_CONFIG_HOME="$(systemctl --user show-environment 2>/dev/null | sed -n 's/^XDG_CONFIG_HOME=//p' | head -n1 || true)"
SYSTEMD_BASE_DIR="${MGR_XDG_CONFIG_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}}"
SYSTEMD_DIR="$SYSTEMD_BASE_DIR/systemd/user"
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


def escape_systemd_arg(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("%", "%%")
        .replace("$", "$$")
    )


content = open(src, encoding="utf-8").read()
out_lines: list[str] = []
for line in content.splitlines():
    if line.startswith("ExecStart="):
        out_lines.append(f'Environment="ASONE_BRIDGE_CONFIG={escape_systemd_arg(config_file)}"')
        out_lines.append(f'ExecStart=/usr/bin/python3 "{escape_systemd_arg(bridge)}"')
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
