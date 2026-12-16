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
import html.parser
import json
import os
import pathlib
import posixpath
import subprocess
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
        "background.js",
        "bridge_client.js",
        "content.js",
        "gallery.js",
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
        "attachments.js",
        "background.js",
        "bridge_client.js",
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


def _assert_clean_git_tree(repo: pathlib.Path, paths: list[str], error_message: str) -> None:
    git_env = clean_git_env()
    head_check = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--verify", "HEAD^{commit}"],
        capture_output=True,
        env=git_env,
    )
    if head_check.returncode != 0:
        raise ValueError("Repozytorium Git nie ma zatwierdzonej rewizji HEAD")
    for diff_args in (["diff", "--quiet", "HEAD", "--", *paths], ["diff", "--cached", "--quiet", "HEAD", "--", *paths]):
        diff_res = subprocess.run(
            ["git", "-C", str(repo), *diff_args],
            capture_output=True,
            env=git_env,
        )
        if diff_res.returncode != 0:
            raise ValueError(error_message)


def collect_source_entries(repo: pathlib.Path, src: pathlib.Path, *, require_git: bool) -> list[tuple[str, bytes]]:
    has_git = (repo / ".git").exists()
    if require_git and not has_git:
        raise ValueError("Budowanie paczek do sklepów wymaga repozytorium Git z zatwierdzoną rewizją HEAD")

    if has_git:
        rel_src = src.relative_to(repo).as_posix()
        _assert_clean_git_tree(
            repo,
            [rel_src],
            f"Źródła dodatku w '{rel_src}' zawierają niezatwierdzone zmiany względem HEAD",
        )
        res = subprocess.run(
            ["git", "-C", str(repo), "ls-tree", "-r", "-z", "HEAD", "--", rel_src],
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
        blobs = _read_git_blobs(repo, [oid for _, oid, _ in included])
        entries: list[tuple[str, bytes]] = []
        for (path, _, repo_rel), blob_bytes in zip(included, blobs, strict=True):
            if path.read_bytes() != blob_bytes:
                raise ValueError(f"Plik roboczy różni się od rewizji HEAD: {repo_rel}")
            entries.append((path.relative_to(src).as_posix(), blob_bytes))
        return sorted(entries, key=lambda item: item[0])

    candidates = list(src.rglob("*"))
    _assert_no_symlinks(src, candidates)
    files = sorted((p for p in candidates if should_include(p, src)), key=lambda p: p.relative_to(src).as_posix())
    return [(p.relative_to(src).as_posix(), p.read_bytes()) for p in files]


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
    repo: pathlib.Path,
    src: pathlib.Path,
    tmp_dest: pathlib.Path,
    final_name: str,
    manifest: dict,
    *,
    require_git: bool,
    shared_bytes: dict[str, bytes],
) -> pathlib.Path:
    entries = collect_source_entries(repo, src, require_git=require_git)
    entry_map = dict(entries)
    rel_names = set(entry_map)

    expected = EXPECTED_FILES.get(src.name)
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
    with zipfile.ZipFile(tmp_dest, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel, data in entries:
            info = zipfile.ZipInfo(filename=rel, date_time=ZIP_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = ZIP_FILE_MODE
            zf.writestr(info, manifest_bytes if rel == "manifest.json" else data)
    return tmp_dest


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


def validate_out_dir(repo: pathlib.Path, out_dir: pathlib.Path) -> None:
    out_resolved = out_dir.resolve()
    for folder in ("chrome-asone", "thunderbird-asone"):
        src_resolved = (repo / folder).resolve()
        if out_resolved == src_resolved or out_resolved.is_relative_to(src_resolved):
            raise ValueError(f"Katalog wyjściowy nie może leżeć wewnątrz źródeł dodatku: {out_dir}")


SHARED_FILES = (
    "bridge_client.js",
    "pairing.js",
    "options.html",
    "options.js",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "icons/icon128.png",
)


def validate_shared_files(repo: pathlib.Path) -> dict[str, bytes]:
    browser_dir = repo / "chrome-asone"
    tb_dir = repo / "thunderbird-asone"
    if not browser_dir.is_dir() or not tb_dir.is_dir():
        return {}
    if (repo / ".git").exists():
        shared_git_paths = [
            f"{folder}/{rel}" for folder in ("chrome-asone", "thunderbird-asone") for rel in SHARED_FILES
        ]
        _assert_clean_git_tree(
            repo,
            shared_git_paths,
            "Wspólne pliki dodatków zawierają niezatwierdzone zmiany względem HEAD",
        )
    _assert_no_symlinks(browser_dir, [browser_dir / rel for rel in SHARED_FILES])
    _assert_no_symlinks(tb_dir, [tb_dir / rel for rel in SHARED_FILES])

    shared_bytes: dict[str, bytes] = {}
    for rel in SHARED_FILES:
        src = browser_dir / rel
        dst = tb_dir / rel
        if not src.is_file() or not dst.is_file():
            raise ValueError(f"Brak pliku wspólnego obu dodatków: {rel}")
        src_data = src.read_bytes()
        if src_data != dst.read_bytes():
            raise ValueError(f"Różni się wspólny plik dodatków: thunderbird-asone/{rel}")
        shared_bytes[rel] = src_data
    return shared_bytes


def package_all(repo: pathlib.Path, out_dir: pathlib.Path, only_thunderbird: bool = False) -> list[pathlib.Path]:
    validate_out_dir(repo, out_dir)
    shared_bytes = validate_shared_files(repo)
    require_git = not only_thunderbird
    out_dir.mkdir(parents=True, exist_ok=True)

    staged: list[tuple[pathlib.Path, pathlib.Path]] = []
    backups: list[tuple[pathlib.Path, pathlib.Path]] = []
    placed_new: list[pathlib.Path] = []
    published = False
    try:
        if not only_thunderbird:
            browser_src = repo / "chrome-asone"
            browser_manifest = json.loads((browser_src / "manifest.json").read_text(encoding="utf-8"))
            version = browser_manifest["version"]
            for name, manifest_variant in (
                (f"asone-chromium-{version}.zip", build_chromium_manifest(browser_manifest)),
                (f"asone-firefox-{version}.xpi", build_firefox_manifest(browser_manifest)),
            ):
                fd, tmp_name = tempfile.mkstemp(prefix=".asone-pkg-", suffix=".tmp", dir=out_dir)
                os.close(fd)
                tmp_path = pathlib.Path(tmp_name)
                staged.append((tmp_path, out_dir / name))
                write_deterministic_zip(
                    repo,
                    browser_src,
                    tmp_path,
                    name,
                    manifest_variant,
                    require_git=require_git,
                    shared_bytes=shared_bytes,
                )

        tb_src = repo / "thunderbird-asone"
        tb_manifest = json.loads((tb_src / "manifest.json").read_text(encoding="utf-8"))
        tb_version = tb_manifest["version"]
        tb_name = f"asone-thunderbird-{tb_version}.xpi"
        fd, tmp_name = tempfile.mkstemp(prefix=".asone-pkg-", suffix=".tmp", dir=out_dir)
        os.close(fd)
        tmp_path = pathlib.Path(tmp_name)
        staged.append((tmp_path, out_dir / tb_name))
        write_deterministic_zip(
            repo,
            tb_src,
            tmp_path,
            tb_name,
            build_thunderbird_manifest(tb_manifest),
            require_git=require_git,
            shared_bytes=shared_bytes,
        )

        for tmp_path, final_path in staged:
            if os.path.lexists(final_path):
                if final_path.is_dir() and not final_path.is_symlink():
                    raise IsADirectoryError(f"Ścieżka docelowa jest katalogiem: {final_path}")
                fd_bak, bak_name = tempfile.mkstemp(prefix=".asone-bak-", suffix=".tmp", dir=out_dir)
                os.close(fd_bak)
                bak_path = pathlib.Path(bak_name)
                os.replace(final_path, bak_path)
                backups.append((final_path, bak_path))
                os.replace(tmp_path, final_path)
            else:
                os.replace(tmp_path, final_path)
                placed_new.append(final_path)

        published = True
        return [final_path for _, final_path in staged]
    except Exception:
        for tmp_path, _ in staged:
            tmp_path.unlink(missing_ok=True)
        for new_path in placed_new:
            new_path.unlink(missing_ok=True)
        for orig_path, bak_path in reversed(backups):
            if os.path.lexists(bak_path):
                os.replace(bak_path, orig_path)
        raise
    finally:
        # Sprzątanie kopii zapasowych po zakończeniu transakcji — błąd unlink nie cofa opublikowanego zestawu.
        if published:
            for _, bak_path in backups:
                try:
                    bak_path.unlink(missing_ok=True)
                except OSError:
                    pass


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
