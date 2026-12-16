(() => {
  const variantsHelper = globalThis.AsOneImageVariants || null;

  function normalize(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function resolveUrl(raw) {
    if (!raw) return null;
    const trimmed = String(raw).trim();
    if (!trimmed || trimmed.startsWith("javascript:") || trimmed.startsWith("data:image/svg")) {
      return null;
    }
    try {
      return new URL(trimmed, document.baseURI || location.href).href;
    } catch {
      return null;
    }
  }

  function parseSrcset(srcset) {
    const out = [];
    const text = String(srcset || "");
    const len = text.length;
    let i = 0;
    while (i < len) {
      while (i < len && /[\s,]/.test(text[i])) i += 1;
      if (i >= len) break;

      // Jak w przeglądarce: adres kończy odstęp, a nie przecinek – ten bywa w samym adresie (…/c_fill,w_690,h_690/…,
      // data:…). Przecinki na końcu adresu oddzielają następny.
      let urlEnd = i;
      while (urlEnd < len && !/\s/.test(text[urlEnd])) urlEnd += 1;

      // Cofanie od końca, nie /,+$/ – wyrażenie jest kwadratowe przy długim ciągu przecinków w środku adresu.
      let trimmedEnd = urlEnd;
      while (trimmedEnd > i && text[trimmedEnd - 1] === ",") trimmedEnd -= 1;
      const endsWithComma = trimmedEnd < urlEnd;
      const rawUrl = text.slice(i, trimmedEnd);
      i = urlEnd;

      let descriptor = "";
      if (!endsWithComma) {
        while (i < len && /\s/.test(text[i])) i += 1;
        if (i < len && text[i] !== ",") {
          const descStart = i;
          while (i < len && text[i] !== ",") i += 1;
          descriptor = text.slice(descStart, i).trim();
        }
        if (i < len && text[i] === ",") i += 1;
      }

      if (rawUrl) {
        out.push({ url: rawUrl, descriptor });
      }
    }
    return out;
  }

  function bestFromSrcset(srcset) {
    if (!srcset) return null;
    let bestUrl = null;
    let bestScore = -1;
    for (const candidate of parseSrcset(srcset)) {
      const url = resolveUrl(candidate.url);
      if (!url) continue;
      let score = 1;
      if (candidate.descriptor) {
        const match = candidate.descriptor.match(/^(\d+(?:\.\d+)?)(w|x)$/i);
        if (match) {
          const val = parseFloat(match[1]);
          score = match[2].toLowerCase() === "x" ? val * 1000 : val;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestUrl = url;
      }
    }
    return bestUrl;
  }

  const selection = normalize(window.getSelection()?.toString());
  const h1 = normalize(document.querySelector("h1")?.innerText);
  const ogTitle = normalize(
    document.querySelector('meta[property="og:title"], meta[name="twitter:title"]')?.content
  );
  const docTitle = normalize(document.title);
  const suggestedName = selection || h1 || ogTitle || docTitle;

  const byUrl = new Map();
  // Adresy z poznanymi wymiarami, osobno dla każdej grupy (klucz jak w byUrl).
  const measuredByKey = new Map();
  function addCandidate(rawUrl, width = 0, height = 0, source = "img") {
    const url = resolveUrl(rawUrl);
    if (!url) return;
    if (/\.svg(?:[?#]|$)/i.test(url)) return;
    const key = variantsHelper ? variantsHelper.canonicalImageKey(url) : url;
    const prev = byUrl.get(key);
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (w > 0 && h > 0) {
      if (!measuredByKey.has(key)) measuredByKey.set(key, new Set());
      measuredByKey.get(key).add(url);
    }
    if (!prev) {
      byUrl.set(key, { url, width: w, height: h, source, variants: [url] });
      return;
    }
    if (!prev.variants.includes(url)) {
      prev.variants.push(url);
    }
    const prevArea = prev.width * prev.height;
    const nextArea = w * h;
    const cleanerSameZero =
      nextArea === 0 &&
      prevArea === 0 &&
      variantsHelper &&
      variantsHelper.hasResizeQueryParams(prev.url) &&
      !variantsHelper.hasResizeQueryParams(url);
    if (nextArea > prevArea || cleanerSameZero) {
      prev.url = url;
      prev.width = w;
      prev.height = h;
      prev.source = source;
    }
  }

  for (const img of document.images) {
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    const fromSet =
      bestFromSrcset(img.srcset) ||
      bestFromSrcset(img.getAttribute("data-srcset"));
    if (fromSet) {
      addCandidate(fromSet, 0, 0, "srcset");
    }
    for (const attr of ["data-zoom-image", "data-large", "data-original", "data-src", "data-lazy-src"]) {
      const val = img.getAttribute(attr);
      if (val) {
        addCandidate(val, 0, 0, attr);
      }
    }
    const resolvedCurrent = resolveUrl(img.currentSrc);
    const resolvedSrc = resolveUrl(img.src);
    if (resolvedCurrent) {
      addCandidate(resolvedCurrent, w, h, "img");
    }
    if (resolvedSrc) {
      const sameAsCurrent = !resolvedCurrent || resolvedSrc === resolvedCurrent;
      addCandidate(resolvedSrc, sameAsCurrent ? w : 0, sameAsCurrent ? h : 0, "img");
    }
  }

  for (const source of document.querySelectorAll("picture source[srcset]")) {
    const best = bestFromSrcset(source.getAttribute("srcset"));
    if (best) {
      addCandidate(best, 0, 0, "picture");
    }
  }

  for (const link of document.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href");
    if (href && /\.(jpe?g|png|webp|avif)(?:[?#].*)?$/i.test(href)) {
      addCandidate(href, 0, 0, "link");
    }
  }

  for (const meta of document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]')) {
    if (meta.content) {
      addCandidate(meta.content, 0, 0, "meta");
    }
  }

  // hasUnmeasured: w grupie jest wariant o nieznanych wymiarach (np. data-zoom-image obok
  // zmierzonej miniatury). Popup nie ukrywa takiej grupy po wymiarach miniatury – pełny obraz
  // może być duży.
  for (const [key, item] of byUrl) {
    const measured = measuredByKey.get(key);
    item.hasUnmeasured = item.variants.some((u) => !measured || !measured.has(u));
  }

  const images = Array.from(byUrl.values()).sort((a, b) => {
    const areaA = a.width * a.height;
    const areaB = b.width * b.height;
    if (areaA !== areaB) return areaB - areaA;
    return Math.max(b.width, b.height) - Math.max(a.width, a.height);
  });

  // Galeria produktu (gallery.js): zdjęcia samego produktu, osobno od reszty obrazów strony.
  let gallery = [];
  let gallerySource = null;
  const galleryHelper = globalThis.AsOneGallery || null;
  if (galleryHelper) {
    try {
      const found = galleryHelper.create({ resolveUrl, bestFromSrcset, variantsHelper }).findProductGallery();
      if (found) {
        gallery = found.items;
        gallerySource = found.source;
      }
    } catch {
      // błąd wykrywania galerii nie blokuje zwykłej listy obrazów
    }
  }

  // Adres przeskanowanej strony – mógł się zmienić od otwarcia okienka (sklep, który zmienia produkt bez przeładowania).
  return { suggestedName, images, gallery, gallerySource, pageUrl: location.href };
})();
