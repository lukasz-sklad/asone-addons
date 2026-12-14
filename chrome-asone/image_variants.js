((root) => {
  "use strict";

  const MAX_CANDIDATES_PER_IMAGE = 6;
  // Ile miejsc na liście kandydatów należy się wariantom znalezionym na stronie (srcset,
  // data-zoom-image…): to prawdziwe adresy, więc zgadywane adresy nie mogą ich wypchnąć.
  const RESERVED_EXTRA_SLOTS = 2;

  // Segment transformacji Cloudinary, np. „w_800,c_fill,q_auto”.
  const CLOUDINARY_TRANSFORM_SEGMENT = /\b(?:w_|h_|c_|q_|f_|dpr_|ar_|g_)/i;

  const RESIZE_QUERY_PARAMS = new Set([
    "w",
    "h",
    "width",
    "height",
    "size",
    "resize",
    "fit",
    "crop",
    "quality",
    "q",
    "dpr",
    "scale",
    "imwidth",
    "imheight",
    "sw",
    "sh",
    "sm",
    "auto",
    "fm",
    "format",
    "bg",
    "pad",
    "trim",
    "maxwidth",
    "maxheight",
    "max_w",
    "max_h",
    "s",
    "tw",
    "th",
    "mw",
    "mh",
    "downsize",
    "output-quality",
    "output-format",
  ]);

  const PROTECTED_QUERY_PARAMS = new Set([
    "id",
    "file",
    "img",
    "image",
    "photo",
    "src",
    "url",
    "sku",
    "pid",
    "sig",
    "signature",
    "token",
    "auth",
    "key",
    "hmac",
    "expires",
    "policy",
    "x-amz-signature",
    "x-amz-credential",
    "x-amz-security-token",
    "se",
    "sp",
    "sr",
  ]);

  function safeParseHttpUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") {
      return null;
    }
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith("data:")) {
      return null;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      parsed.hash = "";
      return parsed;
    } catch {
      return null;
    }
  }

  function unwrapProxyUrl(urlObj) {
    if (!urlObj) {
      return null;
    }
    if (urlObj.pathname === "/_next/image") {
      const target = urlObj.searchParams.get("url");
      if (target) {
        try {
          const resolved = new URL(target, urlObj.origin);
          if (resolved.protocol === "http:" || resolved.protocol === "https:") {
            resolved.hash = "";
            return resolved;
          }
        } catch {
          return null;
        }
      }
    }
    const cfMatch = urlObj.pathname.match(/^\/cdn-cgi\/image\/[^/]+\/(.+)$/i);
    if (cfMatch && cfMatch[1]) {
      const inner = cfMatch[1];
      try {
        const resolved = /^https?:\/\//i.test(inner)
          ? new URL(inner)
          : new URL("/" + inner.replace(/^\/+/, ""), urlObj.origin);
        if (resolved.protocol === "http:" || resolved.protocol === "https:") {
          resolved.hash = "";
          return resolved;
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  // Pary [klucz, wartość] parametrów adresu, przez forEach. W Firefoksie skrypt na stronie widzi adresy przez osłonę
  // (Xray), a iteratory `searchParams` (`for…of`, `entries()`, `keys()`) nie są tam iterowalne.
  function queryPairs(urlObj) {
    const pairs = [];
    urlObj.searchParams.forEach((value, key) => pairs.push([key, value]));
    return pairs;
  }

  function stripResizeParams(urlObj) {
    const out = new URL(urlObj.href);
    const kept = [];
    for (const [k, v] of queryPairs(out)) {
      if (!RESIZE_QUERY_PARAMS.has(k.toLowerCase())) {
        kept.push([k, v]);
      }
    }
    kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    out.search = "";
    for (const [k, v] of kept) {
      out.searchParams.append(k, v);
    }
    return out;
  }

  function hasProtectedParams(urlObj) {
    for (const [key] of queryPairs(urlObj)) {
      const lower = key.toLowerCase();
      if (PROTECTED_QUERY_PARAMS.has(lower) || lower.startsWith("x-amz-")) {
        return true;
      }
    }
    return false;
  }

  // Cloudinary: /upload/w_800,c_fill/.../plik -> /upload/plik. Idziemy po segmentach ścieżki,
  // bez wyrażenia z nawrotami (to było kwadratowe dla długich segmentów), a ostatni segment –
  // nazwa pliku – zostaje zawsze.
  function stripCloudinaryTransforms(path) {
    const segs = path.split("/");
    for (let i = 0; i < segs.length - 2; i += 1) {
      if (segs[i].toLowerCase() !== "upload") {
        continue;
      }
      let end = i + 1;
      while (end < segs.length - 1 && CLOUDINARY_TRANSFORM_SEGMENT.test(segs[end])) {
        end += 1;
      }
      if (end > i + 1) {
        return [...segs.slice(0, i + 1), ...segs.slice(end)].join("/");
      }
    }
    return path;
  }

  function normalizeConservativeCdnPath(urlObj) {
    const out = new URL(urlObj.href);
    let path = out.pathname;

    // Magento /media/catalog/product/cache/<hash>/<dirs>/... -> /media/catalog/product/<...>
    path = path.replace(
      /\/media\/catalog\/product\/cache\/[^/]+\/([a-z0-9_-]\/[a-z0-9_-]\/[^/]+)$/i,
      "/media/catalog/product/$1"
    );
    path = path.replace(
      /\/media\/catalog\/product\/cache\/[0-9a-f]{16,64}\/(.+)$/i,
      "/media/catalog/product/$1"
    );

    // Allegro CDN: /s720/... -> /original/...
    if (/(^|\.)allegroimg\.com$/i.test(out.hostname)) {
      path = path.replace(/^\/s\d+\/(.+)$/i, "/original/$1");
    }

    path = stripCloudinaryTransforms(path);

    out.pathname = path;
    return out;
  }

  function canonicalImageKey(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") {
      return String(rawUrl || "");
    }
    if (rawUrl.startsWith("data:")) {
      return rawUrl;
    }
    let urlObj = safeParseHttpUrl(rawUrl);
    if (!urlObj) {
      return String(rawUrl);
    }
    const unwrapped = unwrapProxyUrl(urlObj);
    if (unwrapped) {
      urlObj = unwrapped;
    }
    urlObj = stripResizeParams(urlObj);
    urlObj = normalizeConservativeCdnPath(urlObj);
    urlObj.hash = "";
    return urlObj.href;
  }

  function hasResizeQueryParams(rawUrl) {
    const urlObj = safeParseHttpUrl(rawUrl);
    if (!urlObj) {
      return false;
    }
    for (const [key] of queryPairs(urlObj)) {
      if (RESIZE_QUERY_PARAMS.has(key.toLowerCase())) {
        return true;
      }
    }
    return false;
  }

  function extractSizeScore(rawUrl) {
    const urlObj = safeParseHttpUrl(rawUrl);
    if (!urlObj) {
      return 0;
    }
    let maxVal = 0;
    for (const [key, val] of queryPairs(urlObj)) {
      const lower = key.toLowerCase();
      if (lower === "w" || lower === "h" || lower === "width" || lower === "height" || lower === "maxwidth" || lower === "maxheight") {
        const num = parseFloat(val);
        if (Number.isFinite(num) && num > maxVal) {
          maxVal = num;
        }
      }
    }
    return maxVal;
  }

  function buildPathUpgrades(urlObj) {
    const upgrades = [];
    const pushIfDifferent = (nextPath) => {
      if (nextPath && nextPath !== urlObj.pathname) {
        const clone = new URL(urlObj.href);
        clone.pathname = nextPath;
        upgrades.push(clone.href);
      }
    };

    const p = urlObj.pathname;

    // 1. Magento cache
    let magentoPath = p.replace(
      /\/media\/catalog\/product\/cache\/[^/]+\/([a-z0-9_-]\/[a-z0-9_-]\/[^/]+)$/i,
      "/media/catalog/product/$1"
    );
    magentoPath = magentoPath.replace(
      /\/media\/catalog\/product\/cache\/[0-9a-f]{16,64}\/(.+)$/i,
      "/media/catalog/product/$1"
    );
    pushIfDifferent(magentoPath);

    // 2. Allegro CDN
    if (/(^|\.)allegroimg\.com$/i.test(urlObj.hostname)) {
      pushIfDifferent(p.replace(/^\/s\d+\/(.+)$/i, "/original/$1"));
    }

    // 3. Cloudinary
    pushIfDifferent(stripCloudinaryTransforms(p));

    // Przyrostki wymiarów obcinamy tylko tam, gdzie na pewno oznaczają miniaturę danej platformy.
    // W dowolnej nazwie pliku (np. „posciel-160x200.webp”) to zwykle wymiar produktu, a adres bez
    // przyrostka mógłby być zdjęciem innego produktu – i jako większy wygrałby w pickBestCandidate.

    // 4. WordPress / WooCommerce (-WxH.ext i -scaled.ext) – tylko w /wp-content/uploads/
    if (/\/wp-content\/uploads\//i.test(p)) {
      const wpSizeStripped = p.replace(/-\d{2,4}x\d{2,4}(\.[a-z0-9]{2,5})$/i, "$1");
      pushIfDifferent(wpSizeStripped);
      pushIfDifferent(wpSizeStripped.replace(/-scaled(\.[a-z0-9]{2,5})$/i, "$1"));
      pushIfDifferent(p.replace(/-scaled(\.[a-z0-9]{2,5})$/i, "$1"));
    }

    // 5. Shopify (_WxH.ext, _grande.ext, _crop_center.ext itp.) – tylko CDN Shopify
    //    (cdn.shopify.com, *.myshopify.com i /cdn/shop/ sklepów na własnej domenie)
    if (/(^|\.)(?:my)?shopify\.com$/i.test(urlObj.hostname) || /^\/cdn\/shop\//i.test(p)) {
      pushIfDifferent(
        p.replace(
          /_(?:\d+x\d*|\d*x\d+|pico|icon|thumb|small|compact|medium|large|grande)(?:_crop_[a-z]+)?(\.[a-z0-9]{2,5})$/i,
          "$1"
        )
      );
    }

    // 6. PrestaShop (/123-home_default/pic.jpg -> /123/pic.jpg)
    pushIfDifferent(
      p.replace(
        /\/(\d+)-(?:small|medium|home|large|cart|catalog|thickbox)_default(\/[^/]+)$/i,
        "/$1$2"
      )
    );

    return upgrades;
  }

  function buildCandidateUrls(rawUrl, extraVariants = []) {
    if (!rawUrl || typeof rawUrl !== "string") {
      return [];
    }
    // data: i blob: nie mają wariantów; blob: da się pobrać tylko w karcie, która go utworzyła.
    if (rawUrl.startsWith("data:") || rawUrl.startsWith("blob:")) {
      return [rawUrl];
    }

    const parsedOriginal = safeParseHttpUrl(rawUrl);
    if (!parsedOriginal) {
      return [];
    }
    const normalizedOriginal = parsedOriginal.href;

    // Warianty znalezione na stronie i adresy zgadywane zbieramy osobno; adres obecny na obu
    // listach rozstrzygamy dopiero przy wyborze końcowej listy (inaczej odcięty wariant ze strony
    // zabrałby go także zgadywanym).
    const extras = [];
    const seenExtras = new Set([normalizedOriginal]);
    if (Array.isArray(extraVariants)) {
      const sortedExtras = extraVariants
        .filter((u) => typeof u === "string" && !u.startsWith("data:"))
        .sort((a, b) => {
          const aResize = hasResizeQueryParams(a) ? 1 : 0;
          const bResize = hasResizeQueryParams(b) ? 1 : 0;
          if (aResize !== bResize) {
            return aResize - bResize;
          }
          return extractSizeScore(b) - extractSizeScore(a);
        });
      for (const extra of sortedExtras) {
        const parsed = safeParseHttpUrl(extra);
        if (parsed && !seenExtras.has(parsed.href)) {
          seenExtras.add(parsed.href);
          extras.push(parsed.href);
        }
      }
    }

    const guesses = [];
    const seenGuesses = new Set([normalizedOriginal]);
    const addUpgrade = (candidateUrl) => {
      const parsed = safeParseHttpUrl(candidateUrl);
      if (parsed && !seenGuesses.has(parsed.href)) {
        seenGuesses.add(parsed.href);
        guesses.push(parsed.href);
      }
    };

    const addUpgradesFor = (uStr, depth = 0) => {
      const urlObj = safeParseHttpUrl(uStr);
      if (!urlObj || depth > 2) {
        return;
      }

      const unwrapped = unwrapProxyUrl(urlObj);
      if (unwrapped) {
        addUpgradesFor(unwrapped.href, depth + 1);
        addUpgrade(unwrapped.href);
      }

      const noResizeObj = stripResizeParams(urlObj);
      if (noResizeObj.href !== urlObj.href) {
        addUpgrade(noResizeObj.href);
      }

      if (noResizeObj.search && !hasProtectedParams(noResizeObj)) {
        const cleanQueryless = `${noResizeObj.origin}${noResizeObj.pathname}`;
        addUpgrade(cleanQueryless);
        const pathOnlyObj = safeParseHttpUrl(cleanQueryless);
        if (pathOnlyObj) {
          for (const up of buildPathUpgrades(pathOnlyObj)) {
            addUpgrade(up);
          }
        }
      }

      for (const up of buildPathUpgrades(noResizeObj)) {
        addUpgrade(up);
      }
    };

    addUpgradesFor(normalizedOriginal, 0);

    // Jedno miejsce zawsze dla oryginalnego URL-a (gwarantowany punkt odniesienia), do
    // RESERVED_EXTRA_SLOTS dla wariantów ze strony, reszta dla zgadywanych; wolne miejsca
    // po zgadywanych dostają kolejne warianty ze strony.
    const slots = MAX_CANDIDATES_PER_IMAGE - 1;
    const chosen = new Set([normalizedOriginal]);
    const pick = (list, limit) => {
      const out = [];
      for (const href of list) {
        if (out.length >= limit) {
          break;
        }
        if (!chosen.has(href)) {
          chosen.add(href);
          out.push(href);
        }
      }
      return out;
    };
    const reservedExtras = pick(extras, RESERVED_EXTRA_SLOTS);
    const chosenGuesses = pick(guesses, slots - reservedExtras.length);
    const moreExtras = pick(extras, slots - reservedExtras.length - chosenGuesses.length);
    return [...chosenGuesses, normalizedOriginal, ...reservedExtras, ...moreExtras];
  }

  function readUint16BE(bytes, offset) {
    return (bytes[offset] << 8) | bytes[offset + 1];
  }

  function readUint16LE(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function readUint32BE(bytes, offset) {
    return (
      ((bytes[offset] << 24) >>> 0) +
      (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) +
      bytes[offset + 3]
    );
  }

  function readUint32LE(bytes, offset) {
    return (
      bytes[offset] +
      (bytes[offset + 1] << 8) +
      (bytes[offset + 2] << 16) +
      ((bytes[offset + 3] << 24) >>> 0)
    );
  }

  function readInt32LE(bytes, offset) {
    return (
      bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)
    );
  }

  function matchAscii(bytes, offset, str) {
    if (offset + str.length > bytes.length) {
      return false;
    }
    for (let i = 0; i < str.length; i += 1) {
      if (bytes[offset + i] !== str.charCodeAt(i)) {
        return false;
      }
    }
    return true;
  }

  function parseJpegInfo(bytes) {
    let offset = 2;
    while (offset < bytes.length) {
      while (offset < bytes.length && bytes[offset] !== 0xff) {
        offset += 1;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= bytes.length) {
        break;
      }
      const marker = bytes[offset];
      offset += 1;

      if (marker === 0xd9 || marker === 0xda) {
        break;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }
      if (offset + 2 > bytes.length) {
        break;
      }
      const segLen = readUint16BE(bytes, offset);
      if (segLen < 2 || offset + segLen > bytes.length) {
        break;
      }
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7 && offset + 7 <= bytes.length) {
        const height = readUint16BE(bytes, offset + 3);
        const width = readUint16BE(bytes, offset + 5);
        return { format: "jpeg", width, height };
      }
      offset += segLen;
    }
    return { format: "jpeg", width: 0, height: 0 };
  }

  function parseWebpInfo(bytes) {
    if (bytes.length >= 30 && matchAscii(bytes, 12, "VP8X")) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { format: "webp", width, height };
    }
    if (bytes.length >= 25 && matchAscii(bytes, 12, "VP8L") && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { format: "webp", width, height };
    }
    if (
      bytes.length >= 30 &&
      matchAscii(bytes, 12, "VP8 ") &&
      bytes[23] === 0x9d &&
      bytes[24] === 0x01 &&
      bytes[25] === 0x2a
    ) {
      const width = readUint16LE(bytes, 26) & 0x3fff;
      const height = readUint16LE(bytes, 28) & 0x3fff;
      return { format: "webp", width, height };
    }
    return { format: "webp", width: 0, height: 0 };
  }

  function findIspeInBoxes(bytes, start, end) {
    let offset = start;
    while (offset + 8 <= end) {
      let boxSize = readUint32BE(bytes, offset);
      let headerSize = 8;
      if (boxSize === 1) {
        if (offset + 16 > end) {
          break;
        }
        const hi = readUint32BE(bytes, offset + 8);
        const lo = readUint32BE(bytes, offset + 12);
        boxSize = hi * 4294967296 + lo;
        headerSize = 16;
      } else if (boxSize === 0) {
        boxSize = end - offset;
      }
      if (boxSize < headerSize || offset + boxSize > end) {
        break;
      }
      const boxEnd = offset + boxSize;
      if (matchAscii(bytes, offset + 4, "ispe")) {
        if (offset + headerSize + 12 <= boxEnd) {
          const width = readUint32BE(bytes, offset + headerSize + 4);
          const height = readUint32BE(bytes, offset + headerSize + 8);
          return { width, height };
        }
      } else if (matchAscii(bytes, offset + 4, "meta")) {
        const innerStart = offset + headerSize + 4;
        if (innerStart < boxEnd) {
          const found = findIspeInBoxes(bytes, innerStart, boxEnd);
          if (found) {
            return found;
          }
        }
      } else if (matchAscii(bytes, offset + 4, "iprp") || matchAscii(bytes, offset + 4, "ipco")) {
        const innerStart = offset + headerSize;
        if (innerStart < boxEnd) {
          const found = findIspeInBoxes(bytes, innerStart, boxEnd);
          if (found) {
            return found;
          }
        }
      }
      offset = boxEnd;
    }
    return null;
  }

  function parseAvifInfo(bytes) {
    const ftypSize = readUint32BE(bytes, 0);
    if (ftypSize < 12 || ftypSize > bytes.length) {
      return null;
    }
    let hasAvifBrand = false;
    if (matchAscii(bytes, 8, "avif") || matchAscii(bytes, 8, "avis")) {
      hasAvifBrand = true;
    } else {
      for (let off = 16; off + 4 <= ftypSize; off += 4) {
        if (matchAscii(bytes, off, "avif") || matchAscii(bytes, off, "avis")) {
          hasAvifBrand = true;
          break;
        }
      }
    }
    if (!hasAvifBrand) {
      return null;
    }
    const ispe = findIspeInBoxes(bytes, ftypSize, bytes.length);
    return {
      format: "avif",
      width: ispe ? ispe.width : 0,
      height: ispe ? ispe.height : 0,
    };
  }

  function parseImageInfo(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 4) {
      return null;
    }

    // PNG
    if (
      bytes.length >= 24 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      if (matchAscii(bytes, 12, "IHDR")) {
        return {
          format: "png",
          width: readUint32BE(bytes, 16),
          height: readUint32BE(bytes, 20),
        };
      }
      return { format: "png", width: 0, height: 0 };
    }

    // JPEG
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return parseJpegInfo(bytes);
    }

    // WebP
    if (bytes.length >= 12 && matchAscii(bytes, 0, "RIFF") && matchAscii(bytes, 8, "WEBP")) {
      return parseWebpInfo(bytes);
    }

    // GIF
    if (bytes.length >= 10 && (matchAscii(bytes, 0, "GIF87a") || matchAscii(bytes, 0, "GIF89a"))) {
      return {
        format: "gif",
        width: readUint16LE(bytes, 6),
        height: readUint16LE(bytes, 8),
      };
    }

    // BMP
    if (bytes.length >= 18 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
      const dibSize = readUint32LE(bytes, 14);
      if (dibSize === 12 && bytes.length >= 22) {
        return {
          format: "bmp",
          width: readUint16LE(bytes, 18),
          height: readUint16LE(bytes, 20),
        };
      }
      if (dibSize >= 40 && bytes.length >= 26) {
        return {
          format: "bmp",
          width: Math.abs(readInt32LE(bytes, 18)),
          height: Math.abs(readInt32LE(bytes, 22)),
        };
      }
      return { format: "bmp", width: 0, height: 0 };
    }

    // AVIF
    if (bytes.length >= 12 && matchAscii(bytes, 4, "ftyp")) {
      return parseAvifInfo(bytes);
    }

    // TIFF
    if (
      bytes.length >= 4 &&
      ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
        (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
    ) {
      return { format: "tiff", width: 0, height: 0 };
    }

    return null;
  }

  function pickBestCandidate(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return null;
    }
    let best = null;
    for (const item of candidates) {
      if (!item || typeof item !== "object") {
        continue;
      }
      if (!best) {
        best = item;
        continue;
      }
      const areaA = item.width > 0 && item.height > 0 ? item.width * item.height : 0;
      const areaB = best.width > 0 && best.height > 0 ? best.width * best.height : 0;
      if (areaA !== areaB) {
        if (areaA > areaB) {
          best = item;
        }
        continue;
      }
      const bytesA = Number(item.byteLength) || 0;
      const bytesB = Number(best.byteLength) || 0;
      if (bytesA !== bytesB) {
        if (bytesA > bytesB) {
          best = item;
        }
        continue;
      }
      const prioA = Number.isFinite(item.priority) ? item.priority : Number.MAX_SAFE_INTEGER;
      const prioB = Number.isFinite(best.priority) ? best.priority : Number.MAX_SAFE_INTEGER;
      if (prioA < prioB) {
        best = item;
      }
    }
    return best;
  }

  const api = {
    MAX_CANDIDATES_PER_IMAGE,
    RESIZE_QUERY_PARAMS,
    PROTECTED_QUERY_PARAMS,
    unwrapProxyUrl,
    canonicalImageKey,
    hasResizeQueryParams,
    buildCandidateUrls,
    parseImageInfo,
    pickBestCandidate,
  };

  root.AsOneImageVariants = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
