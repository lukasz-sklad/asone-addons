// Adres domyślny i sprawdzenie, czy wskazuje ten komputer – z bridge_client.js, teksty – z i18n.js.
const { t } = AsOneI18n;
AsOneI18n.localizePage(document);

// Strona AsOne: Thunderbird otwiera ją w przeglądarce systemu, Chrome i Firefox – w nowej karcie (target="_blank").
document.getElementById("asone-site").addEventListener("click", (event) => {
  if (globalThis.messenger?.windows?.openDefaultBrowser) {
    event.preventDefault();
    messenger.windows.openDefaultBrowser(event.currentTarget.href);
  }
});

// AsOne czeka na decyzję w oknie do 2 minut – dodatek czeka chwilę dłużej.
const PAIR_TIMEOUT_MS = 130_000;

const urlInput = document.getElementById("bridge-url");
const tokenInput = document.getElementById("token");
const pairBtn = document.getElementById("pair");
const saveBtn = document.getElementById("save");
const testBtn = document.getElementById("test");
const statusEl = document.getElementById("status");
const advanced = document.getElementById("advanced");

function setStatus(text, ok) {
  statusEl.textContent = text;
  statusEl.className = ok === true ? "ok" : ok === false ? "err" : "";
  delete statusEl.dataset.pause;
  statusEl.removeAttribute("aria-busy");
}

let pauseTimer = null;

// Przerwa po „Odrzuć” w AsOne: komunikat odlicza sekundy, a „Połącz z AsOne” jest zablokowane do zera. Czytnik
// ekranu dostaje pierwszy i ostatni komunikat – kolejne sekundy przy `aria-busy`. Inny komunikat w tym czasie
// (np. „Zapisano ustawienia.”) zostaje, a przycisk i tak odblokowuje się po przerwie.
function startPause(code, seconds) {
  clearInterval(pauseTimer);
  const wallEnd = Date.now() + seconds * 1000;
  const monoEnd = performance.now() + seconds * 1000;
  pairBtn.disabled = true;
  setStatus(AsOnePairing.pauseMessage(code, seconds), false);
  statusEl.dataset.pause = "1";
  pauseTimer = setInterval(() => {
    // Krótszy z dwóch zegarów: monotoniczny w Chrome nie liczy uśpienia systemu, a zwykły przesuwa się przy
    // zmianie czasu. Za wczesne odblokowanie niczego nie psuje – AsOne odpowie, ile przerwy jeszcze zostało.
    const left = Math.ceil(Math.min(wallEnd - Date.now(), monoEnd - performance.now()) / 1000);
    const counting = statusEl.dataset.pause === "1";
    if (left > 0) {
      const text = AsOnePairing.pauseMessage(code, left);
      if (counting && statusEl.textContent !== text) {
        statusEl.setAttribute("aria-busy", "true");
        statusEl.textContent = text;
      }
      return;
    }
    clearInterval(pauseTimer);
    pauseTimer = null;
    pairBtn.disabled = false;
    if (counting) {
      setStatus(AsOnePairing.PAUSE_OVER);
    }
  }, 250);
}

function bridgeUrlFromInput() {
  return (urlInput.value || DEFAULT_BRIDGE_URL).trim().replace(/\/+$/, "");
}

// Adres z pola (sam `http://host:port`), jeśli wskazuje ten komputer. Inny – komunikat i pole adresu do poprawy;
// nic nie jest zapisane ani wysłane.
function localBridgeUrlFromInput() {
  const bridgeUrl = localBridgeUrl(bridgeUrlFromInput());
  if (bridgeUrl) {
    return bridgeUrl;
  }
  setStatus(localBridgeUrlError(bridgeUrlFromInput()), false);
  advanced.open = true;
  urlInput.focus();
  return null;
}

async function load() {
  const data = await chrome.storage.local.get({
    bridgeUrl: DEFAULT_BRIDGE_URL,
    token: "",
  });
  urlInput.value = data.bridgeUrl || DEFAULT_BRIDGE_URL;
  tokenInput.value = data.token || "";
  // Zapisany wcześniej adres spoza tego komputera – od razu komunikat i pole do poprawy (wysyłka i tak tam nie pójdzie).
  localBridgeUrlFromInput();
}

async function save() {
  const bridgeUrl = localBridgeUrlFromInput();
  if (!bridgeUrl) {
    return null;
  }
  const token = tokenInput.value.trim();
  await chrome.storage.local.set({ bridgeUrl, token });
  urlInput.value = bridgeUrl;
  setStatus(t("settings_saved"), true);
  return { bridgeUrl, token };
}

// Na czas czekania na zgodę – adres, token i przyciski zablokowane, żeby wynik parowania nie nadpisał
// ustawień zapisanych w międzyczasie (adres jednego odbiornika z tokenem drugiego).
function lockSettings(locked) {
  for (const el of [pairBtn, saveBtn, testBtn, urlInput, tokenInput]) {
    el.disabled = locked;
  }
}

// „Połącz z AsOne”: AsOne pyta w oknie, a po „Zezwól” odsyła token tylko dla tego dodatku. Zapytanie idzie
// ze strony Opcji, nie z okienka dodatku – okienko zamyka się, gdy AsOne wysuwa się na wierzch.
async function pair() {
  const bridgeUrl = localBridgeUrlFromInput();
  if (!bridgeUrl) {
    return;
  }
  const manifest = chrome.runtime.getManifest();
  lockSettings(true);
  setStatus(AsOnePairing.waitingMessage(location.host));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAIR_TIMEOUT_MS);
  let result;
  try {
    const response = await fetch(`${bridgeUrl}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        browser: AsOnePairing.browserName(navigator),
        addon: AsOneI18n.manifestText(manifest.name),
        version: manifest.version,
      }),
      // Jak w `callBridge`: AsOne nie przekierowuje, a token z odpowiedzi ma przyjść z tego komputera.
      redirect: "error",
      signal: controller.signal,
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    result = AsOnePairing.pairResult(response.status, data);
  } catch (err) {
    result = controller.signal.aborted
      ? AsOnePairing.pairResult(408, { code: "timeout" })
      : AsOnePairing.pairResult(0, null);
  } finally {
    clearTimeout(timer);
  }
  try {
    if (result.token) {
      await chrome.storage.local.set({ bridgeUrl, token: result.token });
      urlInput.value = bridgeUrl;
      tokenInput.value = result.token;
    }
  } finally {
    lockSettings(false);
  }
  if (result.retryAfter) {
    startPause(result.code, result.retryAfter);
  } else {
    setStatus(result.message, result.ok);
  }
  if (result.manual) {
    // AsOne 0.1.37: token tylko ręcznie.
    advanced.open = true;
    tokenInput.focus();
  }
}

// Błąd zapisu ustawień (np. tokenu po zgodzie w AsOne) – komunikat zamiast „Czekam na zgodę…” bez końca.
pairBtn.addEventListener("click", () => {
  pair().catch((err) => setStatus(t("settings_save_failed", err.message), false));
});
saveBtn.addEventListener("click", () => {
  save().catch((err) => setStatus(t("settings_save_failed", err.message), false));
});

async function testConnection() {
  // Otwarta część „Zaawansowane” – test z wpisanym adresem i tokenem (zapisanymi przed testem).
  const settings = advanced.open
    ? await save()
    : await chrome.storage.local.get({ bridgeUrl: DEFAULT_BRIDGE_URL, token: "" });
  if (!settings) {
    return;
  }
  const { bridgeUrl, token } = settings;
  setStatus(t("checking_connection"));
  const res = await chrome.runtime.sendMessage({
    type: "testBridge",
    bridgeUrl,
    token,
  });
  if (res?.ok && res.receiver === "asone") {
    setStatus(res.version ? t("connection_works_version", res.version) : t("connection_works"), true);
  } else if (res?.ok) {
    setStatus(t("connection_works"), true);
  } else {
    setStatus(res?.error || t("connection_error"), false);
  }
}

// Błąd zapisu ustawień albo brak odpowiedzi tła – komunikat zamiast „Sprawdzam połączenie…” bez końca.
testBtn.addEventListener("click", () => {
  testConnection().catch((err) => setStatus(t("connection_error_detail", err.message), false));
});

load().catch((err) => setStatus(t("settings_load_failed", err.message), false));
