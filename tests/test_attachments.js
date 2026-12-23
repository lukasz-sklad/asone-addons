"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
// Teksty po polsku – testy sprawdzają polskie komunikaty (angielskie: tests/test_i18n.js).
require("../thunderbird-asone/i18n.js").useMessages(require("../thunderbird-asone/_locales/pl/messages.json"));
const {
  cleanSubject,
  imageFilename,
  imageFormat,
  isImageCandidate,
  photos,
  shortName,
  startsNewBatch,
  MAX_BATCH_BYTES,
  MAX_IMAGES,
} = require("../thunderbird-asone/attachments.js");

const bytes = (...parts) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));

test("załączniki, które mogą być zdjęciami", () => {
  const att = (contentType, name, extra = {}) => ({ partName: "1.2", contentType, name, ...extra });
  assert.equal(isImageCandidate(att("image/jpeg", "kubek.jpg")), true);
  assert.equal(isImageCandidate(att("image/png", "")), true);
  assert.equal(isImageCandidate(att("application/octet-stream", "KUBEK.JPEG")), true, "typ ogólny, rozszerzenie zdjęcia");
  assert.equal(isImageCandidate(att("application/octet-stream", "skan.tif")), true);
  assert.equal(isImageCandidate(att("application/pdf", "faktura.pdf")), false);
  assert.equal(isImageCandidate(att("application/octet-stream", "zdjecia.zip")), false);
  assert.equal(isImageCandidate(att("image/jpeg", "a.jpg", { type: "normal" })), true);
  assert.equal(isImageCandidate(att("image/jpeg", "a.jpg", { type: "deleted" })), false, "usunięty załącznik");
  assert.equal(isImageCandidate(att("image/jpeg", "a.jpg", { type: "cloudFile" })), false, "link do chmury");
  assert.equal(isImageCandidate({ contentType: "image/jpeg", name: "a.jpg" }), false, "bez partName");
  assert.equal(isImageCandidate(null), false);
});

test("format zdjęcia po pierwszych bajtach", () => {
  assert.equal(imageFormat(bytes([0xff, 0xd8, 0xff, 0xe0], "\0\x10JFIF")), "jpeg");
  assert.equal(imageFormat(bytes("\x89PNG\r\n\x1a\n\0\0\0\rIHDR")), "png");
  assert.equal(imageFormat(bytes("RIFF", [0x24, 0, 0, 0], "WEBPVP8 ")), "webp");
  assert.equal(imageFormat(bytes([0, 0, 0, 0x1c], "ftypavif", [0, 0, 0, 0])), "avif");
  assert.equal(imageFormat(bytes([0, 0, 0, 0x1c], "ftypavis", [0, 0, 0, 0])), "avif");
  const mif1 = (...compatible) => bytes([0, 0, 0, 16 + 4 * compatible.length], "ftypmif1", [0, 0, 0, 0], ...compatible);
  assert.equal(imageFormat(mif1("mif1", "miaf", "avif")), "avif", "marka zgodna, jak w AsOne");
  assert.equal(imageFormat(mif1("mif1", "heic")), null, "HEIF bez AVIF");
  // Marka „avif” poza pudełkiem ftyp (rozmiar 20) się nie liczy.
  assert.equal(imageFormat(bytes([0, 0, 0, 20], "ftypmif1", [0, 0, 0, 0], "heic", "avif")), null);
  // Długa lista marek zgodnych: „avif” na 21. pozycji (bajt 96) – mieści się w HEADER_BYTES.
  assert.equal(imageFormat(mif1(...Array(20).fill("miaf"), "avif")), "avif");
  assert.equal(imageFormat(bytes("II*\0", [8, 0, 0, 0])), "tiff");
  assert.equal(imageFormat(bytes("MM\0*", [0, 0, 0, 8])), "tiff");
  assert.equal(imageFormat(bytes("BM", [0x46, 0, 0, 0, 0, 0, 0, 0, 0x36, 0, 0, 0])), "bmp");
  assert.equal(imageFormat(bytes("GIF89a", [1, 0, 1, 0])), null, "GIF – AsOne go nie otwiera");
  assert.equal(imageFormat(bytes("%PDF-1.7\n")), null, "PDF z rozszerzeniem .jpg");
  assert.equal(imageFormat(bytes("BM")), null, "za krótki BMP");
  assert.equal(imageFormat(bytes([0, 0, 0, 0x1c], "ftypheic")), null, "HEIC");
  assert.equal(imageFormat(new Uint8Array(0)), null);
  assert.equal(imageFormat(null), null);
});

test("nazwa pliku dla AsOne", () => {
  assert.equal(imageFilename("kubek.jpg", "jpeg", 1), "kubek.jpg");
  assert.equal(imageFilename("KUBEK.PNG", "png", 1), "KUBEK.PNG");
  assert.equal(imageFilename("", "png", 3), "zdjecie-3.png", "zdjęcie wklejone w treść, bez nazwy");
  assert.equal(imageFilename("  ", "jpeg", 2), "zdjecie-2.jpg");
  assert.equal(imageFilename("image001", "tiff", 1), "image001.tif", "bez rozszerzenia");
  assert.equal(imageFilename("kubek.dat", "webp", 1), "kubek.dat.webp");
});

test("nazwa pliku skrócona w środku", () => {
  const long = "zaslona-welwetowa-musztardowa-z-polyskiem-140x250-cm-przelotka-samanta-374435-2b1050-3.webp";
  assert.equal(shortName(long), "zaslo…50-3.webp");
  assert.equal(shortName(long).length, 15);
  assert.equal(shortName("kubek.jpg"), "kubek.jpg", "krótka nazwa bez zmian");
  assert.equal(shortName("123456789012345"), "123456789012345", "dokładnie 15 znaków");
  assert.equal(shortName("zdjecie-bez-rozszerzenia-dlugie"), "zdjecie-be…ugie", "bez rozszerzenia: koniec z 4 znaków");
  assert.equal(shortName("żółta-zasłona-welwetowa-140x250.jpeg"), "żółta…x250.jpeg", "polskie litery");
  assert.equal(shortName(long, 24), "zaslona-welwet…50-3.webp");
  assert.equal(shortName(""), "");
});

test("nazwa produktu z tematu wiadomości", () => {
  assert.equal(cleanSubject("Re: Fwd: Kubek ceramiczny 300 ml"), "Kubek ceramiczny 300 ml");
  assert.equal(cleanSubject("ODP: PD: Kubek"), "Kubek");
  assert.equal(cleanSubject("RE[2]:  Fw:Kubek   biały "), "Kubek biały");
  assert.equal(cleanSubject("Kubek: zdjęcia"), "Kubek: zdjęcia", "dwukropek w nazwie zostaje");
  assert.equal(cleanSubject("Referencje kubka"), "Referencje kubka", "„Re” bez dwukropka to część nazwy");
  assert.equal(cleanSubject(""), "");
  assert.equal(cleanSubject(undefined), "");
});

test("nagłówek pliku do rozpoznania formatu", () => {
  const { HEADER_BYTES } = require("../thunderbird-asone/attachments.js");
  assert.ok(HEADER_BYTES >= 1024, "obejmuje długą listę marek zgodnych AVIF");
});

test("podział na zgłoszenia: najwyżej 100 zdjęć i limit bajtów", () => {
  assert.equal(MAX_IMAGES, 100);
  assert.ok(Math.ceil(MAX_BATCH_BYTES / 3) * 4 < 128 * 1024 * 1024, "base64 mieści się w 128 MiB odbiornika");
  // Tło dokłada zdjęcia po kolei do bieżącego zgłoszenia i wysyła je, gdy następne już się nie zmieści.
  const split = (sizes, ...limits) => {
    const out = [];
    let current = [];
    for (const size of sizes) {
      const bytes = current.reduce((sum, s) => sum + s, 0);
      if (startsNewBatch(current.length, bytes, size, ...limits)) {
        out.push(current);
        current = [];
      }
      current.push(size);
    }
    return current.length > 0 ? [...out, current] : out;
  };
  assert.deepEqual(split(Array(250).fill(1000)).map((b) => b.length), [100, 100, 50]);
  assert.deepEqual(split([60, 50, 10, 200, 5], 100, 100), [[60], [50, 10], [200], [5]]);
  assert.deepEqual(split([]), []);
  assert.equal(startsNewBatch(0, 0, MAX_BATCH_BYTES * 2), false, "pierwsze zdjęcie zawsze trafia do zgłoszenia");
});

test("liczba zdjęć po polsku", () => {
  assert.deepEqual([0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 102, 112].map(photos), [
    "0 zdjęć",
    "1 zdjęcie",
    "2 zdjęcia",
    "4 zdjęcia",
    "5 zdjęć",
    "11 zdjęć",
    "12 zdjęć",
    "14 zdjęć",
    "21 zdjęć",
    "22 zdjęcia",
    "25 zdjęć",
    "102 zdjęcia",
    "112 zdjęć",
  ]);
});
