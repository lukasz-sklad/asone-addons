#!/usr/bin/env python3
"""Pakuje dodatki AsOne do czystych paczek dla sklepów i instalacji z pliku.

Tworzy powtarzalne archiwa ZIP/XPI (stała data i uprawnienia w nagłówkach ZIP):
- asone-chromium-<wersja>.zip   (Chrome, Brave, Edge, Vivaldi, Opera, Chromium)
- asone-firefox-<wersja>.xpi    (Firefox — addons.mozilla.org)
- asone-thunderbird-<wersja>.xpi (Thunderbird — addons.thunderbird.net i z pliku)
"""

from __future__ import annotations

import argparse
import copy
import json
import pathlib
import sys
import zipfile

ZIP_DATE = (2026, 1, 1, 0, 0, 0)
ZIP_FILE_MODE = 0o100644 << 16
IGNORED_SUFFIXES = {".pyc", ".crx", ".pem"}


def should_include(path: pathlib.Path, root: pathlib.Path) -> bool:
    if not path.is_file():
        return False
    if path.suffix.lower() in IGNORED_SUFFIXES:
        return False
    rel_parts = path.relative_to(root).parts
    return not any(part.startswith(".") or part == "__pycache__" for part in rel_parts)


def collect_source_files(src: pathlib.Path) -> list[pathlib.Path]:
    files = [p for p in src.rglob("*") if should_include(p, src)]
    return sorted(files, key=lambda p: p.relative_to(src).as_posix())


def collect_manifest_refs(manifest: dict) -> list[str]:
    refs: list[str] = []

    bg = manifest.get("background")
    if isinstance(bg, dict):
        sw = bg.get("service_worker")
        if isinstance(sw, str):
            refs.append(sw)
        scripts = bg.get("scripts")
        if isinstance(scripts, list):
            refs.extend(s for s in scripts if isinstance(s, str))

    for action_key in ("action", "message_display_action"):
        action = manifest.get(action_key)
        if isinstance(action, dict):
            popup = action.get("default_popup")
            if isinstance(popup, str):
                refs.append(popup)
            d_icon = action.get("default_icon")
            if isinstance(d_icon, str):
                refs.append(d_icon)
            elif isinstance(d_icon, dict):
                refs.extend(v for v in d_icon.values() if isinstance(v, str))

    opts_page = manifest.get("options_page")
    if isinstance(opts_page, str):
        refs.append(opts_page)

    opts_ui = manifest.get("options_ui")
    if isinstance(opts_ui, dict):
        page = opts_ui.get("page")
        if isinstance(page, str):
            refs.append(page)

    icons = manifest.get("icons")
    if isinstance(icons, dict):
        refs.extend(v for v in icons.values() if isinstance(v, str))

    return refs


def write_deterministic_zip(
    src: pathlib.Path,
    dest: pathlib.Path,
    manifest: dict,
) -> pathlib.Path:
    files = collect_source_files(src)
    rel_names = {p.relative_to(src).as_posix() for p in files}
    for ref in collect_manifest_refs(manifest):
        if ref not in rel_names:
            raise ValueError(f"{dest.name}: brak pliku '{ref}' wskazanego w manifest.json")

    manifest_bytes = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in files:
            rel = path.relative_to(src).as_posix()
            info = zipfile.ZipInfo(filename=rel, date_time=ZIP_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = ZIP_FILE_MODE
            data = manifest_bytes if rel == "manifest.json" else path.read_bytes()
            zf.writestr(info, data)
    return dest


def build_chromium_manifest(base: dict) -> dict:
    manifest = copy.deepcopy(base)
    bg = manifest.get("background")
    if isinstance(bg, dict):
        bg.pop("scripts", None)
    manifest.pop("browser_specific_settings", None)
    if manifest.get("background") != {"service_worker": "background.js"}:
        raise ValueError(f"Chromium: nieoczekiwane background w manifeście: {manifest.get('background')!r}")
    if "browser_specific_settings" in manifest:
        raise ValueError("Chromium: nieoczekiwane browser_specific_settings w manifeście")
    return manifest


def build_firefox_manifest(base: dict) -> dict:
    manifest = copy.deepcopy(base)
    bg = manifest.get("background")
    if isinstance(bg, dict):
        bg.pop("service_worker", None)
    if not isinstance(bg, dict) or not bg.get("scripts") or "service_worker" in bg:
        raise ValueError(f"Firefox: nieoczekiwane background w manifeście: {bg!r}")
    gecko_id = manifest.get("browser_specific_settings", {}).get("gecko", {}).get("id")
    if gecko_id != "open@asone.lmk.one":
        raise ValueError(f"Firefox: nieoczekiwane gecko.id: {gecko_id!r}")
    return manifest


def build_thunderbird_manifest(base: dict) -> dict:
    manifest = copy.deepcopy(base)
    gecko_id = manifest.get("browser_specific_settings", {}).get("gecko", {}).get("id")
    if gecko_id != "mail@asone.lmk.one":
        raise ValueError(f"Thunderbird: nieoczekiwane gecko.id: {gecko_id!r}")
    return manifest


def package_all(repo: pathlib.Path, out_dir: pathlib.Path, only_thunderbird: bool = False) -> list[pathlib.Path]:
    built: list[pathlib.Path] = []
    if not only_thunderbird:
        browser_src = repo / "chrome-asone"
        browser_manifest = json.loads((browser_src / "manifest.json").read_text(encoding="utf-8"))
        version = browser_manifest["version"]
        built.append(
            write_deterministic_zip(
                browser_src,
                out_dir / f"asone-chromium-{version}.zip",
                build_chromium_manifest(browser_manifest),
            )
        )
        built.append(
            write_deterministic_zip(
                browser_src,
                out_dir / f"asone-firefox-{version}.xpi",
                build_firefox_manifest(browser_manifest),
            )
        )

    tb_src = repo / "thunderbird-asone"
    tb_manifest = json.loads((tb_src / "manifest.json").read_text(encoding="utf-8"))
    tb_version = tb_manifest["version"]
    built.append(
        write_deterministic_zip(
            tb_src,
            out_dir / f"asone-thunderbird-{tb_version}.xpi",
            build_thunderbird_manifest(tb_manifest),
        )
    )
    return built


def main(argv: list[str] | None = None) -> int:
    default_repo = pathlib.Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="Buduje paczki dodatków AsOne dla sklepów.")
    parser.add_argument("repo", nargs="?", type=pathlib.Path, default=default_repo, help="Katalog repozytorium")
    parser.add_argument("out_dir", nargs="?", type=pathlib.Path, default=None, help="Katalog wyjściowy paczek")
    parser.add_argument(
        "--tylko-thunderbird",
        action="store_true",
        help="Tworzy wyłącznie paczkę dla Thunderbirda (.xpi)",
    )
    args = parser.parse_args(argv)
    repo = args.repo.resolve()
    out_dir = (args.out_dir if args.out_dir is not None else repo / ".cache" / "paczki").resolve()
    for path in package_all(repo, out_dir, only_thunderbird=args.tylko_thunderbird):
        print(path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
