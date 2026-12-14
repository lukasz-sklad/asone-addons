// Chrome: service worker, image_variants.js przez importScripts. Firefox: zwykłe skrypty tła – image_variants.js
// ładuje manifest (`background.scripts`) przed tym plikiem.
if (typeof importScripts === "function") {
  importScripts("image_variants.js");
}

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:47321";
const MENU_NAME = "asone-send-name";
const MENU_IMAGE = "asone-send-image";
const MAX_IMAGES = 100;
const MAX_CANDIDATE_BYTES = 64 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12000;
const BATCH_CONCURRENCY = 3;

function normalizeName(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function filenameFromUrl(rawUrl, index) {
  if (String(rawUrl).startsWith("data:")) {
    return `image-${index + 1}`;
  }
  try {
    const parsed = new URL(rawUrl);
    const leaf = parsed.pathname.split("/").filter(Boolean).pop();
    if (leaf) {
      return decodeURIComponent(leaf);
    }
  } catch {
    // ignorujemy nieprawidłowe URL-e
  }
  return `image-${index + 1}`;
}

function ensureMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_NAME,
      title: 'Wyślij do AsOne: "%s"',
      contexts: ["selection"],
    });
    chrome.contextMenus.create({
      id: MENU_IMAGE,
      title: "Otwórz obraz w AsOne",
      contexts: ["image"],
    });
  });
}

chrome.runtime.onInstalled.addListener(ensureMenus);
chrome.runtime.onStartup.addListener(ensureMenus);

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

function normalizePageUrl(rawUrl) {
  if (!rawUrl) {
    return "";
  }
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    return parsed.href;
  } catch {
    return String(rawUrl).split("#")[0];
  }
}

async function getRememberedTabName(tabId, pageUrl = "") {
  if (!tabId || tabId < 0 || !chrome.storage.session) {
    return "";
  }
  const key = `tabName:${tabId}`;
  const res = await chrome.storage.session.get(key);
  const entry = res[key];
  if (!entry || typeof entry !== "object" || typeof entry.name !== "string") {
    return "";
  }
  const normalizedUrl = normalizePageUrl(pageUrl);
  if (normalizedUrl && entry.url !== normalizedUrl) {
    // Nie usuwamy wpisu: mógł go już zapisać nowszy adres tej karty, a ta operacja (np. pobieranie
    // rozpoczęte na poprzedniej stronie) jest starsza. Wpis znika przy zamknięciu karty.
    return "";
  }
  return entry.name;
}

// Kolejność operacji zapamiętujących nazwę: numer nadawany przy starcie operacji, a zapis po
// odpowiedzi mostka tylko wtedy, gdy nowsza operacja tej karty jeszcze niczego nie zapisała.
// Wolniejsze, wcześniej rozpoczęte żądanie nie nadpisze więc nazwy z nowszej strony.
let nameOpCounter = 0;
const lastNameWriteByTab = new Map();

function startNameOp() {
  nameOpCounter += 1;
  return nameOpCounter;
}

async function setRememberedTabName(tabId, name, pageUrl = "", opSeq = Infinity) {
  if (!tabId || tabId < 0 || !chrome.storage.session) {
    return;
  }
  // Sprawdzenie i oznaczenie bez `await` pomiędzy – inne operacje nie wejdą w środek.
  if (opSeq <= (lastNameWriteByTab.get(tabId) ?? 0)) {
    return;
  }
  lastNameWriteByTab.set(tabId, opSeq);
  const key = `tabName:${tabId}`;
  const clean = normalizeName(name);
  if (clean) {
    await chrome.storage.session.set({
      [key]: { name: clean, url: normalizePageUrl(pageUrl) },
    });
  }
}

if (chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    lastNameWriteByTab.delete(tabId);
    chrome.storage.session?.remove(`tabName:${tabId}`);
  });
}

function originPatternForUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.origin}/*`;
    }
  } catch {
    // ignorujemy nieprawidłowe URL-e
  }
  return null;
}

async function ensureOptionalOriginPermissions(urls, tabUrl) {
  const list = Array.isArray(urls) ? urls : [urls];
  const pageOrigin = originPatternForUrl(tabUrl);
  const origins = [];
  const seen = new Set();
  for (const rawUrl of list) {
    const targetOrigin = originPatternForUrl(rawUrl);
    if (targetOrigin && targetOrigin !== pageOrigin && !seen.has(targetOrigin)) {
      seen.add(targetOrigin);
      origins.push(targetOrigin);
    }
  }
  if (origins.length === 0 || !chrome.permissions) {
    return;
  }
  try {
    const already = await chrome.permissions.contains({ origins });
    if (!already) {
      await chrome.permissions.request({ origins });
    }
  } catch {
    // brak zgody lub kontekstu — zostanie próba z karty lub CORS
  }
}

let badgeTimer = null;
function flashBadge(text, color, title) {
  if (badgeTimer) {
    clearTimeout(badgeTimer);
  }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  if (title) {
    chrome.action.setTitle({ title });
  }
  badgeTimer = setTimeout(() => {
    chrome.action.setBadgeText({ text: "" });
    chrome.action.setTitle({ title: "Otwórz w AsOne" });
    badgeTimer = null;
  }, 2600);
}

async function callBridge(path, method, payload, overrides = {}) {
  const { bridgeUrl, token } = await getSettings(overrides);
  if (!token) {
    return {
      ok: false,
      missingToken: true,
      error: "Dodatek nie jest połączony z AsOne – w Opcjach kliknij „Połącz z AsOne”.",
    };
  }
  let response;
  try {
    response = await fetch(`${bridgeUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-AsOne-Token": token,
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
  } catch (err) {
    return {
      ok: false,
      error:
        `Brak połączenia z AsOne (${bridgeUrl}). Włącz w AsOne: Preferencje › Dodatki przeglądarki › ` +
        `„Odbieraj zdjęcia z przeglądarki” (albo uruchom mostek asone-bridge). ${err.message}`,
    };
  }
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      status: response.status,
      // 403: token nie działa (np. dodatek usunięto z listy w AsOne) – okienko otwiera Opcje do połączenia.
      missingToken: response.status === 403,
      error: data.error || `Błąd HTTP ${response.status}`,
    };
  }
  return data;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64) {
  const commaIdx = base64.indexOf(",");
  const clean = commaIdx >= 0 && base64.slice(0, commaIdx).includes(";base64")
    ? base64.slice(commaIdx + 1)
    : base64;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const FORMAT_TO_MIME = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
  bmp: "image/bmp",
  tiff: "image/tiff",
};

async function measureWithImageBitmap(bytes, format) {
  if (typeof createImageBitmap !== "function") {
    return { width: 0, height: 0 };
  }
  let bitmap = null;
  try {
    const mime = FORMAT_TO_MIME[format] || "application/octet-stream";
    bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
    return {
      width: Number(bitmap.width) || 0,
      height: Number(bitmap.height) || 0,
    };
  } catch {
    return { width: 0, height: 0 };
  } finally {
    if (bitmap && typeof bitmap.close === "function") {
      bitmap.close();
    }
  }
}

async function fetchUrlInWorker(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, { credentials: "include", signal: controller.signal });
    if (!resp.ok) {
      return null;
    }
    // Bez odrzucania po Content-Type: serwery podają czasem text/plain dla PNG/JPEG. O tym, czy to
    // obraz, decyduje sygnatura bajtów (parseImageInfo), a limit rozmiaru zostaje.
    const declaredLen = Number(resp.headers.get("content-length") || 0);
    if (declaredLen > MAX_CANDIDATE_BYTES) {
      return null;
    }
    const buf = await resp.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_CANDIDATE_BYTES) {
      return null;
    }
    const bytes = new Uint8Array(buf);
    const info = globalThis.AsOneImageVariants.parseImageInfo(bytes);
    if (!info) {
      return null;
    }
    return { bytes, info };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCandidatesViaTabOrWorker(tabId, candidateUrls) {
  const tabResults = new Map();
  if (tabId && tabId >= 0 && candidateUrls.length > 0) {
    try {
      const injected = await chrome.scripting.executeScript({
        target: { tabId },
        func: async (urls, maxBytes, timeoutMs) => {
          const toBase64 = (buf) => {
            const bytes = new Uint8Array(buf);
            const chunk = 0x8000;
            let binary = "";
            for (let i = 0; i < bytes.length; i += chunk) {
              binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            return btoa(binary);
          };

          return Promise.all(
            urls.map(async (url) => {
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), timeoutMs);
              try {
                const resp = await fetch(url, { credentials: "include", signal: controller.signal });
                if (!resp.ok) {
                  return { url, ok: false };
                }
                // Bez sprawdzania Content-Type – obraz rozpoznaje sygnatura bajtów w workerze.
                const declaredLen = Number(resp.headers.get("content-length") || 0);
                if (declaredLen > maxBytes) {
                  return { url, ok: false };
                }
                const buf = await resp.arrayBuffer();
                if (buf.byteLength === 0 || buf.byteLength > maxBytes) {
                  return { url, ok: false };
                }
                return { url, ok: true, data_base64: toBase64(buf) };
              } catch {
                return { url, ok: false };
              } finally {
                clearTimeout(timer);
              }
            })
          );
        },
        args: [candidateUrls, MAX_CANDIDATE_BYTES, FETCH_TIMEOUT_MS],
      });
      const rows = injected?.[0]?.result;
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.url && row.ok && row.data_base64) {
            tabResults.set(row.url, row.data_base64);
          }
        }
      }
    } catch {
      // Fallback poniżej dla worker-a (np. gdy kadr/CSP blokuje wykonanie)
    }
  }

  const measured = await Promise.all(
    candidateUrls.map(async (url, priority) => {
      const fromTabBase64 = tabResults.get(url);
      if (fromTabBase64) {
        try {
          const bytes = base64ToUint8Array(fromTabBase64);
          if (bytes.length > 0 && bytes.length <= MAX_CANDIDATE_BYTES) {
            let info = globalThis.AsOneImageVariants.parseImageInfo(bytes);
            if (info) {
              if (info.width === 0 || info.height === 0) {
                const fallbackDims = await measureWithImageBitmap(bytes, info.format);
                info = { ...info, ...fallbackDims };
              }
              return {
                url,
                width: info.width,
                height: info.height,
                byteLength: bytes.length,
                priority,
                data_base64: fromTabBase64,
              };
            }
          }
        } catch {
          // Próbujemy poniżej z worker-a
        }
      }

      const workerRes = await fetchUrlInWorker(url);
      if (!workerRes) {
        return null;
      }
      const { bytes } = workerRes;
      let { info } = workerRes;
      if (info.width === 0 || info.height === 0) {
        const fallbackDims = await measureWithImageBitmap(bytes, info.format);
        info = { ...info, ...fallbackDims };
      }
      return {
        url,
        width: info.width,
        height: info.height,
        byteLength: bytes.length,
        priority,
        data_base64: arrayBufferToBase64(bytes.buffer),
      };
    })
  );

  return measured.filter(Boolean);
}

async function downloadBestImageVariant(tabId, imageUrl, extraVariants, index) {
  if (String(imageUrl).startsWith("data:")) {
    return {
      filename: filenameFromUrl(imageUrl, index),
      data_base64: imageUrl,
      chosenUrl: imageUrl,
      width: 0,
      height: 0,
      upgraded: false,
    };
  }

  const helper = globalThis.AsOneImageVariants;
  const candidateUrls = helper
    ? helper.buildCandidateUrls(imageUrl, extraVariants)
    : [imageUrl];

  const validCandidates = await fetchCandidatesViaTabOrWorker(tabId, candidateUrls);
  const winner = helper ? helper.pickBestCandidate(validCandidates) : validCandidates[0];
  if (!winner) {
    throw new Error(`Nie udało się pobrać obrazu: ${imageUrl}`);
  }

  return {
    filename: filenameFromUrl(winner.url, index),
    data_base64: winner.data_base64,
    chosenUrl: winner.url,
    width: winner.width,
    height: winner.height,
    upgraded: winner.url !== imageUrl,
  };
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex;
        nextIndex += 1;
        results[idx] = await fn(items[idx], idx);
      }
    })
  );
  return results;
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const tabId = tab?.id ?? -1;

  if (info.menuItemId === MENU_NAME) {
    const cleanName = normalizeName(info.selectionText);
    if (!cleanName) {
      return;
    }
    const opSeq = startNameOp();
    const res = await callBridge("/open", "POST", { name: cleanName });
    if (res.ok) {
      // Zapamiętujemy dopiero nazwę przyjętą przez mostek – odrzucona nie trafi do kolejnego obrazu.
      await setRememberedTabName(tabId, cleanName, tab?.url, opSeq);
      // Mostek potwierdza przekazanie nazwy do AsOne, nie jej ustawienie w edytorze.
      flashBadge("OK", "#1f8f4c", `AsOne: wysłano nazwę „${cleanName}”`);
    } else {
      flashBadge("!", "#c62828", `AsOne: ${res.error}`);
      if (res.missingToken) {
        chrome.runtime.openOptionsPage();
      }
    }
    return;
  }

  if (info.menuItemId === MENU_IMAGE && info.srcUrl) {
    try {
      const helper = globalThis.AsOneImageVariants;
      const candidates = helper ? helper.buildCandidateUrls(info.srcUrl) : [info.srcUrl];
      await ensureOptionalOriginPermissions(candidates, tab?.url);
      const img = await downloadBestImageVariant(tabId, info.srcUrl, [], 0);
      const remembered = await getRememberedTabName(tabId, tab?.url);
      const payloadImage = { filename: img.filename, data_base64: img.data_base64 };
      const payload = remembered ? { name: remembered, images: [payloadImage] } : { images: [payloadImage] };
      const res = await callBridge("/open", "POST", payload);
      if (res.ok) {
        const dimsInfo = img.width && img.height ? ` (${img.width}×${img.height})` : "";
        flashBadge("OK", "#1f8f4c", `AsOne: wysłano obraz${dimsInfo}`);
      } else {
        flashBadge("!", "#c62828", `AsOne: ${res.error}`);
        if (res.missingToken) {
          chrome.runtime.openOptionsPage();
        }
      }
    } catch (err) {
      flashBadge("!", "#c62828", `AsOne: ${err.message}`);
    }
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") {
    return false;
  }

  if (message.type === "testBridge") {
    callBridge("/health", "GET", null, {
      bridgeUrl: message.bridgeUrl,
      token: message.token,
    }).then(sendResponse);
    return true;
  }

  if (message.type === "getTabName") {
    getRememberedTabName(message.tabId, message.tabUrl).then((name) => sendResponse({ name }));
    return true;
  }

  if (message.type === "sendToAsOne") {
    (async () => {
      const cleanName = normalizeName(message.name);
      const tabId = message.tabId ?? -1;
      const opSeq = cleanName ? startNameOp() : 0;

      const images = Array.isArray(message.images) ? [...message.images] : [];
      const rawItems = Array.isArray(message.items)
        ? message.items
            .filter((item) => item && typeof item.url === "string" && item.url)
            .map((item) => ({
              url: item.url,
              variants: Array.isArray(item.variants) ? item.variants : [],
            }))
        : (Array.isArray(message.urls) ? message.urls : []).map((url) => ({
            url,
            variants: [],
          }));

      if (images.length + rawItems.length > MAX_IMAGES) {
        throw new Error(`Można wysłać maksymalnie ${MAX_IMAGES} obrazów naraz.`);
      }

      // Zdjęcie, którego nie da się pobrać (żaden kandydat nie jest obrazem), nie zatrzymuje pozostałych –
      // idą do AsOne, a odpowiedź podaje, ile pominięto. Gdy nie udało się żadne – błąd jak dotąd.
      const downloaded = await mapWithConcurrency(rawItems, BATCH_CONCURRENCY, (item, idx) =>
        downloadBestImageVariant(tabId, item.url, item.variants, images.length + idx).catch(() => null)
      );
      const failedUrls = rawItems.filter((_, idx) => !downloaded[idx]).map((item) => item.url);
      const failedCount = failedUrls.length;
      if (rawItems.length > 0 && failedCount === rawItems.length && images.length === 0) {
        throw new Error(
          rawItems.length === 1
            ? `Nie udało się pobrać obrazu: ${rawItems[0].url}`
            : `Nie udało się pobrać żadnego z wybranych obrazów (${rawItems.length}).`
        );
      }

      let upgradedCount = 0;
      const seenChosenUrls = new Set();
      for (const item of downloaded) {
        if (!item) {
          continue;
        }
        if (item.chosenUrl && seenChosenUrls.has(item.chosenUrl)) {
          continue;
        }
        if (item.chosenUrl) {
          seenChosenUrls.add(item.chosenUrl);
        }
        if (item.upgraded) {
          upgradedCount += 1;
        }
        images.push({
          filename: item.filename,
          data_base64: item.data_base64,
        });
      }

      const payload = {};
      if (cleanName) {
        payload.name = cleanName;
      }
      if (images.length > 0) {
        payload.images = images;
      }
      const res = await callBridge("/open", "POST", payload);
      if (res.ok) {
        if (cleanName) {
          await setRememberedTabName(tabId, cleanName, message.tabUrl, opSeq);
        }
        flashBadge("OK", "#1f8f4c", cleanName ? `AsOne: wysłano „${cleanName}”` : "AsOne: wysłano");
      } else {
        flashBadge("!", "#c62828", `AsOne: ${res.error}`);
      }
      return { ...res, upgradedCount, failedCount, failedUrls };
    })()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
