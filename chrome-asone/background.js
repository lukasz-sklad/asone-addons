// Chrome: service worker, bridge_client.js, image_variants.js, permissions.js i sent.js przez importScripts. Firefox:
// zwykłe skrypty tła – wszystkie ładuje manifest (`background.scripts`) przed tym plikiem.
if (typeof importScripts === "function") {
  importScripts("bridge_client.js", "image_variants.js", "permissions.js", "sent.js");
}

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
// Karty zamknięte w tej sesji: późna odpowiedź AsOne (wysyłka trwała przy zamykaniu) nie odtwarza ich wpisów
// usuniętych w `onRemoved`. Numery kart nie wracają w tej samej sesji przeglądarki.
const closedTabs = new Set();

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
  if (clean && !closedTabs.has(tabId)) {
    await chrome.storage.session.set({
      [key]: { name: clean, url: normalizePageUrl(pageUrl) },
    });
  }
}

// Zdjęcia wysłane z karty (adresy kafelków okienka) – okienko pokazuje przy nich ptaszek. Zapisy jednej karty idą po
// kolei: dwie wysyłki naraz nie zgubią sobie nawzajem adresów.
const sentWrites = new Map();

function rememberSentUrls(tabId, pageUrl, urls) {
  if (!tabId || tabId < 0 || !chrome.storage.session || urls.length === 0 || closedTabs.has(tabId)) {
    return Promise.resolve();
  }
  const key = `sentUrls:${tabId}`;
  const write = (sentWrites.get(tabId) || Promise.resolve())
    .then(async () => {
      const entry = (await chrome.storage.session.get(key))[key];
      // Sprawdzenie tuż przed zapisem (bez `await` pomiędzy): karta zamknięta w trakcie – wpisu już nie ma.
      if (closedTabs.has(tabId)) {
        return;
      }
      await chrome.storage.session.set({ [key]: globalThis.AsOneSent.addSent(entry, normalizePageUrl(pageUrl), urls) });
    })
    .catch(() => {
      // Bez zapamiętania okienko po prostu nie pokaże ptaszków.
    });
  sentWrites.set(tabId, write);
  write.then(() => {
    if (sentWrites.get(tabId) === write) {
      sentWrites.delete(tabId);
    }
  });
  return write;
}

async function getSentUrls(tabId, pageUrl) {
  if (!tabId || tabId < 0 || !chrome.storage.session) {
    return [];
  }
  const key = `sentUrls:${tabId}`;
  const entry = (await chrome.storage.session.get(key))[key];
  return globalThis.AsOneSent.sentOnPage(entry, normalizePageUrl(pageUrl));
}

if (chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    closedTabs.add(tabId);
    lastNameWriteByTab.delete(tabId);
    chrome.storage.session?.remove([`tabName:${tabId}`, `sentUrls:${tabId}`]);
  });
}

function ensureOptionalOriginPermissions(urls, tabUrl) {
  return globalThis.AsOnePermissions.requestOrigins(chrome.permissions, urls, tabUrl);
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
          // Przez FileReader, nie przez bajty z `arrayBuffer()`: w Firefoksie skrypt w karcie nie może wołać metod
          // tablicy bajtów z odpowiedzi (`Permission denied to access property "constructor"`).
          const toBase64 = (blob) =>
            new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const dataUrl = String(reader.result);
                resolve(dataUrl.slice(dataUrl.indexOf(",") + 1));
              };
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            });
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
                const blob = await resp.blob();
                if (blob.size === 0 || blob.size > maxBytes) {
                  return { url, ok: false };
                }
                return { url, ok: true, data_base64: await toBase64(blob) };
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
        await rememberSentUrls(tabId, tab?.url, [info.srcUrl]);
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

// Strona samego dodatku (okienko, Opcje), a nie skrypt wstrzyknięty do strony – ten ma adres strony.
function fromExtensionPage(sender) {
  return typeof sender?.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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

  if (message.type === "getSentUrls") {
    // Lista zdjęć wysłanych z dowolnej karty – tylko dla stron dodatku.
    if (!fromExtensionPage(sender)) {
      sendResponse({ urls: [] });
      return false;
    }
    getSentUrls(message.tabId, message.tabUrl)
      .then((urls) => sendResponse({ urls }))
      .catch(() => sendResponse({ urls: [] }));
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
        const failed = new Set(failedUrls);
        await rememberSentUrls(
          tabId,
          message.tabUrl,
          rawItems.map((item) => item.url).filter((url) => !failed.has(url))
        );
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
