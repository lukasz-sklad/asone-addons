// Zdjęcia z załączników wiadomości: które załączniki mogą być zdjęciami, format po pierwszych bajtach, nazwa
// produktu z tematu i podział na zgłoszenia do AsOne. Same funkcje, bez API Thunderbirda – testy w Node
// (tests/test_attachments.js).
((root) => {
  "use strict";

  // Rozszerzenia zdjęć w formatach, które AsOne otwiera – część poczty podaje application/octet-stream.
  const IMAGE_NAME = /\.(jpe?g|jfif|png|webp|avif|tiff?|bmp)$/i;
  // Odbiornik AsOne: najwyżej 100 zdjęć i 128 MiB treści w jednym zgłoszeniu. Base64 to 4/3 bajtów,
  // więc 90 MiB zdjęć daje ok. 120 MiB i zostaje zapas na resztę JSON.
  const MAX_IMAGES = 100;
  const MAX_BATCH_BYTES = 90 * 1024 * 1024;
  // Tyle pierwszych bajtów pliku czyta dodatek do rozpoznania formatu. Pudełko `ftyp` AVIF ma zwykle 20–40 bajtów;
  // 4 KiB obejmuje ponad tysiąc marek zgodnych, a dalej marki `avif` się nie szuka.
  const HEADER_BYTES = 4096;
  // „Re:”, „Fwd:”, „Fw:”, „Odp:”, „PD:” – także z numerem („Re[2]:”) i powtórzone.
  const REPLY_PREFIX = /^(re|fwd?|odp|pd)\s*(\[\d+\])?\s*:\s*/i;

  // Załącznik, który może być zdjęciem: typ image/* albo rozszerzenie zdjęcia. Tylko zwykłe załączniki –
  // usunięte, odłączone i linki do chmury nie mają treści w wiadomości.
  function isImageCandidate(attachment) {
    if (!attachment || typeof attachment.partName !== "string" || !attachment.partName) {
      return false;
    }
    if (attachment.type && attachment.type !== "normal") {
      return false;
    }
    const type = String(attachment.contentType || "").toLowerCase();
    return type.startsWith("image/") || IMAGE_NAME.test(String(attachment.name || ""));
  }

  function ascii(bytes, start, text) {
    for (let i = 0; i < text.length; i += 1) {
      if (bytes[start + i] !== text.charCodeAt(i)) {
        return false;
      }
    }
    return true;
  }

  // AVIF jak w AsOne (`is_avif`): pudełko `ftyp` z marką `avif` albo `avis` – główną albo zgodną (np. `mif1`
  // z `avif` wśród zgodnych).
  function isAvif(bytes) {
    if (bytes.length < 16 || !ascii(bytes, 4, "ftyp")) {
      return false;
    }
    const declared = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    const end = Math.min(Math.max(declared, 16), bytes.length);
    const brand = (at) => ascii(bytes, at, "avif") || ascii(bytes, at, "avis");
    if (brand(8)) {
      return true;
    }
    for (let at = 16; at + 4 <= end; at += 4) {
      if (brand(at)) {
        return true;
      }
    }
    return false;
  }

  // Format zdjęcia po pierwszych bajtach (`HEADER_BYTES`), tylko z tych, które AsOne otwiera: JPEG, PNG, WebP,
  // AVIF, TIFF i BMP. Inne (GIF, HEIC, PDF z rozszerzeniem .jpg) – null.
  function imageFormat(bytes) {
    if (!bytes || bytes.length < 4) {
      return null;
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "jpeg";
    }
    if (ascii(bytes, 0, "\x89PNG\r\n\x1a\n")) {
      return "png";
    }
    if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) {
      return "webp";
    }
    if (isAvif(bytes)) {
      return "avif";
    }
    if (ascii(bytes, 0, "II*\0") || ascii(bytes, 0, "MM\0*")) {
      return "tiff";
    }
    if (ascii(bytes, 0, "BM") && bytes.length >= 14) {
      return "bmp";
    }
    return null;
  }

  const EXTENSION = { jpeg: "jpg", png: "png", webp: "webp", avif: "avif", tiff: "tif", bmp: "bmp" };

  // Nazwa pliku dla AsOne: nazwa załącznika z rozszerzeniem zdjęcia. Zdjęcie wklejone w treść (`cid:`) często nie
  // ma nazwy – wtedy „zdjecie-<nr>”; brakujące rozszerzenie dochodzi z formatu.
  function imageFilename(name, format, index) {
    const base = String(name || "").trim() || `zdjecie-${index}`;
    return IMAGE_NAME.test(base) || !EXTENSION[format] ? base : `${base}.${EXTENSION[format]}`;
  }

  // Nazwa pliku skrócona w środku do `max` znaków: początek, „…” i koniec z rozszerzeniem
  // („zaslo…50-3.webp”). Pełna nazwa jest w podpowiedzi kafelka.
  function shortName(name, max = 15) {
    const chars = Array.from(String(name || ""));
    if (chars.length <= max) {
      return chars.join("");
    }
    const dot = chars.lastIndexOf(".");
    const extension = dot > 0 && chars.length - dot <= 6 ? chars.length - dot : 0;
    const tail = Math.min(extension + 4, max - 2);
    const head = max - 1 - tail;
    return `${chars.slice(0, head).join("")}…${chars.slice(chars.length - tail).join("")}`;
  }

  // Nazwa produktu z tematu wiadomości: bez przedrostków odpowiedzi i przekazania, z pojedynczymi spacjami.
  function cleanSubject(subject) {
    let text = String(subject || "").replace(/\s+/g, " ").trim();
    while (REPLY_PREFIX.test(text)) {
      text = text.replace(REPLY_PREFIX, "");
    }
    return text;
  }

  // Zgłoszenia do AsOne: najwyżej `maxCount` zdjęć i `maxBytes` bajtów w każdym, w kolejności załączników.
  // Zdjęcie większe od limitu idzie samo – odbiornik odpowie błędem o rozmiarze.
  function batches(items, maxCount = MAX_IMAGES, maxBytes = MAX_BATCH_BYTES) {
    const out = [];
    let current = [];
    let bytes = 0;
    for (const item of items) {
      const size = Number(item && item.size) || 0;
      if (current.length > 0 && (current.length >= maxCount || bytes + size > maxBytes)) {
        out.push(current);
        current = [];
        bytes = 0;
      }
      current.push(item);
      bytes += size;
    }
    if (current.length > 0) {
      out.push(current);
    }
    return out;
  }

  // „1 zdjęcie”, „3 zdjęcia”, „5 zdjęć”, „22 zdjęcia”.
  function photos(count) {
    const n = Math.abs(Math.trunc(Number(count) || 0));
    const tens = n % 100;
    const units = n % 10;
    if (n === 1) {
      return "1 zdjęcie";
    }
    if (units >= 2 && units <= 4 && (tens < 12 || tens > 14)) {
      return `${n} zdjęcia`;
    }
    return `${n} zdjęć`;
  }

  const api = {
    batches,
    cleanSubject,
    imageFilename,
    imageFormat,
    isImageCandidate,
    photos,
    shortName,
    HEADER_BYTES,
    MAX_BATCH_BYTES,
    MAX_IMAGES,
  };

  root.AsOneAttachments = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
