"use strict";

// Wspólne wywołanie AsOne (chrome-asone/bridge_client.js, kopia w thunderbird-asone/): limit czasu na całe
// wywołanie, także na odczyt odpowiedzi, i jednolita odpowiedź przy błędach.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "chrome-asone", "bridge_client.js"), "utf8");

// Abort z sygnału zapytania – jak w przeglądarce: odrzuca czekające `fetch` albo `json()`.
function untilAborted(signal) {
  return new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });
}

function load(fetchImpl) {
  const context = vm.createContext({
    AbortController,
    DOMException,
    clearTimeout,
    // Limit wywołania (120 s) mija w teście po 20 ms.
    setTimeout: (fn, ms) => setTimeout(fn, ms === 120000 ? 20 : ms),
    fetch: fetchImpl,
    chrome: { storage: { local: { get: async (defaults) => ({ ...defaults, token: "t" }) } } },
  });
  vm.runInContext(SOURCE, context);
  // Obiekty z kontekstu `vm` mają inne prototypy – do porównań jako zwykłe obiekty.
  return { callBridge: async (...args) => JSON.parse(JSON.stringify(await context.callBridge(...args))) };
}

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const TIMEOUT = "AsOne nie odpowiedział w ciągu 120 s (http://127.0.0.1:47321).";

test("zawieszone wysłanie zgłoszenia kończy się błędem po limicie", async () => {
  const { callBridge } = load((url, options) => untilAborted(options.signal));
  assert.deepEqual(await callBridge("/open", "POST", { images: [] }), { ok: false, error: TIMEOUT });
});

test("zawieszony odczyt odpowiedzi kończy się błędem po limicie", async () => {
  const { callBridge } = load(async (url, options) => ({
    ok: true,
    status: 200,
    json: () => untilAborted(options.signal),
  }));
  assert.deepEqual(await callBridge("/open", "POST", { images: [] }), { ok: false, error: TIMEOUT });
});

test("odpowiedź przed limitem i błędy bez limitu", async () => {
  let calls = [];
  const { callBridge } = load(async (url, options) => {
    calls.push([url, options.method, options.headers["X-AsOne-Token"]]);
    return json(200, { ok: true, count: 1 });
  });
  assert.deepEqual(await callBridge("/open", "POST", { images: [] }), { ok: true, count: 1 });
  assert.deepEqual(calls, [["http://127.0.0.1:47321/open", "POST", "t"]]);

  const refused = load(async () => {
    throw new TypeError("NetworkError");
  });
  const res = await refused.callBridge("/health", "GET", null);
  assert.equal(res.ok, false);
  assert.match(res.error, /^Brak połączenia z AsOne/);

  // 200 bez `"ok": true` (pusty obiekt albo treść inna niż JSON) to nie sukces.
  const odd = load(async () => json(200, {}));
  const unexpected = { ok: false, status: 200, missingToken: false, error: "Nieoczekiwana odpowiedź AsOne." };
  assert.deepEqual(await odd.callBridge("/open", "POST", {}), unexpected);
  const notJson = load(async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") }));
  assert.deepEqual(await notJson.callBridge("/health", "GET", null), unexpected);

  // 403 z treścią `null`: token nie działa – Opcje do ponownego połączenia.
  const rejected = load(async () => json(403, null));
  assert.deepEqual(await rejected.callBridge("/open", "POST", {}), {
    ok: false,
    status: 403,
    missingToken: true,
    error: "Błąd HTTP 403",
  });
});
