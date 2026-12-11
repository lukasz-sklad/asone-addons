"use strict";

// Klucze ujęć z nazw plików (chrome-asone/gallery.js: looseStem) – czy miniatura i duże zdjęcie tego samego
// ujęcia dostają ten sam klucz, a różne zdjęcia różne. Wykrywanie galerii na stronach: tests/galeria/.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../chrome-asone/gallery.js");

const { looseStem } = globalThis.AsOneGallery;
const same = (a, b, shared) => assert.equal(looseStem(a, shared), looseStem(b, shared), `${a} ≠ ${b}`);
const different = (a, b, shared) => assert.notEqual(looseStem(a, shared), looseStem(b, shared), `${a} = ${b}`);

test("Znaczniki rozmiaru w nazwie: przyrostki, przedrostki, @…, WxH", () => {
  same("https://s.test/p/kubek-a1_thumbnail_128.jpg", "https://s.test/p/kubek-a1_thumbnail_1024.jpg");
  same("https://s.test/x/2a54d78df1b5@small.webp", "https://s.test/x/2a54d78df1b5@ultra.webp");
  same("https://s.test/img/lampa-stojaca-300x300.jpg", "https://s.test/img/lampa-stojaca.jpg");
  same("https://s.test/img/large_mozdzierz-kamienny.jpg", "https://s.test/img/mozdzierz-kamienny.jpg");
  different("https://s.test/p/kubek-a1_thumbnail_128.jpg", "https://s.test/p/kubek-a2_thumbnail_128.jpg");
});

test("Katalog z rozmiarem albo skrótem (hash) nie odróżnia ujęć", () => {
  same("https://s.test/product-picture/6/KOMPUTER_X-1.jpg", "https://s.test/product-picture/4/KOMPUTER_X-1.jpg");
  same(
    "https://s.test/obrazy/aa7ce90123456789abcdef/pol_ps_Wentylator-X_1.jpg",
    "https://s.test/obrazy/23b5a8ffff456789abcdef/pol_pm_Wentylator-X_1.jpg"
  );
});

test("Ta sama nazwa w katalogach z numerami zdjęć – klucz z katalogiem", () => {
  const shared = new Set(["lampka-nocna"]);
  same("https://s.test/101-large_default/lampka-nocna.jpg", "https://s.test/101-cart_default/lampka-nocna.jpg", shared);
  different("https://s.test/101-large_default/lampka-nocna.jpg", "https://s.test/102-large_default/lampka-nocna.jpg", shared);
});

test("Krótka albo ogólna nazwa – klucz z całej ścieżki", () => {
  different("https://s.test/zdjecia/501/f1.jpg", "https://s.test/zdjecia/502/f1.jpg");
  different("https://s.test/zdjecia/501/f1.jpg", "https://s.test/zdjecia/501/f4.jpg");
  different(
    "https://s.test/cf/f05b574186df4d59ad67b47a008e6944/thumbnails/thumbnail.jpg",
    "https://s.test/cf/1862ef2aa86df4d59ad67b47a008e6944/thumbnails/thumbnail.jpg"
  );
});
