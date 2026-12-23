"use strict";

// Teksty dodatków (`_locales/<język>/messages.json`, wspólne dla obu dodatków): te same klucze i podstawienia
// po angielsku i po polsku, każdy klucz z kodu ma tekst, każdy tekst jest używany, liczebniki w obu językach.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ADDONS = ["chrome-asone", "thunderbird-asone"];
const LOCALES = ["en", "pl"];
const PLURAL_FORMS = ["one", "few", "many", "other"];

const messages = Object.fromEntries(
  LOCALES.map((lang) => [
    lang,
    JSON.parse(fs.readFileSync(path.join(ROOT, "chrome-asone", "_locales", lang, "messages.json"), "utf8")),
  ])
);

// Pliki dodatków, w których mogą być klucze tekstów (bez messages.json).
function sources() {
  const files = [];
  for (const addon of ADDONS) {
    for (const name of fs.readdirSync(path.join(ROOT, addon))) {
      if (/\.(js|html|json)$/.test(name)) {
        files.push({ name: `${addon}/${name}`, text: fs.readFileSync(path.join(ROOT, addon, name), "utf8") });
      }
    }
  }
  return files;
}

// Klucze wołane wprost: t("…"), AsOneI18n.t("…"), plural("…") (forma liczebnika), data-i18n*="…", __MSG_…__.
function usedKeys(text) {
  const keys = new Set();
  for (const [, key] of text.matchAll(/\bt\(\s*"(\w+)"/g)) keys.add(key);
  for (const [, key] of text.matchAll(/\bplural\(\s*"(\w+)"/g)) keys.add(`${key}_other`);
  for (const [, key] of text.matchAll(/\bdata-i18n(?:-[a-z-]+)?="(\w+)"/g)) keys.add(key);
  for (const [, key] of text.matchAll(/__MSG_(\w+)__/g)) keys.add(key);
  return keys;
}

const marks = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[0]).sort();

test("te same klucze po angielsku i po polsku", () => {
  assert.deepEqual(Object.keys(messages.pl).sort(), Object.keys(messages.en).sort());
  assert.equal(messages.en.locale.message, "en");
  assert.equal(messages.pl.locale.message, "pl");
});

test("te same podstawienia i miejsca na elementy w obu językach", () => {
  for (const key of Object.keys(messages.en)) {
    const en = messages.en[key].message;
    const pl = messages.pl[key].message;
    assert.ok(en.trim() && pl.trim(), `pusty tekst: ${key}`);
    assert.deepEqual(marks(pl, /\$[1-9]/g), marks(en, /\$[1-9]/g), `podstawienia $n: ${key}`);
    assert.deepEqual(marks(pl, /\{[1-9]\}/g), marks(en, /\{[1-9]\}/g), `miejsca {n}: ${key}`);
    for (const text of [en, pl]) {
      assert.doesNotMatch(text.replace(/\$[1-9]|\$\$/g, ""), /\$/, `samotny znak $ (zapisz $$): ${key}`);
      assert.equal(text, text.trim(), `spacje na brzegu tekstu: ${key}`);
    }
  }
});

test("każdy klucz z kodu ma tekst, a każdy tekst jest używany", () => {
  const files = sources();
  for (const { name, text } of files) {
    for (const key of usedKeys(text)) {
      assert.ok(key in messages.en, `${name}: brak tekstu „${key}”`);
    }
  }
  const all = files.map((file) => file.text).join("\n");
  for (const key of Object.keys(messages.en)) {
    if (key === "locale") continue;
    const base = key.replace(new RegExp(`_(${PLURAL_FORMS.join("|")})$`), "");
    const used = all.includes(`"${key}"`) || all.includes(`__MSG_${key}__`) || all.includes(`plural("${base}"`);
    assert.ok(used, `nieużywany tekst: ${key}`);
  }
});

test("liczebniki: wszystkie formy w obu językach", () => {
  const bases = new Set(
    Object.keys(messages.en)
      .filter((key) => key.endsWith("_other"))
      .map((key) => key.slice(0, -"_other".length))
  );
  for (const base of bases) {
    for (const form of PLURAL_FORMS) {
      assert.ok(`${base}_${form}` in messages.en, `brak formy ${base}_${form}`);
    }
  }
});

test("teksty z podstawieniami i liczebnikami w obu językach", () => {
  const i18n = require("../chrome-asone/i18n.js");
  i18n.useMessages(messages.pl);
  assert.equal(i18n.locale(), "pl");
  assert.deepEqual(
    [0, 1, 2, 5, 12, 22, 25].map((n) => i18n.plural("photos", n)),
    ["0 zdjęć", "1 zdjęcie", "2 zdjęcia", "5 zdjęć", "12 zdjęć", "22 zdjęcia", "25 zdjęć"]
  );
  assert.equal(i18n.t("photos_in_message", 3), "Zdjęcia w wiadomości: 3.");
  i18n.useMessages(messages.en);
  assert.equal(i18n.locale(), "en");
  assert.deepEqual([0, 1, 2, 22].map((n) => i18n.plural("photos", n)), ["0 photos", "1 photo", "2 photos", "22 photos"]);
  assert.equal(i18n.t("sent_to_asone", i18n.plural("photos", 1)), "Sent to AsOne: 1 photo");
  assert.equal(i18n.t("asone_timeout", 120, "http://127.0.0.1:47321"), "AsOne did not respond within 120 s (http://127.0.0.1:47321).");
  // Brak tekstu – sam klucz, żeby było widać, czego brakuje.
  assert.equal(i18n.t("nie_ma_takiego_klucza"), "nie_ma_takiego_klucza");
  // Chrome zwraca nazwę z manifestu jako __MSG_…__, Firefox – gotowy tekst.
  assert.equal(i18n.manifestText("__MSG_ext_name_mail__"), "AsOne — Photos from mail");
  assert.equal(i18n.manifestText("AsOne — Photos from mail"), "AsOne — Photos from mail");
});

test("komunikaty parowania po angielsku", () => {
  const i18n = require("../chrome-asone/i18n.js");
  i18n.useMessages(messages.en);
  const { pairResult, pauseMessage, PAUSE_OVER } = require("../chrome-asone/pairing.js");
  assert.equal(pairResult(200, { ok: true, token: "abc", version: "0.1.39" }).message, "Connected to AsOne 0.1.39. You can send photos now.");
  assert.equal(pauseMessage("rejected", 12), "The connection was rejected in the AsOne window. Try again in 12 s.");
  assert.match(pairResult(0, null).message, /^AsOne is not responding\. Turn it on in AsOne: Preferences › Browser add-ons/);
  assert.match(PAUSE_OVER, /Connect to AsOne/);
});
