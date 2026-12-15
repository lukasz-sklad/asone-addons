"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { addSent, sentOnPage, MAX_SENT_URLS, MAX_SENT_PAGES, MAX_URL_LENGTH } = require("../chrome-asone/sent.js");

const PAGE = "https://example.com/produkt/kubek";
const OTHER = "https://example.com/produkt/talerz";

test("zapamiętane zdjęcia osobno dla każdej strony karty", () => {
  const entry = addSent(undefined, PAGE, ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"]);
  assert.deepEqual(sentOnPage(entry, PAGE), ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"]);
  assert.deepEqual(sentOnPage(entry, OTHER), []);
  assert.deepEqual(sentOnPage(undefined, PAGE), []);
  assert.deepEqual(sentOnPage({ pages: "zepsute" }, PAGE), []);
  assert.deepEqual(sentOnPage({ pages: [{ url: PAGE, urls: "zepsute" }] }, PAGE), []);
});

test("kolejna wysyłka dokłada adresy bez powtórzeń", () => {
  let entry = addSent(undefined, PAGE, ["a", "b"]);
  entry = addSent(entry, PAGE, ["b", "c"]);
  assert.deepEqual(sentOnPage(entry, PAGE), ["a", "b", "c"]);
});

test("wysyłka z poprzedniej strony nie zabiera ptaszków bieżącej", () => {
  // Karta przeszła na talerz i stamtąd wysłano zdjęcie, a wysyłka z kubka skończyła się później.
  let entry = addSent(undefined, OTHER, ["t"]);
  entry = addSent(entry, PAGE, ["k"]);
  assert.deepEqual(sentOnPage(entry, OTHER), ["t"]);
  assert.deepEqual(sentOnPage(entry, PAGE), ["k"]);
  assert.deepEqual(entry.pages.map((page) => page.url), [OTHER, PAGE], "ostatnio wysyłana strona na końcu");
});

test("bez pustych i zbyt długich adresów, limity adresów i stron", () => {
  const long = `data:image/png;base64,${"A".repeat(MAX_URL_LENGTH)}`;
  assert.deepEqual(sentOnPage(addSent(undefined, PAGE, ["", long, 7, "a"]), PAGE), ["a"]);

  const many = Array.from({ length: MAX_SENT_URLS + 5 }, (_, i) => `u${i}`);
  const kept = sentOnPage(addSent(undefined, PAGE, many), PAGE);
  assert.equal(kept.length, MAX_SENT_URLS);
  assert.equal(kept[0], "u5");
  assert.equal(kept.at(-1), `u${MAX_SENT_URLS + 4}`);

  // Łączny limit adresów: najnowsza strona zostaje cała, starsza traci najstarsze adresy.
  let entry = addSent(undefined, OTHER, ["t1", "t2", "t3"]);
  entry = addSent(entry, PAGE, many.slice(0, MAX_SENT_URLS - 1));
  assert.deepEqual(sentOnPage(entry, OTHER), ["t3"]);
  assert.equal(sentOnPage(entry, PAGE).length, MAX_SENT_URLS - 1);

  // Limit stron: najdawniej wysyłane wypadają.
  entry = undefined;
  for (let i = 0; i < MAX_SENT_PAGES + 2; i += 1) {
    entry = addSent(entry, `https://example.com/p${i}`, [`z${i}`]);
  }
  assert.equal(entry.pages.length, MAX_SENT_PAGES);
  assert.deepEqual(sentOnPage(entry, "https://example.com/p0"), []);
  assert.deepEqual(sentOnPage(entry, `https://example.com/p${MAX_SENT_PAGES + 1}`), [`z${MAX_SENT_PAGES + 1}`]);
});
