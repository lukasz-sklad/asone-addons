"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const variants = require("../chrome-asone/image_variants.js");

function u32be(val) {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function u16be(val) {
  return [(val >>> 8) & 0xff, val & 0xff];
}

function u16le(val) {
  return [val & 0xff, (val >>> 8) & 0xff];
}

function u32le(val) {
  return [val & 0xff, (val >>> 8) & 0xff, (val >>> 16) & 0xff, (val >>> 24) & 0xff];
}

function ascii(str) {
  return Array.from(str, (ch) => ch.charCodeAt(0));
}

function box(type, payload) {
  return Uint8Array.from([...u32be(8 + payload.length), ...ascii(type), ...payload]);
}

test("Eurofirany ?w=1530&h=1530 proponuje oryginał bez query i zachowuje -50x50-cm", () => {
  const thumb =
    "https://www.eurofirany.com.pl/media/catalog/product/p/o/poszewka-na-poduszke-50x50-cm-z-miekkiej-tkaniny-barankowej-niebieska-bukla-462124-77ee35.webp?w=1530&h=1530";
  const smallThumb =
    "https://www.eurofirany.com.pl/media/catalog/product/p/o/poszewka-na-poduszke-50x50-cm-z-miekkiej-tkaniny-barankowej-niebieska-bukla-462124-77ee35.webp?w=300&h=300";
  const expectedOriginal =
    "https://www.eurofirany.com.pl/media/catalog/product/p/o/poszewka-na-poduszke-50x50-cm-z-miekkiej-tkaniny-barankowej-niebieska-bukla-462124-77ee35.webp";

  assert.equal(variants.canonicalImageKey(thumb), expectedOriginal);
  assert.equal(variants.canonicalImageKey(smallThumb), expectedOriginal);

  const candidates = variants.buildCandidateUrls(thumb, [smallThumb]);
  assert.equal(candidates[0], expectedOriginal);
  assert.ok(candidates.includes(thumb));
  assert.ok(candidates.includes(smallThumb));
});

test("Wymiary produktów w nazwie pliku (pościel 160x200 vs 200x220) nie są scalane w canonicalImageKey", () => {
  const bedding160 = "https://shop.example/media/catalog/product/p/o/posciel-160x200.webp?w=800";
  const bedding200 = "https://shop.example/media/catalog/product/p/o/posciel-200x220.webp?w=800";

  assert.notEqual(variants.canonicalImageKey(bedding160), variants.canonicalImageKey(bedding200));

  // Poza /wp-content/uploads/ przyrostek -WxH to wymiar produktu: bez niego adres mógłby wskazać
  // zdjęcie innego produktu, więc takiego wariantu nie zgadujemy.
  const candidates = variants.buildCandidateUrls("https://shop.example/uploads/posciel-160x200.webp");
  assert.ok(!candidates.includes("https://shop.example/uploads/posciel.webp"));
  assert.ok(candidates.includes("https://shop.example/uploads/posciel-160x200.webp"));

  // W WordPressie obcinany jest tylko przyrostek miniatury, wymiar w nazwie produktu zostaje.
  const wpThumb = variants.buildCandidateUrls(
    "https://shop.example/wp-content/uploads/2026/01/posciel-160x200-300x300.webp"
  );
  assert.ok(wpThumb.includes("https://shop.example/wp-content/uploads/2026/01/posciel-160x200.webp"));

  // To samo dla przyrostków Shopify poza CDN Shopify.
  const notShopify = variants.buildCandidateUrls("https://shop.example/img/koszulka_600x600.png");
  assert.ok(!notShopify.includes("https://shop.example/img/koszulka.png"));
  const shopifyOwnDomain = variants.buildCandidateUrls("https://shop.example/cdn/shop/files/koszulka_600x600.png");
  assert.ok(shopifyOwnDomain.includes("https://shop.example/cdn/shop/files/koszulka.png"));
});

test("Warianty znalezione na stronie mają miejsce na liście mimo wielu zgadywanych adresów", () => {
  const original = "https://shop.example/wp-content/uploads/lamp-scaled-300x300.jpg?foo=x&w=300";
  const fromSrcset = "https://shop.example/wp-content/uploads/lamp-scaled-300x300.jpg?foo=x&w=2048";
  const candidates = variants.buildCandidateUrls(original, [fromSrcset]);
  assert.ok(candidates.length <= variants.MAX_CANDIDATES_PER_IMAGE);
  assert.ok(candidates.includes(original));
  assert.ok(candidates.includes(fromSrcset));
  // Zgadywane adresy nadal są, tylko nie zajmują wszystkich miejsc.
  assert.ok(candidates.includes("https://shop.example/wp-content/uploads/lamp-scaled-300x300.jpg?foo=x"));
});

test("Zgadywany pełny adres nie znika, gdy ten sam adres jest dalej na liście wariantów ze strony", () => {
  const base = "https://res.cloudinary.com/demo/image/upload/";
  const original = `${base}w_300/photo.jpg`;
  const fromPage = [400, 500, 600, 700, 800].map((w) => `${base}w_${w}/photo.jpg`);
  const full = `${base}photo.jpg`;
  const candidates = variants.buildCandidateUrls(original, [...fromPage, full]);
  assert.ok(candidates.length <= variants.MAX_CANDIDATES_PER_IMAGE);
  assert.ok(candidates.includes(original));
  assert.ok(candidates.includes(full), JSON.stringify(candidates));
  assert.equal(new Set(candidates).size, candidates.length, "bez powtórzeń");
  // Dwa miejsca dla wariantów ze strony nadal są.
  assert.ok(candidates.filter((u) => fromPage.includes(u)).length >= 2);
});

test("Adres blob: zostaje jedynym kandydatem (pobierany w karcie)", () => {
  const blob = "blob:https://shop.example/123e4567-e89b-12d3-a456-426614174000";
  assert.deepEqual(variants.buildCandidateUrls(blob), [blob]);
  assert.deepEqual(variants.buildCandidateUrls(blob, ["https://shop.example/a.jpg"]), [blob]);
});

test("Cloudinary: długi segment bez ukośnika nie powoduje kwadratowego czasu", () => {
  const longSegment = "https://res.cloudinary.com/demo/image/upload/" + "w_-".repeat(20000) + "photo.jpg";
  const started = Date.now();
  variants.buildCandidateUrls(longSegment);
  variants.canonicalImageKey(longSegment);
  assert.ok(Date.now() - started < 500, `trwało ${Date.now() - started} ms`);

  // Kilka segmentów transformacji z rzędu i wersja zostają obsłużone jak dotąd.
  const chained = "https://res.cloudinary.com/demo/image/upload/c_fill,w_800/q_auto,f_auto/v123/shoe.jpg";
  assert.equal(variants.canonicalImageKey(chained), "https://res.cloudinary.com/demo/image/upload/v123/shoe.jpg");
  // Nazwa pliku nigdy nie jest obcinana, nawet gdy wygląda jak transformacja.
  const fileOnly = "https://res.cloudinary.com/demo/image/upload/w_800.jpg";
  assert.equal(variants.canonicalImageKey(fileOnly), fileOnly);
});

test("Chroni parametry identyfikujące i podpisane URL-e przed całkowitym wycięciem query", () => {
  const phpPhoto = "https://shop.example/photo.php?id=42&w=400&h=400";
  const candidatesPhp = variants.buildCandidateUrls(phpPhoto);
  assert.ok(candidatesPhp.includes("https://shop.example/photo.php?id=42"));
  assert.ok(!candidatesPhp.includes("https://shop.example/photo.php"));

  const signed = "https://cdn.example/img.jpg?w=800&X-Amz-Signature=deadbeef&Expires=999999";
  const candidatesSigned = variants.buildCandidateUrls(signed);
  assert.ok(!candidatesSigned.includes("https://cdn.example/img.jpg"));
  assert.ok(candidatesSigned.includes(signed));
});

test("Obsługuje Magento cache, Allegro sNNN, Next.js, Cloudflare, Cloudinary, WP, Shopify i PrestaShop", () => {
  const magento = "https://shop.example/media/catalog/product/cache/0123456789abcdef0123456789abcdef/a/b/foto.jpg";
  assert.ok(
    variants.buildCandidateUrls(magento).includes("https://shop.example/media/catalog/product/a/b/foto.jpg")
  );
  assert.equal(
    variants.canonicalImageKey(magento),
    "https://shop.example/media/catalog/product/a/b/foto.jpg"
  );

  const allegro = "https://a.allegroimg.com/s720/11ab22/abcdef";
  assert.ok(variants.buildCandidateUrls(allegro).includes("https://a.allegroimg.com/original/11ab22/abcdef"));
  assert.equal(variants.canonicalImageKey(allegro), "https://a.allegroimg.com/original/11ab22/abcdef");

  const nextJs = "https://shop.example/_next/image?url=%2Fimages%2Fkubek.png%3Fw%3D400&w=640&q=75";
  const nextCandidates = variants.buildCandidateUrls(nextJs);
  assert.ok(nextCandidates.includes("https://shop.example/images/kubek.png"));

  const cf = "https://shop.example/cdn-cgi/image/width=800,quality=80/media/hero.webp";
  assert.ok(variants.buildCandidateUrls(cf).includes("https://shop.example/media/hero.webp"));

  const cloudinary = "https://res.cloudinary.com/demo/image/upload/w_800,c_fill,q_auto/v123/shoe.jpg";
  assert.ok(
    variants
      .buildCandidateUrls(cloudinary)
      .includes("https://res.cloudinary.com/demo/image/upload/v123/shoe.jpg")
  );

  const wp = "https://blog.example/wp-content/uploads/2026/01/lamp-1024x768.jpg";
  assert.ok(variants.buildCandidateUrls(wp).includes("https://blog.example/wp-content/uploads/2026/01/lamp.jpg"));

  const wpScaled = "https://blog.example/wp-content/uploads/2026/01/lamp-scaled.jpg";
  assert.ok(variants.buildCandidateUrls(wpScaled).includes("https://blog.example/wp-content/uploads/2026/01/lamp.jpg"));

  const shopify = "https://cdn.shopify.com/s/files/1/product_600x600_crop_center.png";
  assert.ok(
    variants.buildCandidateUrls(shopify).includes("https://cdn.shopify.com/s/files/1/product.png")
  );

  const presta = "https://shop.example/img/p/1/2/3/123-home_default/kubek.jpg";
  assert.ok(
    variants.buildCandidateUrls(presta).includes("https://shop.example/img/p/1/2/3/123/kubek.jpg")
  );
});

test("parseImageInfo rozpoznaje wymiary PNG, JPEG, GIF, BMP, WebP, AVIF, TIFF i odrzuca śmieci", () => {
  // PNG 2200x1800
  const png = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d,
    ...ascii("IHDR"),
    ...u32be(2200),
    ...u32be(1800),
    8, 2, 0, 0, 0,
  ]);
  assert.deepEqual(variants.parseImageInfo(png), { format: "png", width: 2200, height: 1800 });

  // JPEG z segmentem APP1 EXIF przed SOF0 (1600x1200)
  const jpeg = Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66,
    0xff, 0xc0, 0x00, 0x0b, 0x08, ...u16be(1200), ...u16be(1600), 0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
  assert.deepEqual(variants.parseImageInfo(jpeg), { format: "jpeg", width: 1600, height: 1200 });

  // GIF 640x480
  const gif = Uint8Array.from([...ascii("GIF89a"), ...u16le(640), ...u16le(480), 0x00, 0x00, 0x00]);
  assert.deepEqual(variants.parseImageInfo(gif), { format: "gif", width: 640, height: 480 });

  // BMP BITMAPINFOHEADER 800x600 (top-down negative height)
  const bmp = new Uint8Array(26);
  bmp[0] = 0x42;
  bmp[1] = 0x4d;
  bmp.set(u32le(40), 14);
  bmp.set(u32le(800), 18);
  bmp.set([0xa8, 0xfd, 0xff, 0xff], 22); // -600 int32 LE
  assert.deepEqual(variants.parseImageInfo(bmp), { format: "bmp", width: 800, height: 600 });

  // WebP VP8X (2200x2200 -> 2199 = 0x0897)
  const vp8x = new Uint8Array(30);
  vp8x.set(ascii("RIFF"), 0);
  vp8x.set(ascii("WEBP"), 8);
  vp8x.set(ascii("VP8X"), 12);
  vp8x[24] = 0x97;
  vp8x[25] = 0x08;
  vp8x[26] = 0x00;
  vp8x[27] = 0x97;
  vp8x[28] = 0x08;
  vp8x[29] = 0x00;
  assert.deepEqual(variants.parseImageInfo(vp8x), { format: "webp", width: 2200, height: 2200 });

  // WebP VP8L (1530x1530 -> w-1 = 1529, h-1 = 1529)
  const vp8l = new Uint8Array(25);
  vp8l.set(ascii("RIFF"), 0);
  vp8l.set(ascii("WEBP"), 8);
  vp8l.set(ascii("VP8L"), 12);
  vp8l[20] = 0x2f;
  const packed = (1529 & 0x3fff) | ((1529 & 0x3fff) << 14);
  vp8l.set(u32le(packed), 21);
  assert.deepEqual(variants.parseImageInfo(vp8l), { format: "webp", width: 1530, height: 1530 });

  // WebP VP8 lossy (1024x768)
  const vp8 = new Uint8Array(30);
  vp8.set(ascii("RIFF"), 0);
  vp8.set(ascii("WEBP"), 8);
  vp8.set(ascii("VP8 "), 12);
  vp8[23] = 0x9d;
  vp8[24] = 0x01;
  vp8[25] = 0x2a;
  vp8.set(u16le(1024), 26);
  vp8.set(u16le(768), 28);
  assert.deepEqual(variants.parseImageInfo(vp8), { format: "webp", width: 1024, height: 768 });

  // AVIF (ftyp + meta(fullbox) + iprp + ipco + ispe 1920x1080)
  const ftyp = box("ftyp", [...ascii("avif"), ...u32be(0), ...ascii("mif1")]);
  const ispe = box("ispe", [...u32be(0), ...u32be(1920), ...u32be(1080)]);
  const ipco = box("ipco", Array.from(ispe));
  const iprp = box("iprp", Array.from(ipco));
  const meta = box("meta", [...u32be(0), ...Array.from(iprp)]);
  const avif = Uint8Array.from([...ftyp, ...meta]);
  assert.deepEqual(variants.parseImageInfo(avif), { format: "avif", width: 1920, height: 1080 });

  // TIFF
  assert.deepEqual(variants.parseImageInfo(Uint8Array.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00])), {
    format: "tiff",
    width: 0,
    height: 0,
  });

  // HTML / JSON / SVG / śmieci odrzucane
  assert.equal(variants.parseImageInfo(new TextEncoder().encode("<html>404 Not Found</html>")), null);
  assert.equal(variants.parseImageInfo(new TextEncoder().encode('{"error":"forbidden"}')), null);
  assert.equal(variants.parseImageInfo(new TextEncoder().encode("<svg></svg>")), null);
  assert.equal(variants.parseImageInfo(Uint8Array.from([1, 2])), null);
});

test("pickBestCandidate wybiera największą rozdzielczość w pikselach (niezależnie od wagi pliku)", () => {
  const best = variants.pickBestCandidate([
    { url: "https://ex/a.webp?w=1530", width: 1530, height: 1530, byteLength: 450000, priority: 1 },
    { url: "https://ex/a.webp", width: 2200, height: 2200, byteLength: 310000, priority: 0 },
  ]);
  assert.equal(best.url, "https://ex/a.webp");

  const tieByBytes = variants.pickBestCandidate([
    { url: "https://ex/small-q.jpg", width: 2000, height: 2000, byteLength: 200000, priority: 0 },
    { url: "https://ex/hi-q.jpg", width: 2000, height: 2000, byteLength: 500000, priority: 1 },
  ]);
  assert.equal(tieByBytes.url, "https://ex/hi-q.jpg");

  const tieByPriority = variants.pickBestCandidate([
    { url: "https://ex/second", width: 0, height: 0, byteLength: 10000, priority: 2 },
    { url: "https://ex/first", width: 0, height: 0, byteLength: 10000, priority: 0 },
  ]);
  assert.equal(tieByPriority.url, "https://ex/first");
});
