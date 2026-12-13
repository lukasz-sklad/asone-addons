"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { browserName, pairResult } = require("../chrome-asone/pairing.js");

const brands = (...names) => ({ userAgentData: { brands: names.map((brand) => ({ brand, version: "131" })) } });

test("nazwa przeglądarki do pytania w oknie AsOne", () => {
  assert.equal(browserName({ brave: {}, ...brands("Chromium", "Brave") }), "Brave");
  assert.equal(browserName(brands("Not_A Brand", "Chromium", "Google Chrome")), "Chrome");
  assert.equal(browserName(brands("Chromium", "Microsoft Edge")), "Edge");
  assert.equal(browserName(brands("Opera", "Chromium")), "Opera");
  assert.equal(browserName(brands("Chromium")), "Chromium");
  assert.equal(browserName({}), "Chromium");
  assert.equal(browserName(undefined), "Chromium");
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
    cooldown: [429, "pół minuty"],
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

test("mostek albo AsOne bez parowania, brak połączenia, inne błędy", () => {
  const old = pairResult(403, { ok: false, error: "Brak lub nieprawidłowy token X-AsOne-Token" });
  assert.equal(old.manual, true, "AsOne 0.1.37: token ręcznie");
  assert.match(old.message, /0\.1\.37.*Preferencje › Dodatki przeglądarki/);
  assert.equal(pairResult(404, {}).manual, true, "mostek: token ręcznie");
  assert.equal(pairResult(0, null).manual, undefined);
  assert.equal(pairResult(403, { ok: false, code: "rejected" }).manual, undefined, "odmowa w AsOne to nie stara wersja");
  assert.match(pairResult(0, null).message, /Odbieraj zdjęcia z przeglądarki/);
  assert.equal(pairResult(500, { ok: false, error: "Nie udało się zapisać" }).message, "Nie udało się zapisać");
  assert.equal(pairResult(502, "nie json").message, "Błąd HTTP 502");
});
