"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
// Teksty po polsku – testy sprawdzają polskie komunikaty (angielskie: tests/test_i18n.js).
require("../chrome-asone/i18n.js").useMessages(require("../chrome-asone/_locales/pl/messages.json"));
const { browserName, pairResult, pauseMessage, waitingMessage, PAUSE_OVER } = require("../chrome-asone/pairing.js");

const brands = (...names) => ({ userAgentData: { brands: names.map((brand) => ({ brand, version: "131" })) } });

test("nazwa przeglądarki do pytania w oknie AsOne", () => {
  assert.equal(browserName({ brave: {}, ...brands("Chromium", "Brave") }), "Brave");
  assert.equal(browserName(brands("Not_A Brand", "Chromium", "Google Chrome")), "Chrome");
  assert.equal(browserName(brands("Chromium", "Microsoft Edge")), "Edge");
  assert.equal(browserName(brands("Opera", "Chromium")), "Opera");
  assert.equal(browserName(brands("Chromium")), "Chromium");
  assert.equal(browserName({}), "Chromium");
  assert.equal(browserName(undefined), "Chromium");
  const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0";
  assert.equal(browserName({ userAgent: firefox }), "Firefox");
  const thunderbird = "Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Thunderbird/153.9.0";
  assert.equal(browserName({ userAgent: thunderbird }), "Thunderbird");
  assert.equal(browserName({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0.0.0 Safari/537.36" }), "Chromium");
});

test("czekanie na zgodę: identyfikator do porównania z oknem AsOne", () => {
  const uuid = "1b2c3d4e-5f60-4a1b-8c2d-3e4f5a6b7c8d";
  assert.match(waitingMessage(uuid), new RegExp(`^Czekam na zgodę w oknie AsOne… .*identyfikator ${uuid}\\.$`));
  assert.equal(waitingMessage(""), "Czekam na zgodę w oknie AsOne…");
});

test("zgoda w AsOne: token i wersja", () => {
  const res = pairResult(200, { ok: true, token: "abc", receiver: "asone", version: "0.1.38" });
  assert.deepEqual(res, { ok: true, token: "abc", message: "Połączono z AsOne 0.1.38. Możesz wysyłać zdjęcia." });
  assert.equal(pairResult(200, { ok: true }).ok, false, "bez tokenu to nie połączenie");
});

test("odmowy z kodem od AsOne", () => {
  const cases = {
    rejected: [403, "odrzucone"],
    busy: [409, "inne połączenie"],
    cooldown: [429, "przed chwilą.*30 s"],
    timeout: [408, "jeszcze raz"],
    stopped: [503, "wyłączony"],
  };
  for (const [code, [status, text]] of Object.entries(cases)) {
    const res = pairResult(status, { ok: false, code, error: "x" });
    assert.equal(res.ok, false, code);
    assert.equal(res.token, undefined, code);
    assert.match(res.message, new RegExp(text), code);
  }
});

test("przerwa po odmowie: sekundy od AsOne do odliczania", () => {
  const rejected = pairResult(403, { ok: false, code: "rejected", retry_after: 30 });
  assert.deepEqual([rejected.code, rejected.retryAfter], ["rejected", 30]);
  assert.equal(rejected.message, "Połączenie odrzucone w oknie AsOne. Spróbuj ponownie za 30 s.");
  const cooldown = pairResult(429, { ok: false, code: "cooldown", retry_after: 12 });
  assert.deepEqual([cooldown.code, cooldown.retryAfter], ["cooldown", 12]);
  assert.equal(cooldown.message, pauseMessage("cooldown", 12));
  assert.match(pauseMessage("cooldown", 1), /przed chwilą\. Spróbuj ponownie za 1 s\.$/);
  // AsOne bez `retry_after` albo z czymś dziwnym: cała przerwa (30 s).
  for (const bad of [undefined, null, 0, -3, 1.5, "12", 601]) {
    assert.equal(pairResult(429, { ok: false, code: "cooldown", retry_after: bad }).retryAfter, 30, String(bad));
  }
  for (const code of ["busy", "timeout", "stopped"]) {
    assert.equal(pairResult(409, { ok: false, code, retry_after: 5 }).retryAfter, undefined, `${code}: bez przerwy`);
  }
  assert.match(PAUSE_OVER, /Połącz z AsOne/);
});

test("AsOne bez parowania, brak połączenia, inne błędy", () => {
  const old = pairResult(403, { ok: false, error: "Brak lub nieprawidłowy token X-AsOne-Token" });
  assert.equal(old.manual, true, "AsOne 0.1.37: token ręcznie");
  assert.match(old.message, /0\.1\.37.*Preferencje › Dodatki przeglądarki/);
  assert.equal(pairResult(404, {}).manual, true, "404 bez kodu: token ręcznie");
  assert.equal(pairResult(0, null).manual, undefined);
  assert.equal(pairResult(403, { ok: false, code: "rejected" }).manual, undefined, "odmowa w AsOne to nie stara wersja");
  assert.match(pairResult(0, null).message, /Odbieraj zdjęcia z przeglądarki/);
  assert.equal(pairResult(500, { ok: false, error: "Nie udało się zapisać" }).message, "Nie udało się zapisać");
  assert.equal(pairResult(502, "nie json").message, "Błąd HTTP 502");
});
