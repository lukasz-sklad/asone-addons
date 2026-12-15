// Wywołanie AsOne (albo mostka asone-bridge) z tła dodatku: adres i token z ustawień, nagłówek X-AsOne-Token
// i jednolita odpowiedź `{ ok, error?, missingToken? }`. Opcje biorą stąd adres domyślny i sprawdzenie adresu.
// Wspólne dla dodatku przeglądarki (chrome-asone/) i Thunderbirda (thunderbird-asone/) – kopie muszą być
// identyczne (tools/wspolne.sh).

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:47321";

// Adres AsOne tylko na tym komputerze. AsOne nasłuchuje wyłącznie na 127.0.0.1 i przyjmuje tylko adresy 127.0.0.1
// i localhost, mostek asone-bridge też nasłuchuje tylko na 127.0.0.1. Pod inny adres (np. wpisany przez pomyłkę)
// token, zdjęcia i nazwy szłyby przez sieć, bez szyfrowania – dodatek ich tam nie wysyła. Port dowolny.
const LOCAL_BRIDGE_HOSTS = new Set(["127.0.0.1", "localhost"]);

// Adres AsOne na tym komputerze jako sam `http://host:port` (zapytania dostają ścieżkę do niego), inny – null.
// Bez loginu, ścieżki, parametrów i fragmentu; pusty `?` albo `#` na końcu nic nie znaczy i znika.
function localBridgeUrl(value) {
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    return null;
  }
  const local =
    url.protocol === "http:" &&
    LOCAL_BRIDGE_HOSTS.has(url.hostname) &&
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash;
  return local ? url.origin : null;
}

function isLocalBridgeUrl(value) {
  return localBridgeUrl(value) !== null;
}

function localBridgeUrlError(value) {
  return (
    "Adres AsOne musi wskazywać ten komputer: http://127.0.0.1:<port> albo http://localhost:<port> " +
    `(jest: ${value}). Popraw go w Opcjach, w części „Zaawansowane”.`
  );
}

// Najdłuższe czekanie na AsOne: wysłanie zgłoszenia i odczyt odpowiedzi. Zgłoszenie do 128 MiB na tym komputerze
// trwa sekundy – limit tylko kończy zawieszone połączenie, żeby wysyłka skończyła się błędem, a nie czekała bez końca.
const BRIDGE_TIMEOUT_MS = 120000;

async function getSettings(overrides = {}) {
  const stored = await chrome.storage.local.get({
    bridgeUrl: DEFAULT_BRIDGE_URL,
    token: "",
  });
  const bridgeUrl = String(overrides.bridgeUrl || stored.bridgeUrl || DEFAULT_BRIDGE_URL)
    .trim()
    .replace(/\/+$/, "");
  const token = String(overrides.token ?? stored.token ?? "").trim();
  return { bridgeUrl, token };
}

async function callBridge(path, method, payload, overrides = {}) {
  const settings = await getSettings(overrides);
  const bridgeUrl = localBridgeUrl(settings.bridgeUrl);
  if (!bridgeUrl) {
    return { ok: false, error: localBridgeUrlError(settings.bridgeUrl) };
  }
  const { token } = settings;
  if (!token) {
    return {
      ok: false,
      missingToken: true,
      error: "Dodatek nie jest połączony z AsOne – w Opcjach kliknij „Połącz z AsOne”.",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS);
  const timedOut = () => ({
    ok: false,
    error: `AsOne nie odpowiedział w ciągu ${BRIDGE_TIMEOUT_MS / 1000} s (${bridgeUrl}).`,
  });
  let response;
  let data = {};
  try {
    try {
      response = await fetch(`${bridgeUrl}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-AsOne-Token": token,
        },
        body: payload ? JSON.stringify(payload) : undefined,
        // AsOne i mostek nie przekierowują. Przekierowanie (np. od innego programu na tym porcie) zabrałoby token
        // pod inny adres – zapytanie kończy się wtedy błędem.
        redirect: "error",
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        return timedOut();
      }
      return {
        ok: false,
        error:
          `Brak połączenia z AsOne (${bridgeUrl}). Włącz w AsOne: Preferencje › Dodatki przeglądarki › ` +
          `„Odbieraj zdjęcia z przeglądarki” (albo uruchom mostek asone-bridge). ${err.message}`,
      };
    }
    try {
      data = await response.json();
    } catch {
      if (controller.signal.aborted) {
        return timedOut();
      }
      data = {};
    }
  } finally {
    clearTimeout(timer);
  }
  // Treść `null` albo inna niż obiekt – jak odpowiedź bez JSON.
  if (!data || typeof data !== "object") {
    data = {};
  }
  // Sukces tylko z `"ok": true` – tak odpowiadają AsOne i asone-bridge. Inna odpowiedź 2xx to błąd z opisem.
  if (!response.ok || data.ok !== true) {
    return {
      ok: false,
      status: response.status,
      // 403: token nie działa (np. dodatek usunięto z listy w AsOne) – okienko otwiera Opcje do połączenia.
      missingToken: response.status === 403,
      error: data.error || (response.ok ? "Nieoczekiwana odpowiedź AsOne." : `Błąd HTTP ${response.status}`),
    };
  }
  return data;
}
