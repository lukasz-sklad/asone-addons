// Galeria produktu na stronie sklepu: zdjęcia samego produktu, bez menu, banerów, ikon i polecanych produktów.
//
// 1. Kotwica: zdjęcie wskazane przez stronę jako zdjęcie produktu (og:image, dane strukturalne JSON-LD),
//    a gdy takiego nie ma w treści – największe zdjęcie w górnej części strony.
// 2. Kontener: od kotwicy w górę drzewa, dopóki wyższy poziom nie obejmuje nazwy produktu (h1) ani ceny /
//    przycisku zakupu – galeria to osobna kolumna albo blok obok opisu produktu.
// 3. Zdjęcia: wszystko w kontenerze – slajdy, miniatury, linki do powiększeń, atrybuty data-*. Miniaturę
//    i duże zdjęcie tego samego ujęcia łączy wspólny klucz adresu albo ta sama nazwa pliku bez znaczników
//    rozmiaru (a gdy wszystkie zdjęcia mają tę samą nazwę, każde w katalogu ze skrótem – także skrót, jeśli
//    stoją w różnych slajdach). Z par miniatura–duże zdjęcie odczytuje zamianę rozmiaru w adresie (np. _128 → _1024)
//    i proponuje ją miniaturom, których duża wersja nie jest wczytana na stronie.
//
// Uruchamiany razem z content.js (popup.js: chrome.scripting.executeScript). Widzi tylko DOM strony, nie jej
// zmienne JavaScriptu (dodatek działa w osobnym „świecie” skryptów).
(() => {
  const IMAGE_EXT = /\.(?:jpe?g|png|webp|avif|gif)(?:[?#]|$)/i;
  const IMAGE_ATTR = /zoom|large|full|big|hires|original|image|img|src|photo|href|lazy/i;
  const OUTSIDE = "header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]";
  const CLONE = ".slick-cloned, .swiper-slide-duplicate, .cloned";
  const BUY =
    'form[action*="cart" i], button[name="add"], [itemprop="price"], [itemprop="offers"], ' +
    '[class*="add-to-cart" i], [class*="addtocart" i], [id*="add-to-cart" i], [class*="add_to_cart" i]';
  const MAX_GALLERY_KEYS = 60;
  const SIZE_WORDS = "thumb|thumbs|thumbnail|small|medium|large|big|mini|zoom|full|preview|xs|sm|md|lg|xl|xxl";
  const SIZE_SUFFIX = new RegExp(`[-_.](?:${SIZE_WORDS})(?:[-_]?\\d{2,4})?(?=$|[-_.])`, "g");

  const GENERIC_NAME = /^(?:image|img|photo|picture|default|thumbnail|thumb|poster|cover|main|preview|original|full)[-_]?\d*$/;
  const SIZE_PREFIX = new RegExp(`^(?:${SIZE_WORDS})[-_]`);
  const SIZE_WORD_ONLY = new RegExp(`^(?:${SIZE_WORDS})$`);
  const SIZE_ONLY = new RegExp(`^(?:${SIZE_WORDS}|[a-z]?\\d{1,4}(?:x\\d{2,4})?)?$`);

  /**
   * Nazwa pliku i katalogu bez rozszerzenia i znaczników rozmiaru – te same dla miniatury i dużego zdjęcia
   * ujęcia. Katalog pusty, gdy to tylko rozmiar albo skrót (hash) – różny dla rozmiarów tego samego zdjęcia.
   */
  function stemParts(url) {
    const variants = globalThis.AsOneImageVariants;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    // Adres pośredniczący (np. /_next/image?url=…) – nazwa pliku jest w adresie wewnętrznym.
    parsed = variants?.unwrapProxyUrl(parsed) || parsed;
    const segments = parsed.pathname.split("/").filter(Boolean);
    let name = segments.pop() || "";
    try {
      name = decodeURIComponent(name);
    } catch {
      // zostaje nazwa w zapisie procentowym
    }
    name = name
      .toLowerCase()
      .replace(/\.(?:jpe?g|png|webp|avif|gif)$/, "")
      .replace(/@[a-z0-9.]+$/, "")
      .replace(SIZE_SUFFIX, "")
      .replace(SIZE_PREFIX, "")
      .replace(/[-_]\d{2,4}x\d{2,4}(?=$|[-_.])/g, "")
      .replace(/^[a-z]{3}_p[a-z]_/, ""); // przedrostek języka i rozmiaru (np. pol_pm_…, pol_ps_…)
    // Katalogi bez znaczników rozmiaru (np. 1234-large_default → 1234, thumbs-800x800 → thumbs).
    const cleaned = segments.map((segment) =>
      segment
        .toLowerCase()
        .replace(/[-_][a-z]+_default$/, "")
        .replace(SIZE_SUFFIX, "")
        .replace(/[-_]?\d{2,4}x\d{2,4}/g, "")
    );
    // Katalog przy nazwie: sam numer (np. /4/, /800/) to raczej rozmiar, chyba że odcięto od niego znacznik
    // rozmiaru (1234-large_default – numer zdjęcia); skrót (hash) bywa inny dla każdego rozmiaru zdjęcia.
    const rawLast = (segments[segments.length - 1] || "").toLowerCase();
    let dir = cleaned[cleaned.length - 1] || "";
    const idWithSize = dir !== rawLast && /^\d+$/.test(dir);
    // Skrót osobno: odróżnia ujęcia tylko wtedy, gdy wskaże to układ strony ([namesAcrossCells]).
    const hash = /^[0-9a-f]{16,}$/.test(dir) ? dir : "";
    if (hash || (!idWithSize && SIZE_ONLY.test(dir))) dir = "";
    // Krótka albo ogólna nazwa (1.jpg, f1.jpg, thumbnail.jpg) nie odróżnia ujęć – klucz z całej ścieżki, z numerami
    // katalogów (lepiej nie połączyć dwóch rozmiarów zdjęcia, niż skleić różne zdjęcia w jedno).
    const short = name.length < 8 || GENERIC_NAME.test(name);
    const pathDirs = cleaned.filter((d) => d && !SIZE_WORD_ONLY.test(d));
    // …i z parametrami adresu innymi niż rozmiar (np. image.php?id=17).
    const resize = variants?.RESIZE_QUERY_PARAMS;
    // forEach zamiast `[...searchParams]`: w Firefoksie iterator adresu ze strony nie jest iterowalny.
    const params = [];
    parsed.searchParams.forEach((value, key) => params.push([key, value]));
    const query = params
      .filter(([key]) => !resize?.has(key.toLowerCase()))
      .map(([key, value]) => `${key}=${value}`)
      .sort()
      .join("&");
    return { name, dir, hash, short, path: `${pathDirs.join("/")}/${name}${query ? `?${query}` : ""}` };
  }

  /** Klucz ujęcia z nazwy pliku: sama nazwa, a gdy nie wystarcza (powtarza się w kilku katalogach) – z katalogiem. */
  function looseStem(url, sharedNames = null) {
    const parts = stemParts(url);
    if (!parts) return null;
    if (parts.short) return parts.path;
    if (sharedNames?.has(parts.name)) return `${parts.dir || parts.hash}/${parts.name}`;
    return parts.name;
  }

  /** Nazwy plików, które w zbiorze adresów występują w kilku różnych katalogach (np. wszystkie zdjęcia produktu
   * nazwane jak produkt, każde w katalogu ze swoim numerem). */
  function sharedNames(urls) {
    const dirsByName = new Map();
    for (const url of urls) {
      const parts = stemParts(url);
      if (!parts || !parts.dir) continue;
      if (!dirsByName.has(parts.name)) dirsByName.set(parts.name, new Set());
      dirsByName.get(parts.name).add(parts.dir);
    }
    return new Set([...dirsByName].filter(([, dirs]) => dirs.size > 1).map(([name]) => name));
  }

  /**
   * Nazwy plików, które w jednej liście (slajdy, miniatury) stoją w różnych komórkach pod różnymi katalogami
   * ze skrótem – np. wszystkie zdjęcia produktu nazwane jak produkt, każde w katalogu ze swoim skrótem. Różne
   * komórki listy to różne ujęcia, więc tu skrót je odróżnia. Bez pary o wyraźnie różnych wymiarach – to raczej
   * dwa rozmiary jednego zdjęcia (skrót bywa inny dla każdego rozmiaru). Wymiar to wymiar obrazka całej grupy:
   * jej warianty (ten sam adres bez pomiaru, adresy z `srcset`) to to samo zdjęcie. `groups`:
   * `{ variants, found, clone }`, `found` – `{ cell, list }` z listCell albo null.
   */
  function namesAcrossCells(groups) {
    const byList = new Map();
    const names = new Set();
    for (const group of groups) {
      if (!group.found || group.clone) continue;
      const { cell, list } = group.found;
      if (!byList.has(list)) byList.set(list, new Map());
      const seen = byList.get(list);
      const real = group.variants.filter((v) => !v.placeholder);
      const side = Math.max(0, ...real.map((v) => Math.max(v.width || 0, v.height || 0)));
      for (const v of real) {
        const parts = stemParts(v.url);
        if (!parts || parts.short || !parts.hash) continue;
        const earlier = seen.get(parts.name) || [];
        for (const other of earlier) {
          if (other.cell === cell || other.hash === parts.hash) continue;
          if (side && other.side && Math.max(side, other.side) > 1.5 * Math.min(side, other.side)) continue;
          names.add(parts.name);
        }
        earlier.push({ cell, hash: parts.hash, side });
        seen.set(parts.name, earlier);
      }
    }
    return names;
  }

  /**
   * Adres podzielony na część z serwerem (protokół, login, serwer, port) i resztę: ścieżkę, parametry i kotwicę.
   * Zamiany rozmiaru dotyczą tylko reszty – nazwa serwera i port nigdy się nie zmieniają.
   */
  function splitAtPath(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    const tail = parsed.pathname + parsed.search + parsed.hash;
    if (!parsed.href.endsWith(tail)) return null;
    return { origin: parsed.origin, head: parsed.href.slice(0, parsed.href.length - tail.length), tail };
  }

  // Znacznik rozmiaru w adresie: liczba albo dwie liczby z separatorem (128, 100_100, 800x600), z separatorem
  // przed nim albo bez.
  const SIZE_TOKEN = /^([_x-]?)(\d{2,4})(?:([_x-])(\d{2,4}))?$/;

  /**
   * Czy znacznik rozmiaru `b` z dużego adresu oznacza większe zdjęcie niż `a` z miniatury: te same separatory
   * i liczby nie mniejsze, co najmniej jedna większa. Pusty `b` – adres bez znacznika (zwykle pełny rozmiar),
   * tylko gdy znacznik miniatury zaczyna się od separatora (galeria_100_100 → galeria).
   */
  function isBiggerSize(a, b) {
    const small = a.match(SIZE_TOKEN);
    if (!small) return false;
    if (b === "") return small[1] !== "";
    const big = b.match(SIZE_TOKEN);
    if (!big || small[1] !== big[1] || small[3] !== big[3]) return false;
    const [smallSides, bigSides] = [small, big].map((m) => [m[2], m[4]].filter(Boolean).map(Number));
    return smallSides.every((side, i) => bigSides[i] >= side) && bigSides.some((side, i) => side > smallSides[i]);
  }

  /**
   * Zamiana rozmiaru z pary adresów jednego ujęcia (np. …_thumbnail_128.jpg → …_thumbnail_1024.jpg,
   * …/galeria_100_100/… → …/galeria_500_500/… albo → …/galeria/…): znacznik rozmiaru w ścieżce lub parametrach,
   * większy albo usunięty w drugim adresie, z kontekstem przed i po nim. Null, gdy adresy różnią się czymś innym
   * albo są na różnych serwerach.
   */
  function sizeSwap(smallUrl, bigUrl) {
    const small = splitAtPath(smallUrl);
    const big = splitAtPath(bigUrl);
    if (!small || !big || small.head !== big.head) return null;
    const [x, y] = [small.tail, big.tail];
    let p = 0;
    while (p < x.length && x[p] === y[p]) p += 1;
    let s = 0;
    while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s += 1;
    // Zamiana liczby: cyfry tuż przed różnicą należą do liczby (128 i 1024 mają wspólne „1”), tak samo tuż po
    // niej. Usunięty znacznik (w dużym adresie nic w tym miejscu): cyfry przed nim należą do nazwy (galeria1_100_100).
    if (p + s < y.length) {
      while (p > 0 && /\d/.test(x[p - 1])) p -= 1;
      while (s > 0 && /\d/.test(x[x.length - s])) s -= 1;
    }
    const a = x.slice(p, x.length - s);
    const b = y.slice(p, y.length - s);
    if (!isBiggerSize(a, b)) return null;
    const before = x.slice(Math.max(0, p - 10), p);
    const after = x.slice(x.length - s, x.length - s + 6);
    if (before.length < 2 || !after) return null;
    return { from: before + a + after, to: before + b + after };
  }

  /** Adres po zamianie w ścieżce i parametrach; null, gdy nic się nie zmienia albo zmieniłby się serwer. */
  function applySwap(url, from, to) {
    const parts = splitAtPath(url);
    if (!parts) return null;
    const swappedTail = parts.tail.replace(from, to);
    if (swappedTail === parts.tail) return null;
    const swapped = parts.head + swappedTail;
    return splitAtPath(swapped)?.origin === parts.origin ? swapped : null;
  }

  function create(helpers) {
    const { resolveUrl, bestFromSrcset, variantsHelper } = helpers;
    const keyOf = (url) => (variantsHelper ? variantsHelper.canonicalImageKey(url) : url);

    function usableUrl(raw) {
      const url = resolveUrl(raw);
      if (!url || !/^https?:/i.test(url) || /\.svg(?:[?#]|$)/i.test(url)) return null;
      return url;
    }

    /** Adresy obrazów z atrybutów jednego elementu (bez src/srcset obrazka – te osobno, z wymiarami). */
    function attributeUrls(el) {
      const out = [];
      for (const attr of el.attributes) {
        const name = attr.name.toLowerCase();
        if (name === "src" || name === "srcset" || name === "class" || name === "style" || name === "alt") continue;
        if (name.endsWith("srcset")) {
          const best = bestFromSrcset(attr.value);
          if (best) out.push(best);
          continue;
        }
        if (!IMAGE_ATTR.test(name)) continue;
        const value = attr.value.trim();
        if (value.length < 5 || value.length > 2048 || /[\s{}<>]/.test(value) || !IMAGE_EXT.test(value)) continue;
        const url = usableUrl(value);
        if (url) out.push(url);
      }
      const bg = el.style?.backgroundImage;
      if (bg) {
        const match = bg.match(/url\(["']?([^"')]+)["']?\)/);
        const url = match && usableUrl(match[1]);
        if (url) out.push(url);
      }
      return out;
    }

    const LAZY_ATTRS = ["data-src", "data-lazy-src", "data-lazy", "data-original", "data-srcset", "data-lazy-srcset"];

    /** Adres z atrybutów leniwego wczytywania (data-src itp.), gdy inny niż wczytany obraz; inaczej null. */
    function lazyUrl(img) {
      for (const name of LAZY_ATTRS) {
        const value = img.getAttribute(name);
        const url = value && usableUrl(name.endsWith("srcset") ? bestFromSrcset(value) : value);
        if (url && url !== usableUrl(img.currentSrc)) return url;
      }
      return null;
    }

    /**
     * Obrazki „ładowania” na stronie: adres w src kilku obrazków, które czekają na różne zdjęcia (data-src itp.).
     * Taki adres nie łączy ujęć i nie jest obrazem karty. Liczone raz na wywołanie findProductGallery.
     */
    let placeholders = new Set();
    function findPlaceholders() {
      const waiting = new Map();
      for (const img of document.images) {
        const target = lazyUrl(img);
        const src = target && usableUrl(img.currentSrc || img.getAttribute("src"));
        if (!src) continue;
        if (!waiting.has(src)) waiting.set(src, new Set());
        waiting.get(src).add(target);
      }
      return new Set([...waiting].filter(([, targets]) => targets.size > 1).map(([src]) => src));
    }

    /**
     * Jedno ujęcie z obrazka: jego src/srcset, <picture>, link do powiększenia i atrybuty najbliższych rodziców.
     * Wspólny obrazek „ładowania” albo obrazek rzędu 1×1 przy leniwym wczytywaniu – oznaczony `placeholder`.
     */
    function groupFromImg(img) {
      const variants = [];
      const add = (raw, width = 0, height = 0, placeholder = false) => {
        const url = usableUrl(raw);
        if (url) variants.push({ url, width, height, placeholder });
      };
      const waiting = lazyUrl(img) !== null;
      const tiny = img.naturalWidth > 0 && img.naturalWidth * img.naturalHeight <= 16 * 16;
      const isPlaceholder = (url) => placeholders.has(url) || (waiting && tiny && url === usableUrl(img.currentSrc));
      add(img.currentSrc, img.naturalWidth, img.naturalHeight, isPlaceholder(usableUrl(img.currentSrc)));
      const src = usableUrl(img.getAttribute("src"));
      add(src, img.currentSrc ? 0 : img.naturalWidth, img.currentSrc ? 0 : img.naturalHeight, isPlaceholder(src));
      add(bestFromSrcset(img.getAttribute("srcset")));
      for (const url of attributeUrls(img)) add(url);
      const picture = img.parentElement?.tagName === "PICTURE" ? img.parentElement : null;
      if (picture) {
        for (const source of picture.querySelectorAll("source")) {
          add(bestFromSrcset(source.getAttribute("srcset") || source.getAttribute("data-srcset")));
        }
      }
      let el = (picture || img).parentElement;
      for (let depth = 0; el && depth < 3; depth += 1, el = el.parentElement) {
        if (el.querySelectorAll("img").length > 1) break; // rodzic kilku obrazków – to już nie to ujęcie
        for (const url of attributeUrls(el)) add(url);
      }
      return variants;
    }

    function distinctKeys(root) {
      const keys = new Set();
      for (const img of root.querySelectorAll("img")) {
        const url = usableUrl(img.currentSrc || img.getAttribute("src"));
        if (url) keys.add(keyOf(url));
      }
      return keys.size;
    }

    function productHints() {
      const urls = [];
      for (const meta of document.querySelectorAll(
        'meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"], ' +
          'link[rel="image_src"], [itemprop="image"]'
      )) {
        const raw = meta.getAttribute("content") || meta.getAttribute("href") || meta.getAttribute("src");
        const url = usableUrl(raw);
        if (url) urls.push(url);
      }
      const visit = (node) => {
        if (Array.isArray(node)) return node.forEach(visit);
        if (!node || typeof node !== "object") return;
        if (node["@graph"]) visit(node["@graph"]);
        const types = [].concat(node["@type"] || []);
        if (types.includes("Product") || types.includes("ProductGroup")) {
          for (const image of [].concat(node.image || [])) {
            const url = usableUrl(typeof image === "string" ? image : image?.url || image?.contentUrl);
            if (url) urls.push(url);
          }
          for (const variant of [].concat(node.hasVariant || [])) visit(variant);
        }
      };
      for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          visit(JSON.parse(script.textContent));
        } catch {
          // niepoprawny JSON-LD – pomijamy
        }
      }
      return urls;
    }

    function isShown(el) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      const style = getComputedStyle(el);
      return style.visibility !== "hidden" && Number(style.opacity) > 0.05;
    }

    /**
     * Jaka część obrazka nie jest przycięta przez przodków z `overflow` innym niż `visible` – np. slajd
     * przesunięty poza okno slidera ma 0, widoczny slajd 1.
     */
    function visibleFraction(el) {
      const rect = el.getBoundingClientRect();
      let [left, right, top, bottom] = [rect.left, rect.right, rect.top, rect.bottom];
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        const clipX = style.overflowX !== "visible";
        const clipY = style.overflowY !== "visible";
        if (!clipX && !clipY) continue;
        const box = node.getBoundingClientRect();
        if (clipX) [left, right] = [Math.max(left, box.left), Math.min(right, box.right)];
        if (clipY) [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
        if (right <= left || bottom <= top) return 0;
      }
      const area = rect.width * rect.height;
      return area > 0 ? ((right - left) * (bottom - top)) / area : 0;
    }

    function productTitle() {
      for (const h1 of document.querySelectorAll("h1")) {
        if (!h1.closest(OUTSIDE) && h1.textContent.trim() && isShown(h1)) return h1;
      }
      return null;
    }

    /**
     * Zdjęcie produktu w treści strony: pasujące do og:image / JSON-LD, inaczej największe przy nazwie produktu
     * (albo w górnej części strony). Bez pasków (banery) i bez obrazów z nagłówka, menu i stopki strony.
     * W obu przypadkach widoczne mają pierwszeństwo przed całkowicie przyciętymi – slajd poza oknem slidera wygrywa
     * tylko wtedy, gdy nie ma widocznego kandydata tego samego rodzaju.
     */
    function findAnchor(hints, title) {
      const hintKeys = new Set(hints.map(keyOf));
      const hintStems = new Set(hints.map((u) => looseStem(u)).filter(Boolean));
      const titleRect = title?.getBoundingClientRect();
      // Zgodne z og:image / JSON-LD mają pierwszeństwo przed samym rozmiarem (strona wskazuje główne zdjęcie, także
      // gdy slider przewinięto dalej); bez nich – największe przy nazwie. W obu przypadkach najpierw widoczne
      // (wynik z widocznej części), a całkowicie przycięte dopiero wtedy, gdy widocznych brak.
      const best = new Map();
      for (const img of document.images) {
        if (img.closest(OUTSIDE) || img.closest(CLONE) || !isShown(img)) continue;
        const rect = img.getBoundingClientRect();
        const area = rect.width * rect.height;
        if (area < 100 * 100 || rect.width > rect.height * 2.5 || rect.height > rect.width * 2.5) continue;
        const urls = groupFromImg(img).map((v) => v.url);
        const matches = urls.some((u) => hintKeys.has(keyOf(u)) || hintStems.has(looseStem(u)));
        // Odległość w pionie od nazwy produktu (0, gdy na tej samej wysokości), bez nazwy – od góry strony.
        const distance = titleRect
          ? Math.max(0, rect.top - titleRect.bottom, titleRect.top - rect.bottom)
          : Math.max(0, rect.top + window.scrollY);
        const near = distance < window.innerHeight;
        if (!matches && !near) continue;
        const source = matches ? "hint" : "largest";
        const fraction = visibleFraction(img);
        const tier = fraction > 0 ? source : `${source}-przyciete`;
        const score = area * (near ? 2 : 1) * (fraction || 1);
        if (score > (best.get(tier)?.score || 0)) best.set(tier, { img, source, score });
      }
      const tiers = ["hint", "hint-przyciete", "largest", "largest-przyciete"];
      const pick = tiers.map((tier) => best.get(tier)).find(Boolean);
      return pick ? { img: pick.img, source: pick.source } : null;
    }

    function galleryContainer(anchor, title) {
      let node = anchor;
      const anchorRect = anchor.getBoundingClientRect();
      for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (parent.matches("main, [role=main], body, html") || parent.matches(OUTSIDE)) break;
        if (title && parent.contains(title)) break;
        const buy = parent.querySelector(BUY);
        if (buy && !node.contains(buy)) break;
        if (distinctKeys(parent) > MAX_GALLERY_KEYS) break;
        if (!title && !hasSimilarSibling(node)) {
          // Bez nazwy produktu: granica po wysokości (miniatury pod zdjęciem tak, polecane produkty niżej nie);
          // nie dla listy, w której stoi zdjęcie (np. zdjęcia jedno pod drugim).
          const rect = parent.getBoundingClientRect();
          if (rect.height > Math.max(anchorRect.height * 2.2, anchorRect.height + 450)) break;
        }
        node = parent;
      }
      return node;
    }

    /** Link do innej strony (promocja, inny produkt) – obraz w nim nie jest zdjęciem z galerii. */
    function linksElsewhere(img, container) {
      const link = img.closest("a[href]");
      if (!link || !container.contains(link)) return false;
      const href = link.getAttribute("href").trim();
      if (!href || href.startsWith("#") || /^javascript:/i.test(href) || IMAGE_EXT.test(href)) return false;
      let target;
      try {
        target = new URL(href, document.baseURI);
      } catch {
        return false;
      }
      return /^https?:$/.test(target.protocol) && (target.origin + target.pathname) !== (location.origin + location.pathname);
    }

    function hasImage(el) {
      return el.tagName === "IMG" || !!el.querySelector("img") || attributeUrls(el).length > 0;
    }

    /** Czy element ma rodzeństwo tego samego rodzaju także z obrazem (slajd wśród slajdów, miniatura wśród miniatur). */
    function hasSimilarSibling(node) {
      const parent = node.parentElement;
      if (!parent) return false;
      for (const sibling of parent.children) {
        if (sibling !== node && sibling.tagName === node.tagName && !sibling.matches(CLONE) && hasImage(sibling)) return true;
      }
      return false;
    }

    /**
     * Element listy (slajd, miniatura): najbliższy przodek z podobnym rodzeństwem ([hasSimilarSibling]).
     * Zwraca { cell, list } albo null, gdy obraz stoi sam (np. ikona cechy produktu, baner).
     */
    function listCell(el, container) {
      let node = el;
      for (let depth = 0; node && node !== container && depth < 6; depth += 1, node = node.parentElement) {
        if (hasSimilarSibling(node)) return { cell: node, list: node.parentElement };
      }
      return null;
    }

    /** Ujęcia w kontenerze: grupy adresów (miniatura, slajd, powiększenie) połączone po kluczu i nazwie pliku. */
    function collectGroups(container) {
      const groups = [];
      const consumed = new Set();
      for (const img of container.querySelectorAll("img")) {
        let el = img;
        for (let depth = 0; el && depth < 4; depth += 1, el = el.parentElement) consumed.add(el);
        if (linksElsewhere(img, container)) continue;
        const variants = groupFromImg(img);
        if (variants.length) groups.push({ variants, clone: !!img.closest(CLONE), el: img });
      }
      for (const el of [container, ...container.querySelectorAll("*")]) {
        if (consumed.has(el) || el.tagName === "IMG" || el.tagName === "SOURCE") continue;
        const urls = attributeUrls(el);
        if (urls.length) {
          groups.push({ variants: urls.map((url) => ({ url, width: 0, height: 0 })), clone: !!el.closest(CLONE), el });
        }
      }
      // Łączenie grup (union-find) po kluczu adresu i po nazwie pliku.
      for (const group of groups) group.found = listCell(group.el, container);
      const shared = sharedNames(groups.flatMap((g) => g.variants.map((v) => v.url)));
      for (const name of namesAcrossCells(groups)) shared.add(name);
      const parent = groups.map((_, i) => i);
      const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      const union = (i, j) => {
        parent[find(i)] = find(j);
      };
      const owner = new Map();
      groups.forEach((group, i) => {
        for (const v of group.variants) {
          if (v.placeholder) continue;
          for (const token of [`k:${keyOf(v.url)}`, `s:${looseStem(v.url, shared)}`]) {
            if (token === "s:null") continue;
            if (owner.has(token)) union(i, owner.get(token));
            else owner.set(token, i);
          }
        }
      });
      pairParallelLists(groups, find, union);
      const orders = slideOrder(groups);
      const merged = new Map();
      groups.forEach((group, i) => {
        const root = find(i);
        if (!merged.has(root)) merged.set(root, { variants: [], order: Infinity, els: [], lists: new Set() });
        const item = merged.get(root);
        item.variants.push(...group.variants);
        item.els.push(group.el);
        if (group.list) item.lists.add(group.list);
        if (!group.clone) item.order = Math.min(item.order, orders[i]);
      });
      return Array.from(merged.values());
    }

    const SLIDE_INDEX = ["data-swiper-slide-index", "data-slick-index"];

    /**
     * Kolejność grup: miejsce na stronie, a w liście, której każda komórka ma numer slajdu (slider w pętli
     * przenosi ostatni slajd przed pierwszy) – według numerów, na miejscach zajmowanych przez tę listę.
     */
    function slideOrder(groups) {
      const orders = groups.map((_, i) => i);
      const byList = new Map();
      groups.forEach((group, i) => {
        if (!group.found || group.clone) return;
        if (!byList.has(group.found.list)) byList.set(group.found.list, []);
        byList.get(group.found.list).push(i);
      });
      for (const indexes of byList.values()) {
        inSlideOrder(groups, indexes).forEach((i, position) => {
          orders[i] = indexes[position];
        });
      }
      return orders;
    }

    /**
     * Grupy jednej listy (`indexes`, w kolejności na stronie) według numerów slajdów, gdy każda komórka listy ma
     * poprawny numer; inaczej bez zmian.
     */
    function inSlideOrder(groups, indexes) {
      const numbers = indexes.map((i) => {
        const cell = groups[i].found.cell;
        const attr = SLIDE_INDEX.find((name) => cell.hasAttribute(name));
        const value = attr ? Number(cell.getAttribute(attr)) : NaN;
        return Number.isInteger(value) && value >= 0 ? value : null;
      });
      if (numbers.includes(null)) return indexes;
      return indexes
        .map((i, k) => [numbers[k], k, i])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1])
        .map(([, , i]) => i);
    }

    /**
     * Slajdy i miniatury o różnych adresach (np. …/f1.jpg i …/f4.jpg): dwie listy po tyle samo ujęć (co najmniej
     * trzy), bez wspólnych ujęć, jedna z dużymi, druga z małymi obrazami – łączone parami według kolejności: numerów
     * slajdów, jeśli każda komórka listy go ma (slider w pętli przestawia slajdy w kodzie strony), inaczej na stronie.
     */
    function pairParallelLists(groups, find, union) {
      const byList = new Map();
      groups.forEach((group, i) => {
        const found = group.found;
        group.list = found?.list || null;
        if (!found || group.clone) return;
        if (!byList.has(found.list)) byList.set(found.list, []);
        byList.get(found.list).push(i);
      });
      const side = (i) => Math.max(0, ...groups[i].variants.map((v) => Math.max(v.width, v.height)));
      // Ujęcia listy: po jednym na korzeń (kilka obrazów jednego slajdu to jedno ujęcie), w kolejności slajdów.
      const rootsOf = (indexes) => [...new Set(inSlideOrder(groups, indexes).map(find))];
      const lists = [...byList.values()].map(rootsOf).filter((roots) => roots.length >= 3);
      for (let a = 0; a < lists.length; a += 1) {
        for (let b = a + 1; b < lists.length; b += 1) {
          const [first, second] = [lists[a].map(find), lists[b].map(find)];
          if (first.length !== second.length || first.some((r) => second.includes(r))) continue;
          const sideOf = (roots) =>
            roots.map((root) => Math.max(0, ...groups.map((_, i) => (find(i) === root ? side(i) : 0))));
          const [sidesA, sidesB] = [sideOf(first), sideOf(second)];
          // Miniatura to to samo zdjęcie w mniejszym rozmiarze: te same proporcje w każdej parze o znanych wymiarach
          // (lista ikon cech czy innych produktów ma inne). Bez żadnej takiej pary – bez łączenia.
          const [ratiosA, ratiosB] = [ratioOf(first, groups, find), ratioOf(second, groups, find)];
          const pairs = ratiosA.map((r, k) => [r, ratiosB[k]]).filter(([x, y]) => x && y);
          if (!pairs.length || pairs.some(([x, y]) => Math.abs(x / y - 1) > 0.15)) continue;
          // Leniwie wczytane slajdy nie mają jeszcze wymiarów – porównanie po medianie znanych, bez par sprzecznych.
          const median = (sides) => {
            const known = sides.filter((v) => v > 0).sort((x, y) => x - y);
            return known.length ? known[Math.floor(known.length / 2)] : 0;
          };
          const bigger = (big, small) =>
            median(small) > 0 && median(big) >= median(small) * 1.5 && big.every((v, k) => !v || !small[k] || v >= small[k]);
          if (!bigger(sidesA, sidesB) && !bigger(sidesB, sidesA)) continue;
          first.forEach((root, k) => union(root, second[k]));
        }
      }
    }

    /** Proporcje (szerokość / wysokość) największego zmierzonego obrazu każdego ujęcia listy; 0 – nieznane. */
    function ratioOf(roots, groups, find) {
      return roots.map((root) => {
        let best = null;
        groups.forEach((group, i) => {
          if (find(i) !== root) return;
          for (const v of group.variants) {
            if (v.width > 0 && v.height > 0 && (!best || v.width * v.height > best.width * best.height)) best = v;
          }
        });
        return best ? best.width / best.height : 0;
      });
    }

    /** Wynik jak w content.js: url (największy znany), wymiary, wszystkie warianty. */
    function toItem(group) {
      // Obrazek „ładowania” tylko wtedy, gdy ujęcie nie ma innych adresów.
      const real = group.variants.filter((v) => !v.placeholder);
      group = { ...group, variants: real.length ? real : group.variants };
      // Miejsce na stronie: slajd jeszcze bez pełnego zdjęcia jest duży, ikona – mała.
      let boxMax = 0;
      let boxMin = 0;
      for (const el of group.els) {
        const rect = el.getBoundingClientRect();
        if (Math.max(rect.width, rect.height) > boxMax) {
          boxMax = Math.max(rect.width, rect.height);
          boxMin = Math.min(rect.width, rect.height);
        }
      }
      const byUrl = new Map();
      for (const v of group.variants) {
        const prev = byUrl.get(v.url);
        if (!prev || v.width * v.height > prev.width * prev.height) byUrl.set(v.url, v);
      }
      const variants = Array.from(byUrl.values());
      const measured = variants.filter((v) => v.width > 0 && v.height > 0);
      const best = measured.sort((a, b) => b.width * b.height - a.width * a.height)[0] || variants[0];
      return {
        url: best.url,
        width: best.width,
        height: best.height,
        source: "gallery",
        variants: variants.map((v) => v.url),
        hasUnmeasured: variants.length > measured.length,
        maxSide: Math.max(0, ...measured.map((v) => Math.max(v.width, v.height))),
        minSide: Math.max(0, ...measured.map((v) => Math.min(v.width, v.height))),
        boxMax,
        boxMin,
        lists: group.lists,
      };
    }

    /**
     * Zamiana rozmiaru w adresie odczytana z ujęcia, które ma miniaturę i duże zdjęcie różniące się tylko
     * liczbą (np. …_thumbnail_128.jpg i …_thumbnail_1024.jpg), gdy wspólny klucz adresu ich nie łączy.
     * Proponowana miniaturom bez dużej wersji jako dodatkowy wariant – mostek i tak sprawdza, czy taki adres
     * istnieje i jest większy.
     */
    function learnSizeSwaps(items) {
      const swaps = new Map();
      for (const item of items) {
        for (const small of item.variants) {
          for (const big of item.variants) {
            if (small === big || keyOf(small) === keyOf(big)) continue;
            const swap = sizeSwap(small, big);
            if (swap) swaps.set(swap.from, swap.to);
          }
        }
      }
      if (!swaps.size || swaps.size > 4) return;
      for (const item of items) {
        if (item.maxSide >= 300) continue;
        for (const url of [...item.variants]) {
          for (const [from, to] of swaps) {
            const swapped = applySwap(url, from, to);
            if (swapped && !item.variants.includes(swapped)) {
              item.variants.push(swapped);
              item.hasUnmeasured = true;
            }
          }
        }
      }
    }

    function findProductGallery() {
      placeholders = findPlaceholders();
      const hints = productHints();
      const title = productTitle();
      const anchor = findAnchor(hints, title);
      if (!anchor) return null;
      const container = galleryContainer(anchor.img, title);
      const groups = collectGroups(container);
      groups.sort((a, b) => a.order - b.order);
      // Najpierw ujęcie z kotwicy (główne zdjęcie produktu).
      const anchorIndex = groups.findIndex((g) => g.els.includes(anchor.img));
      if (anchorIndex > 0) groups.unshift(groups.splice(anchorIndex, 1)[0]);
      const all = groups.map(toItem);
      // Listy galerii: lista kotwicy i każda, która ma z nią (pośrednio) wspólne ujęcie – np. miniatury slajdów.
      // Inne listy w kontenerze (ikony cech produktu, wersje kolorystyczne) – tylko duże zdjęcia.
      const galleryLists = new Set(all[0].lists);
      for (let changed = true; changed; ) {
        changed = false;
        for (const item of all) {
          if (![...item.lists].some((list) => galleryLists.has(list))) continue;
          for (const list of item.lists) {
            if (!galleryLists.has(list)) {
              galleryLists.add(list);
              changed = true;
            }
          }
        }
      }
      const items = all.filter((item, index) => {
        // Bez ikon i etykiet (małe albo paski – w pliku i na stronie).
        const side = Math.max(item.maxSide, item.boxMax);
        if (!item.hasUnmeasured && (side < 100 || (item.minSide && item.minSide < 40 && item.boxMin < 40))) return false;
        // Duże na stronie (ukryte – po pliku): zdjęcie produktu także poza listami galerii.
        const big = item.boxMax ? item.boxMax >= 300 : item.maxSide >= 300;
        if (index === 0 || big) return true;
        // Kotwica poza listami: każda lista w kontenerze.
        return galleryLists.size ? [...item.lists].some((list) => galleryLists.has(list)) : item.lists.size > 0;
      });
      learnSizeSwaps(items);
      for (const item of items) {
        delete item.maxSide;
        delete item.minSide;
        delete item.boxMax;
        delete item.boxMin;
        delete item.lists;
      }
      if (items.length === 0) return null;
      return { items, source: anchor.source, container, anchor: anchor.img };
    }

    return { findProductGallery };
  }

  globalThis.AsOneGallery = { create, looseStem, namesAcrossCells, sizeSwap, applySwap };
})();
