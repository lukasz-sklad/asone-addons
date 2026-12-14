"use strict";

// Klucze ujęć z nazw plików (chrome-asone/gallery.js: looseStem) – czy miniatura i duże zdjęcie tego samego
// ujęcia dostają ten sam klucz, a różne zdjęcia różne – oraz zamiana rozmiaru w adresie (sizeSwap, applySwap).
// Wykrywanie galerii na stronach: tests/galeria/.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../chrome-asone/gallery.js");

const { looseStem, namesAcrossCells, sizeSwap, applySwap } = globalThis.AsOneGallery;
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

test("Ta sama nazwa w katalogach ze skrótem w różnych slajdach – klucz ze skrótem", () => {
  const url = (hash, size) => `https://s.test/foto/${hash}/fotel-bujany,5512_${size}.jpg`;
  const [h1, h2, h3] = ["0f3a9c2e7b41d856a0c4e9f2", "9b2c71e04fd8a3c65e1f0a7d", "4e8d06a1c3f7b92d58a0e6c1"];
  const slides = { id: "slajdy" };
  const group = (cell, list, u, width = 0, height = 0, extra = {}) => ({
    variants: [{ url: u, width, height }],
    found: { cell, list },
    ...extra,
  });
  // Trzy slajdy jednej listy, wymiary znane albo jeszcze nie (leniwe wczytywanie).
  const shared = namesAcrossCells([
    group("s1", slides, url(h1, 5), 800, 1200),
    group("s2", slides, url(h2, 5), 790, 1190),
    group("s3", slides, url(h3, 5)),
  ]);
  assert.deepEqual([...shared], ["fotel-bujany,5512_5"]);
  different(url(h1, 5), url(h2, 5), shared);
  same(url(h1, 5), url(h1, 5), shared);
  // Bez tego układu skrót dalej nie odróżnia ujęć (bywa inny dla każdego rozmiaru zdjęcia).
  same(url(h1, 5), url(h2, 5));

  const none = (groups) => assert.equal(namesAcrossCells(groups).size, 0);
  // Jeden slajd (duże zdjęcie i powiększenie), klon slajdu, różne listy, wyraźnie różne wymiary.
  none([group("s1", slides, url(h1, 5)), group("s1", slides, url(h2, 5))]);
  none([group("s1", slides, url(h1, 5)), group("s2", slides, url(h2, 5), 0, 0, { clone: true })]);
  none([group("s1", slides, url(h1, 5)), group("m1", { id: "miniatury" }, url(h2, 5))]);
  none([group("s1", slides, url(h1, 5), 800, 1200), group("s2", slides, url(h2, 5), 80, 120)]);
  // Wymiar obrazka dotyczy wszystkich jego adresów: `src` bez pomiaru obok `currentSrc` i adres ze `srcset`.
  const img = (cell, measured, width, height, unmeasured) => ({
    variants: [
      { url: measured, width, height },
      { url: measured, width: 0, height: 0 },
      { url: unmeasured, width: 0, height: 0 },
    ],
    found: { cell, list: slides },
  });
  const [h4, h5] = ["7c1e93a0d5f2b864e0a9c3d1", "2d6b0f8e4a1c97d35b0e2f6a"];
  none([img("s1", url(h1, 5), 800, 1200, url(h4, 5)), img("s2", url(h2, 5), 80, 120, url(h5, 5))]);
  assert.equal(namesAcrossCells([img("s1", url(h1, 5), 800, 1200, url(h4, 5)), img("s2", url(h2, 5), 790, 1190, url(h5, 5))]).size, 1);
  // Obrazek „ładowania” nie jest wymiarem zdjęcia.
  const lazy = (cell, u) => ({
    variants: [{ url: "https://s.test/foto/ladowanie.gif", width: 1, height: 1, placeholder: true }, { url: u, width: 0, height: 0 }],
    found: { cell, list: slides },
  });
  assert.equal(namesAcrossCells([group("s1", slides, url(h1, 5), 800, 1200), lazy("s2", url(h2, 5))]).size, 1);
  none([group("s1", null, url(h1, 5)), { variants: [{ url: url(h2, 5), width: 0, height: 0 }], found: null }]);
  // Katalogi bez skrótu – tym zajmuje się sharedNames.
  none([
    group("s1", slides, "https://s.test/101-large_default/lampka-nocna.jpg"),
    group("s2", slides, "https://s.test/102-large_default/lampka-nocna.jpg"),
  ]);
});

test("Krótka albo ogólna nazwa – klucz z całej ścieżki", () => {
  different("https://s.test/zdjecia/501/f1.jpg", "https://s.test/zdjecia/502/f1.jpg");
  different("https://s.test/zdjecia/501/f1.jpg", "https://s.test/zdjecia/501/f4.jpg");
  different(
    "https://s.test/cf/f05b574186df4d59ad67b47a008e6944/thumbnails/thumbnail.jpg",
    "https://s.test/cf/1862ef2aa86df4d59ad67b47a008e6944/thumbnails/thumbnail.jpg"
  );
});

test("Zamiana rozmiaru: z pary miniatura–duże zdjęcie na inne miniatury", () => {
  const swap = sizeSwap("https://s.test/p/kubek-a1_thumbnail_128.jpg", "https://s.test/p/kubek-a1_thumbnail_1024.jpg");
  assert.ok(swap);
  assert.equal(
    applySwap("https://s.test/p/kubek-a2_thumbnail_128.jpg", swap.from, swap.to),
    "https://s.test/p/kubek-a2_thumbnail_1024.jpg"
  );
  // Ten sam adres po zamianie albo bez pasującego wzorca – nic.
  assert.equal(applySwap("https://s.test/p/kubek-a2.jpg", swap.from, swap.to), null);
  // Mniejsza liczba w drugim adresie albo różnica nie w liczbie – brak zamiany.
  assert.equal(sizeSwap("https://s.test/p/a_thumbnail_1024.jpg", "https://s.test/p/a_thumbnail_128.jpg"), null);
  assert.equal(sizeSwap("https://s.test/p/a_small.jpg", "https://s.test/p/a_large.jpg"), null);
});

test("Zamiana rozmiaru nie zmienia serwera, portu ani loginu w adresie", () => {
  const swap = sizeSwap("https://s.test/p/kubek_thumbnail_128.jpg", "https://s.test/p/kubek_thumbnail_1024.jpg");
  // Login i hasło w adresie: origin nie jest początkiem adresu.
  assert.equal(
    applySwap("https://u:p@img.s.test/p/lampa_thumbnail_128.jpg", swap.from, swap.to),
    "https://u:p@img.s.test/p/lampa_thumbnail_1024.jpg"
  );
  assert.equal(
    applySwap("https://img.s.test:8443/p/lampa_thumbnail_128.jpg", swap.from, swap.to),
    "https://img.s.test:8443/p/lampa_thumbnail_1024.jpg"
  );
  // Wzorzec pasujący tylko do nazwy serwera – bez zmiany.
  assert.equal(applySwap("https://cdn128.s.test/a.jpg", "cdn128", "cdn1024"), null);
  // Para z różnych serwerów (różnica w nazwie serwera) – brak zamiany.
  assert.equal(sizeSwap("https://cdn128.s.test/a_x.jpg", "https://cdn1024.s.test/a_x.jpg"), null);
  assert.equal(sizeSwap("https://s.test:8128/a_x.jpg", "https://s.test:9128/a_x.jpg"), null);
});

test("Zamiana rozmiaru: dwie liczby naraz i znacznik usunięty z adresu", () => {
  const thumb = (n, size) => `https://s.test/obrazy/${size}/miniatury/12/345/lampa-stojaca-${n}.jpg`;
  const twoNumbers = sizeSwap(thumb(1, "galeria_100_100"), thumb(1, "galeria_500_500"));
  assert.ok(twoNumbers);
  assert.equal(applySwap(thumb(2, "galeria_100_100"), twoNumbers.from, twoNumbers.to), thumb(2, "galeria_500_500"));
  const removed = sizeSwap(thumb(1, "galeria_100_100"), thumb(1, "galeria"));
  assert.ok(removed);
  assert.equal(applySwap(thumb(2, "galeria_100_100"), removed.from, removed.to), thumb(2, "galeria"));
  assert.ok(sizeSwap("https://s.test/p/a-800x600.jpg", "https://s.test/p/a-1600x1200.jpg"));
  // Cyfra na końcu nazwy katalogu nie należy do usuwanego znacznika.
  const digitName = sizeSwap(thumb(1, "galeria1_100_100"), thumb(1, "galeria1"));
  assert.ok(digitName);
  assert.equal(applySwap(thumb(2, "galeria1_100_100"), digitName.from, digitName.to), thumb(2, "galeria1"));
  // Mniejsze, mieszane separatory, jedna liczba mniejsza, usunięcie bez separatora – bez zamiany.
  assert.equal(sizeSwap(thumb(1, "galeria_500_500"), thumb(1, "galeria_100_100")), null);
  assert.equal(sizeSwap(thumb(1, "galeria_100_100"), thumb(1, "galeria_500x500")), null);
  assert.equal(sizeSwap("https://s.test/p/a-800x600.jpg", "https://s.test/p/a-1600x500.jpg"), null);
  assert.equal(sizeSwap(thumb(1, "galeria100"), thumb(1, "galeria")), null);
  // Pełny adres na miniaturę – nie.
  assert.equal(sizeSwap(thumb(1, "galeria"), thumb(1, "galeria_100_100")), null);
});
