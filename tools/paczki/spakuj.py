#!/usr/bin/env python3
"""Pakuje dodatki AsOne do czystych paczek dla sklepów z zatwierdzonej rewizji HEAD.

Każde uruchomienie tworzy nowy, niezmienny podkatalog wydanie-<skrót-HEAD>-<id>/ wewnątrz
katalogu wyjściowego (domyślnie .cache/paczki/) z powtarzalnymi archiwami ZIP/XPI:
- asone-chromium-<wersja>.zip    (Chrome, Brave, Edge, Vivaldi, Opera, Chromium)
- asone-firefox-<wersja>.xpi     (Firefox — addons.mozilla.org)
- asone-thunderbird-<wersja>.xpi (Thunderbird — addons.thunderbird.net)
"""

from __future__ import annotations

import argparse
import copy
import errno
import html.parser
import json
import os
import pathlib
import posixpath
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import zipfile

ZIP_DATE = (2026, 1, 1, 0, 0, 0)
ZIP_FILE_MODE = 0o100644 << 16
IGNORED_SUFFIXES = {".pyc", ".crx", ".pem"}
GIT_REPO_ENV_VARS = frozenset({
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
    "GIT_PREFIX",
    "GIT_CEILING_DIRECTORIES",
})


def clean_git_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Zwraca kopię os.environ pozbawioną zmiennych przekierowujących repozytorium Git."""
    env = {k: v for k, v in os.environ.items() if k not in GIT_REPO_ENV_VARS}
    env["GIT_NO_REPLACE_OBJECTS"] = "1"
    if extra:
        env.update(extra)
    return env


def should_include(path: pathlib.Path, root: pathlib.Path) -> bool:
    if not path.is_file():
        return False
    if path.suffix.lower() in IGNORED_SUFFIXES:
        return False
    rel_parts = path.relative_to(root).parts
    return not any(part.startswith(".") or part == "__pycache__" for part in rel_parts)


def _assert_no_symlinks(src: pathlib.Path, candidates: list[pathlib.Path]) -> None:
    if src.is_symlink():
        raise ValueError(f"Niedozwolone dowiązanie symboliczne w źródłach dodatku: {src}")
    checked_dirs: set[pathlib.Path] = {src}
    for path in candidates:
        if path.is_symlink():
            raise ValueError(f"Niedozwolone dowiązanie symboliczne w źródłach dodatku: {path}")
        cur = path.parent
        while cur not in checked_dirs and cur != cur.parent:
            if cur.is_symlink():
                raise ValueError(f"Niedozwolone dowiązanie symboliczne w źródłach dodatku: {cur}")
            checked_dirs.add(cur)
            cur = cur.parent


EXPECTED_FILES: dict[str, frozenset[str]] = {
    "chrome-asone": frozenset({
        "manifest.json",
        "_locales/en/messages.json",
        "_locales/pl/messages.json",
        "background.js",
        "bridge_client.js",
        "content.js",
        "gallery.js",
        "i18n.js",
        "image_variants.js",
        "options.html",
        "options.js",
        "pairing.js",
        "permissions.js",
        "popup.css",
        "popup.html",
        "popup.js",
        "sent.js",
        "icons/icon16.png",
        "icons/icon32.png",
        "icons/icon48.png",
        "icons/icon128.png",
    }),
    "thunderbird-asone": frozenset({
        "manifest.json",
        "_locales/en/messages.json",
        "_locales/pl/messages.json",
        "attachments.js",
        "background.js",
        "bridge_client.js",
        "i18n.js",
        "options.html",
        "options.js",
        "pairing.js",
        "popup.css",
        "popup.html",
        "popup.js",
        "icons/icon16.png",
        "icons/icon32.png",
        "icons/icon48.png",
        "icons/icon128.png",
    }),
}

EXTERNAL_URL_PREFIXES = (
    "http://",
    "https://",
    "data:",
    "chrome://",
    "moz-extension://",
    "chrome-extension://",
    "#",
)


class _HtmlAssetParser(html.parser.HTMLParser):
    """Zbiera lokalne odwołania do skryptów, arkuszy stylów i obrazów w pliku HTML."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.raw_refs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if tag == "script":
            src = attr_map.get("src")
            if src:
                self.raw_refs.append(src)
        elif tag == "link":
            href = attr_map.get("href")
            if href:
                self.raw_refs.append(href)
        elif tag == "img":
            src = attr_map.get("src")
            if src:
                self.raw_refs.append(src)
            srcset = attr_map.get("srcset")
            if srcset:
                for candidate in srcset.split(","):
                    tokens = candidate.strip().split()
                    if tokens:
                        self.raw_refs.append(tokens[0])


def collect_html_refs(html_rel: str, html_bytes: bytes) -> list[str]:
    parser = _HtmlAssetParser()
    parser.feed(html_bytes.decode("utf-8"))
    parser.close()

    base_dir = posixpath.dirname(html_rel)
    refs: list[str] = []
    for raw in parser.raw_refs:
        cleaned = raw.strip()
        if not cleaned or cleaned.lower().startswith(EXTERNAL_URL_PREFIXES):
            continue
        cleaned = cleaned.split("#", 1)[0].split("?", 1)[0].strip()
        if not cleaned:
            continue
        if cleaned.startswith("/"):
            raise ValueError(f"{html_rel}: bezwzględne odwołanie poza pakietem: {raw}")
        resolved = posixpath.normpath(posixpath.join(base_dir, cleaned)) if base_dir else posixpath.normpath(cleaned)
        if resolved == ".." or resolved.startswith("../") or resolved.startswith("/"):
            raise ValueError(f"{html_rel}: odwołanie poza katalog dodatku: {raw}")
        refs.append(resolved)
    return refs


def _read_git_blobs(repo: pathlib.Path, oids: list[str]) -> list[bytes]:
    if not oids:
        return []
    payload = ("\n".join(oids) + "\n").encode("ascii")
    res = subprocess.run(
        ["git", "-C", str(repo), "cat-file", "--batch"],
        input=payload,
        capture_output=True,
        check=True,
        env=clean_git_env(),
    )
    raw = res.stdout
    pos = 0
    blobs: list[bytes] = []
    for expected_oid in oids:
        nl = raw.find(b"\n", pos)
        if nl == -1:
            raise ValueError(f"Nieoczekiwany koniec strumienia git cat-file dla obiektu {expected_oid}")
        header = raw[pos:nl].decode("utf-8")
        parts = header.split()
        if len(parts) != 3 or parts[0] != expected_oid or parts[1] != "blob":
            raise ValueError(f"Nieprawidłowy obiekt Git w HEAD: {header}")
        size = int(parts[2])
        pos = nl + 1
        data = raw[pos : pos + size]
        if len(data) != size or raw[pos + size : pos + size + 1] != b"\n":
            raise ValueError(f"Uszkodzony rozmiar obiektu Git {expected_oid}")
        pos += size + 1
        blobs.append(data)
    return blobs


def _resolve_head_commit(repo: pathlib.Path) -> str:
    head_check = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--verify", "HEAD^{commit}"],
        capture_output=True,
        text=True,
        env=clean_git_env(),
    )
    if head_check.returncode != 0:
        raise ValueError("Repozytorium Git nie ma zatwierdzonej rewizji HEAD")
    return head_check.stdout.strip()


def _assert_clean_git_commit(repo: pathlib.Path, commit_oid: str, paths: list[str], error_message: str) -> None:
    git_env = clean_git_env()
    for diff_args in (
        ["diff", "--quiet", commit_oid, "--", *paths],
        ["diff", "--cached", "--quiet", commit_oid, "--", *paths],
    ):
        diff_res = subprocess.run(
            ["git", "-C", str(repo), *diff_args],
            capture_output=True,
            env=git_env,
        )
        if diff_res.returncode != 0:
            raise ValueError(error_message)


def _hash_working_tree_paths(repo: pathlib.Path, repo_rels: list[str]) -> list[str]:
    if not repo_rels:
        return []
    payload = ("\n".join(repo_rels) + "\n").encode("utf-8")
    res = subprocess.run(
        ["git", "-C", str(repo), "hash-object", "--stdin-paths"],
        input=payload,
        capture_output=True,
        check=True,
        env=clean_git_env(),
    )
    oids = res.stdout.decode("ascii").splitlines()
    if len(oids) != len(repo_rels):
        raise ValueError("Nieoczekiwana liczba wyników git hash-object")
    return oids


def collect_git_commit_entries(repo: pathlib.Path, src: pathlib.Path, commit_oid: str) -> list[tuple[str, bytes]]:
    rel_src = src.relative_to(repo).as_posix()
    res = subprocess.run(
        ["git", "-C", str(repo), "ls-tree", "-r", "-z", commit_oid, "--", rel_src],
        capture_output=True,
        check=True,
        env=clean_git_env(),
    )
    parsed_entries: list[tuple[pathlib.Path, str, str]] = []
    candidates: list[pathlib.Path] = []
    for raw_entry in res.stdout.split(b"\x00"):
        if not raw_entry:
            continue
        meta, repo_rel = raw_entry.decode("utf-8").split("\t", 1)
        mode, obj_type, oid = meta.split(" ")
        if obj_type != "blob" or mode not in ("100644", "100755"):
            raise ValueError(f"Niedozwolony wpis Git ({mode} {obj_type}) w źródłach dodatku: {repo_rel}")
        path = repo / repo_rel
        if not path.exists() and not path.is_symlink():
            raise ValueError(f"Brak pliku śledzonego w gicie: {path}")
        candidates.append(path)
        parsed_entries.append((path, oid, repo_rel))

    _assert_no_symlinks(src, candidates)
    included = [(path, oid, repo_rel) for path, oid, repo_rel in parsed_entries if should_include(path, src)]
    wt_oids = _hash_working_tree_paths(repo, [repo_rel for _, _, repo_rel in included])
    for (_, oid, repo_rel), wt_oid in zip(included, wt_oids, strict=True):
        if wt_oid != oid:
            raise ValueError(f"Plik roboczy różni się od rewizji HEAD: {repo_rel}")
    blobs = _read_git_blobs(repo, [oid for _, oid, _ in included])
    entries = [(path.relative_to(src).as_posix(), blob_bytes) for (path, _, _), blob_bytes in zip(included, blobs, strict=True)]
    return sorted(entries, key=lambda item: item[0])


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
    src_name: str,
    entries: list[tuple[str, bytes]],
    dest_path: pathlib.Path,
    final_name: str,
    manifest: dict,
    *,
    shared_bytes: dict[str, bytes],
) -> pathlib.Path:
    entry_map = dict(entries)
    rel_names = set(entry_map)

    expected = EXPECTED_FILES.get(src_name)
    if expected is not None:
        missing = sorted(expected - rel_names)
        extra = sorted(rel_names - expected)
        if missing or extra:
            raise ValueError(
                f"{final_name}: niezgodna lista plików dodatku (brakujące={missing}, nadmiarowe={extra})"
            )

    for ref in collect_manifest_refs(manifest):
        if ref not in rel_names:
            raise ValueError(f"{final_name}: brak pliku '{ref}' wskazanego w manifest.json")

    for rel, data in entries:
        if rel.endswith(".html"):
            for html_ref in collect_html_refs(rel, data):
                if html_ref not in rel_names:
                    raise ValueError(f"{final_name}: brak pliku '{html_ref}' wskazanego w {rel}")

    for shared_rel, expected_data in shared_bytes.items():
        if shared_rel not in entry_map:
            raise ValueError(f"{final_name}: brak wspólnego pliku '{shared_rel}' w budowanym archiwum")
        if entry_map[shared_rel] != expected_data:
            raise ValueError(f"{final_name}: niezgodna zawartość wspólnego pliku '{shared_rel}'")

    manifest_bytes = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    with zipfile.ZipFile(dest_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel, data in entries:
            info = zipfile.ZipInfo(filename=rel, date_time=ZIP_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = ZIP_FILE_MODE
            zf.writestr(info, manifest_bytes if rel == "manifest.json" else data)
    return dest_path


CHROMIUM_VERSION_RE = re.compile(r"^(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){0,3}$")


def validate_chromium_version(raw_version: object) -> str:
    if not isinstance(raw_version, str) or not CHROMIUM_VERSION_RE.fullmatch(raw_version):
        raise ValueError(
            f"Chromium: nieprawidłowe pole version {raw_version!r} (wymagane 1–4 członów liczbowych 0..65535 "
            "rozdzielonych kropkami; dopiski typu beta umieszczaj w version_name)"
        )
    if any(int(part) > 65535 for part in raw_version.split(".")):
        raise ValueError(f"Chromium: człon wersji poza zakresem 0..65535: {raw_version!r}")
    return raw_version


def build_chromium_manifest(base: dict) -> dict:
    manifest = copy.deepcopy(base)
    validate_chromium_version(manifest.get("version"))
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


def validate_out_dir(repo: pathlib.Path, out_dir: pathlib.Path) -> None:
    out_resolved = out_dir.resolve()
    for folder in ("chrome-asone", "thunderbird-asone"):
        src_resolved = (repo / folder).resolve()
        if out_resolved == src_resolved or out_resolved.is_relative_to(src_resolved):
            raise ValueError(f"Katalog wyjściowy nie może leżeć wewnątrz źródeł dodatku: {out_dir}")


SHARED_FILES = (
    "i18n.js",
    "_locales/en/messages.json",
    "_locales/pl/messages.json",
    "bridge_client.js",
    "pairing.js",
    "options.html",
    "options.js",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "icons/icon128.png",
)


def package_all(repo: pathlib.Path, out_dir: pathlib.Path) -> list[pathlib.Path]:
    validate_out_dir(repo, out_dir)
    if not (repo / ".git").exists():
        raise ValueError("Budowanie paczek do sklepów wymaga repozytorium Git z zatwierdzoną rewizją HEAD")

    commit_oid = _resolve_head_commit(repo)
    _assert_clean_git_commit(
        repo,
        commit_oid,
        ["chrome-asone", "thunderbird-asone"],
        "Źródła dodatków zawierają niezatwierdzone zmiany względem HEAD",
    )
    browser_entries = collect_git_commit_entries(repo, repo / "chrome-asone", commit_oid)
    tb_entries = collect_git_commit_entries(repo, repo / "thunderbird-asone", commit_oid)
    browser_map = dict(browser_entries)
    tb_map = dict(tb_entries)

    shared_bytes: dict[str, bytes] = {}
    for rel in SHARED_FILES:
        if rel not in browser_map or rel not in tb_map:
            raise ValueError(f"Brak pliku wspólnego obu dodatków w rewizji HEAD: {rel}")
        if browser_map[rel] != tb_map[rel]:
            raise ValueError(f"Różni się wspólny plik dodatków: thunderbird-asone/{rel}")
        shared_bytes[rel] = browser_map[rel]

    if "manifest.json" not in browser_map or "manifest.json" not in tb_map:
        raise ValueError("Brak manifest.json w zatwierdzonej rewizji HEAD")
    browser_manifest = json.loads(browser_map["manifest.json"].decode("utf-8"))
    tb_manifest = json.loads(tb_map["manifest.json"].decode("utf-8"))
    version = validate_chromium_version(browser_manifest.get("version"))
    tb_version = tb_manifest["version"]
    build_jobs = [
        ("chrome-asone", browser_entries, f"asone-chromium-{version}.zip", build_chromium_manifest(browser_manifest)),
        ("chrome-asone", browser_entries, f"asone-firefox-{version}.xpi", build_firefox_manifest(browser_manifest)),
        ("thunderbird-asone", tb_entries, f"asone-thunderbird-{tb_version}.xpi", build_thunderbird_manifest(tb_manifest)),
    ]

    out_dir.mkdir(parents=True, exist_ok=True)
    stage_dir = pathlib.Path(tempfile.mkdtemp(prefix=f".robocze-{commit_oid[:12]}-", dir=out_dir))
    run_dir: pathlib.Path | None = None
    try:
        for src_name, entries, final_name, manifest_variant in build_jobs:
            write_deterministic_zip(
                src_name,
                entries,
                stage_dir / final_name,
                final_name,
                manifest_variant,
                shared_bytes=shared_bytes,
            )
        if _resolve_head_commit(repo) != commit_oid:
            raise ValueError("Rewizja HEAD zmieniła się w trakcie budowania paczek")
        for _ in range(64):
            candidate = out_dir / f"wydanie-{commit_oid[:12]}-{secrets.token_hex(4)}"
            if os.path.lexists(candidate):
                continue
            try:
                os.rename(stage_dir, candidate)
                run_dir = candidate
                break
            except FileExistsError:
                continue
            except OSError as err:
                if err.errno in (errno.EEXIST, errno.ENOTEMPTY):
                    continue
                raise
        if run_dir is None:
            raise RuntimeError("Nie udało się utworzyć unikalnego katalogu wydania")
        return [run_dir / final_name for _, _, final_name, _ in build_jobs]
    except BaseException as exc:
        if run_dir is None and os.path.lexists(stage_dir):
            try:
                shutil.rmtree(stage_dir)
            except OSError as cleanup_err:
                msg = f"Nie udało się usunąć katalogu roboczego '{stage_dir}': {cleanup_err}"
                if hasattr(exc, "add_note"):
                    exc.add_note(msg)
                else:
                    print(msg, file=sys.stderr)
        raise


def main(argv: list[str] | None = None) -> int:
    default_repo = pathlib.Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="Buduje paczki dodatków AsOne dla sklepów.")
    parser.add_argument("repo", nargs="?", type=pathlib.Path, default=default_repo, help="Katalog repozytorium")
    parser.add_argument("out_dir", nargs="?", type=pathlib.Path, default=None, help="Katalog wyjściowy paczek")
    args = parser.parse_args(argv)
    repo = args.repo.resolve()
    out_dir = (args.out_dir if args.out_dir is not None else repo / ".cache" / "paczki").resolve()
    for path in package_all(repo, out_dir):
        print(path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
