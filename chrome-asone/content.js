(() => {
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
      return new URL(trimmed, location.href).href;
    } catch {
      return null;
    }
  }

  function bestFromSrcset(srcset) {
    if (!srcset) return null;
    let bestUrl = null;
    let bestScore = -1;
    for (const part of String(srcset).split(",")) {
      const pieces = part.trim().split(/\s+/);
      const url = resolveUrl(pieces[0]);
      if (!url) continue;
      let score = 1;
      if (pieces[1]) {
        const match = pieces[1].match(/^(\d+(?:\.\d+)?)(w|x)$/i);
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
  function addCandidate(rawUrl, width = 0, height = 0, source = "img") {
    const url = resolveUrl(rawUrl);
    if (!url) return;
    if (/\.svg(?:[?#]|$)/i.test(url)) return;
    const prev = byUrl.get(url);
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (!prev || w * h > prev.width * prev.height) {
      byUrl.set(url, { url, width: w, height: h, source });
    }
  }

  for (const img of document.images) {
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    const fromSet =
      bestFromSrcset(img.srcset) ||
      bestFromSrcset(img.getAttribute("data-srcset"));
    if (fromSet) {
      addCandidate(fromSet, w, h, "srcset");
    }
    for (const attr of ["data-zoom-image", "data-large", "data-original", "data-src", "data-lazy-src"]) {
      const val = img.getAttribute(attr);
      if (val) {
        addCandidate(val, w, h, attr);
      }
    }
    if (img.currentSrc) {
      addCandidate(img.currentSrc, w, h, "img");
    }
    if (img.src) {
      addCandidate(img.src, w, h, "img");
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
      const innerImg = link.querySelector("img");
      addCandidate(
        href,
        innerImg?.naturalWidth || 0,
        innerImg?.naturalHeight || 0,
        "link"
      );
    }
  }

  for (const meta of document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]')) {
    if (meta.content) {
      addCandidate(meta.content, 0, 0, "meta");
    }
  }

  const images = Array.from(byUrl.values()).sort((a, b) => {
    const areaA = a.width * a.height;
    const areaB = b.width * b.height;
    if (areaA !== areaB) return areaB - areaA;
    return Math.max(b.width, b.height) - Math.max(a.width, a.height);
  });

  return { suggestedName, images };
})();
