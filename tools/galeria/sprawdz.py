"""Sprawdza wykrywanie galerii produktu przez dodatek na zapisanych stronach produktów.

Lista stron: `.cache/galeria/strony.txt` (w linii: nazwa, adres i opcjonalnie liczba zdjęć produktu sprawdzona
ręcznie na stronie; plik lokalny, poza gitem). Dla każdej strony
w `.cache/galeria/<nazwa>/`:

- `strona.mhtml` – zrzut gotowej strony (DOM po wykonaniu skryptów i obrazy w jednym pliku). Robiony raz, przy
  pierwszym uruchomieniu, z `--na-zywo` albo po zmianie adresu strony w liście (adres zrzutu: `adres.txt`). Może
  to też być plik z „Zapisz stronę jako → jeden plik” w przeglądarce (np. dla stron, które nie wpuszczają
  przeglądarki bez okna): zrzut nowszy niż `adres.txt` albo bez niego jest używany taki, jaki jest, i nie jest
  zastępowany bez `--na-zywo`;
- `wynik.json` – to, co zwrócił `content.js` uruchomiony na zrzucie, tak jak robi to okienko dodatku;
- `strona.png` – zrzut ekranu; zdjęcia uznane za galerię są w czerwonej ramce.

Zrzut otwiera się bez sieci, więc wynik jest powtarzalny. Skrypty strony się nie wykonują – jak w dodatku, który
nie widzi zmiennych strony, tylko DOM. Uruchamiać przez `uruchom.sh` (kontener Podman).
"""

from __future__ import annotations

import argparse
import fcntl
import json
import sys
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[2]
ADDON = REPO / "chrome-asone"
CACHE = REPO / ".cache" / "galeria"
VIEWPORT = {"width": 1366, "height": 900}
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
)

# Zapis MHTML pomija znaczniki <script>, także te z danymi (JSON-LD, JSON galerii), oraz elementy z atrybutem
# `hidden`. Przed zapisem treść skryptów z danymi trafia do <textarea> ukrytych przez CSS (w <body> – w <head>
# też by zniknęły), a po otwarciu zrzutu wraca jako <script> tego samego typu (nie wykonuje się).
KEEP_DATA_SCRIPTS = """() => {
  const code = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript"]);
  let kept = 0;
  for (const s of document.querySelectorAll("script[type]")) {
    const type = s.type.trim().toLowerCase();
    if (code.has(type)) continue;
    const box = document.createElement("textarea");
    box.style.display = "none";
    box.dataset.zrzutSkrypt = s.type;
    for (const a of s.attributes) if (a.name !== "type") box.setAttribute("data-zrzut-attr-" + a.name, a.value);
    box.textContent = s.textContent;
    if (document.body.contains(s)) s.after(box);
    else document.body.append(box);
    kept++;
  }
  return kept;
}"""
RESTORE_DATA_SCRIPTS = """() => {
  for (const box of document.querySelectorAll("textarea[data-zrzut-skrypt]")) {
    const s = document.createElement("script");
    s.type = box.dataset.zrzutSkrypt;
    for (const a of box.attributes) {
      if (a.name.startsWith("data-zrzut-attr-")) s.setAttribute(a.name.slice(16), a.value);
    }
    s.textContent = box.value;
    box.replaceWith(s);
  }
}"""
# W zrzucie MHTML przeglądarka blokuje skrypty strony, a z nimi funkcje przekazane do `forEach` adresu („callback is no
# longer runnable”). Iteratory działają, więc tylko w zrzucie `forEach` idzie przez nie. Dodatek używa `forEach`, bo
# w Firefoksie jest odwrotnie.
FOREACH_IN_SNAPSHOT = """() => {
  URLSearchParams.prototype.forEach = function (callback, self) {
    for (const [key, value] of [...this]) callback.call(self, value, key, this);
  };
}"""
# Bez nakładek przykrywających stronę: zgód na pliki cookie (też w shadow DOM – w zrzucie tracą style i rozpychają
# stronę) i widocznych okienek `fixed` na ćwierć ekranu. Ukryte (np. powiększenie galerii) i `sticky` (przyklejona
# kolumna galerii) zostają. W prawdziwej przeglądarce zgoda jest zwykle już kliknięta.
# Nigdy element z nagłówkiem produktu (h1) – to by była cała strona.
DROP_OVERLAYS = """() => {
  const area = innerWidth * innerHeight;
  const consent = /cookie|consent|gdpr/i;
  let removed = 0;
  for (const el of [...document.querySelectorAll("body *")]) {
    if (!el.isConnected || el.querySelector("h1")) continue;
    const named = consent.test(el.id + " " + (typeof el.className === "string" ? el.className : ""));
    const shadowConsent = !!el.shadowRoot && consent.test(el.shadowRoot.textContent || "");
    const st = getComputedStyle(el);
    const b = el.getBoundingClientRect();
    const shown = st.visibility !== "hidden" && Number(st.opacity) > 0.05;
    const overlay = shown && st.position === "fixed" && b.width * b.height > area * 0.25;
    if (named || shadowConsent || overlay) {
      el.remove();
      removed++;
    }
  }
  document.documentElement.style.overflow = "auto";
  document.body.style.overflow = "auto";
  return removed;
}"""
# Do opisu wyniku: kotwica i kontener galerii (gallery.js zwraca je obok listy zdjęć; content.js ich nie przekazuje).
CATCH_GALLERY = """() => {
  const original = globalThis.AsOneGallery.create;
  globalThis.AsOneGallery.create = (helpers) => {
    const gallery = original(helpers);
    return { findProductGallery: () => (globalThis.__galeria = gallery.findProductGallery()) };
  };
}"""
DESCRIBE_GALLERY = """() => {
  const found = globalThis.__galeria;
  if (!found) return null;
  const describe = (el) => {
    const parts = [];
    for (let e = el, i = 0; e && i < 3; e = e.parentElement, i++) {
      const cls = typeof e.className === "string" ? e.className.trim().split(/\\s+/).slice(0, 2).join(".") : "";
      parts.push(e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (cls ? "." + cls : ""));
    }
    return parts.join(" < ").slice(0, 160);
  };
  const a = found.anchor;
  return { kotwica: (a.currentSrc || a.src).replace(/^https?:\\/\\/[^/]+/, "").slice(-70), kontener: describe(found.container) };
}"""
# Ramki wokół zdjęć z galerii (adresy wszystkich wariantów) – do zrzutu ekranu.
MARK_GALLERY = """(urls) => {
  const wanted = new Set(urls);
  let marked = 0;
  for (const img of document.images) {
    if (wanted.has(img.currentSrc) || wanted.has(img.src)) {
      img.style.outline = "4px solid red";
      img.style.outlineOffset = "-4px";
      marked++;
    }
  }
  return marked;
}"""


def read_pages(path: Path) -> list[tuple[str, str, int | None]]:
    pages = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            name, url, *rest = line.split()
            pages.append((name, url, int(rest[0]) if rest else None))
    return pages


def new_context(browser, **extra):
    return browser.new_context(locale="pl-PL", viewport=VIEWPORT, user_agent=USER_AGENT, **extra)


def capture(browser, url: str, target: Path) -> int | None:
    """Otwiera stronę na żywo, przewija ją (leniwe obrazy) i zapisuje zrzut MHTML. Zwraca kod HTTP."""
    context = new_context(browser)
    try:
        page = context.new_page()
        response = page.goto(url, wait_until="domcontentloaded", timeout=45_000)
        for state, timeout in (("load", 20_000), ("networkidle", 8_000)):
            try:
                page.wait_for_load_state(state, timeout=timeout)
            except PlaywrightTimeout:
                pass
        for y in (600, 1200, 1800, 0):
            page.evaluate(f"window.scrollTo(0, {y})")
            page.wait_for_timeout(700)
        page.evaluate(DROP_OVERLAYS)
        page.evaluate(KEEP_DATA_SCRIPTS)
        status = response.status if response else None
        if status is None or status >= 400:
            raise CaptureError(f"HTTP {status}: zrzut nie zapisany")
        snapshot = context.new_cdp_session(page).send("Page.captureSnapshot", {"format": "mhtml"})["data"]
        # Najpierw do pliku tymczasowego: przerwany zapis nie zostawi niepełnego zrzutu pod właściwą nazwą.
        partial = target.with_name(target.name + ".czesc")
        partial.write_text(snapshot, encoding="utf-8")
        # Znacznik na czas podmiany zrzutu i adresu: przerwanie między nimi wymusza nowy zrzut.
        pending = target.parent / ".zapis-w-toku"
        pending.touch()
        partial.replace(target)
        (target.parent / "adres.txt").write_text(url + "\n", encoding="utf-8")
        pending.unlink()
        return status
    finally:
        context.close()


class CaptureError(Exception):
    """Strona nie dała się zapisać (np. odpowiedź z błędem HTTP) – poprzedni zrzut zostaje."""


def check(browser, name: str, url: str, live: bool) -> dict:
    out = CACHE / name
    out.mkdir(parents=True, exist_ok=True)
    snapshot = out / "strona.mhtml"
    address = out / "adres.txt"
    summary: dict = {"strona": name}
    # Wyniki poprzedniego sprawdzenia nie mogą zostać, gdy to się nie uda.
    for old in ("wynik.json", "strona.png"):
        (out / old).unlink(missing_ok=True)
    try:
        # Przerwany zapis automatyczny: znacznik został. Zrzut nowszy niż znacznik zapisano potem ręcznie.
        marker = out / ".zapis-w-toku"
        interrupted = marker.exists()
        if interrupted and snapshot.exists() and snapshot.stat().st_mtime_ns > marker.stat().st_mtime_ns:
            marker.unlink()
            interrupted = False
        # Zrzut zapisany ręcznie w przeglądarce: bez adres.txt albo nowszy od niego.
        manual = snapshot.exists() and not interrupted and (
            not address.exists() or snapshot.stat().st_mtime_ns > address.stat().st_mtime_ns
        )
        if manual:
            address.unlink(missing_ok=True)
            summary["zrzut"] = "ręczny"
        other_url = not manual and address.exists() and address.read_text(encoding="utf-8").strip() != url
        if live or not snapshot.exists() or interrupted or other_url:
            summary["http"] = capture(browser, url, snapshot)
        context = new_context(browser, offline=True)
        try:
            page = context.new_page()
            page.goto(snapshot.as_uri(), wait_until="load", timeout=30_000)
            page.evaluate(RESTORE_DATA_SCRIPTS)
            page.wait_for_timeout(1000)  # animacje wejścia (np. zdjęcia z przezroczystości)
            page.evaluate(FOREACH_IN_SNAPSHOT)
            # Te same pliki i w tej samej kolejności co popup.js (chrome.scripting.executeScript).
            for script in ("image_variants.js", "gallery.js"):
                page.evaluate((ADDON / script).read_text(encoding="utf-8"))
            page.evaluate(CATCH_GALLERY)
            result = page.evaluate((ADDON / "content.js").read_text(encoding="utf-8"))
            result["opis_galerii"] = page.evaluate(DESCRIBE_GALLERY)
            (out / "wynik.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
            gallery = result.get("gallery") or []
            summary.update(
                nazwa=result.get("suggestedName", "")[:50],
                obrazy=len(result.get("images", [])),
                galeria=len(gallery),
                zrodlo=result.get("gallerySource"),
            )
            page.evaluate(DROP_OVERLAYS)
            if gallery:
                summary["w_ramce"] = page.evaluate(MARK_GALLERY, [u for item in gallery for u in item.get("variants", [])])
            page.evaluate("window.scrollTo(0, 0)")
            page.screenshot(path=str(out / "strona.png"), full_page=True, clip={"x": 0, "y": 0, **VIEWPORT, "height": 1600})
        finally:
            context.close()
    except (PlaywrightError, CaptureError) as exc:
        summary["blad"] = str(exc).splitlines()[0][:120]
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("strony", nargs="*", help="nazwy stron z listy (domyślnie wszystkie)")
    # Kod wyjścia 1, gdy liczba zdjęć w galerii różni się od podanej w liście.
    parser.add_argument("--na-zywo", action="store_true", help="otwórz strony na żywo i zapisz zrzuty od nowa")
    args = parser.parse_args()
    # Jedno sprawdzanie naraz – wyniki stron leżą we wspólnym katalogu.
    CACHE.mkdir(parents=True, exist_ok=True)
    lock = open(CACHE / ".blokada", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("Sprawdzanie już trwa (inne uruchomienie).", file=sys.stderr)
        return 2
    pages = read_pages(CACHE / "strony.txt")
    if args.strony:
        pages = [p for p in pages if p[0] in args.strony]
    summaries = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for name, url, expected in pages:
            summary = check(browser, name, url, args.na_zywo)
            if expected is not None and "galeria" in summary:
                summary["oczekiwane"] = expected
                summary["zgodne"] = summary["galeria"] == expected
            summaries.append(summary)
            print(json.dumps(summary, ensure_ascii=False), flush=True)
        browser.close()
    if not args.strony:
        (CACHE / "podsumowanie.json").write_text(json.dumps(summaries, ensure_ascii=False, indent=2), encoding="utf-8")
    checked = [s for s in summaries if "zgodne" in s]
    wrong = [s["strona"] for s in checked if not s["zgodne"]]
    failed = [s["strona"] for s in summaries if "blad" in s]
    print(f"Zgodne z oczekiwaną liczbą zdjęć: {len(checked) - len(wrong)} z {len(checked)}" + (f"; różne: {', '.join(wrong)}" if wrong else ""))
    if failed:
        print(f"Nie sprawdzono (błąd): {', '.join(failed)}")
    return 1 if wrong or failed else 0


if __name__ == "__main__":
    sys.exit(main())
