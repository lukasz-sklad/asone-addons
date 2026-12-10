const DEFAULT_BRIDGE_URL = "http://127.0.0.1:47321";
const MENU_NAME = "asone-send-name";
const MENU_IMAGE = "asone-send-image";
const MAX_IMAGES = 100;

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
      title: 'Wyślij do AsOne — nazwa produktu: "%s"',
      contexts: ["selection"],
    });
    chrome.contextMenus.create({
      id: MENU_IMAGE,
      title: "Wyślij obraz do AsOne",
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
    await chrome.storage.session.remove(key);
    return "";
  }
  return entry.name;
}

async function setRememberedTabName(tabId, name, pageUrl = "") {
  if (!tabId || tabId < 0 || !chrome.storage.session) {
    return;
  }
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

async function ensureOptionalOriginPermission(imageUrl, tabUrl) {
  const targetOrigin = originPatternForUrl(imageUrl);
  if (!targetOrigin) {
    return;
  }
  const pageOrigin = originPatternForUrl(tabUrl);
  if (targetOrigin === pageOrigin) {
    return;
  }
  try {
    const already = await chrome.permissions.contains({ origins: [targetOrigin] });
    if (!already) {
      await chrome.permissions.request({ origins: [targetOrigin] });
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
    chrome.action.setTitle({ title: "Wyślij do AsOne" });
    badgeTimer = null;
  }, 2600);
}

async function callBridge(path, method, payload, overrides = {}) {
  const { bridgeUrl, token } = await getSettings(overrides);
  if (!token) {
    return {
      ok: false,
      missingToken: true,
      error: "Brak tokenu mostka. Wklej go w Opcjach dodatku.",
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
      error: `Brak połączenia z mostkiem (${bridgeUrl}). Sprawdź usługę asone-bridge: ${err.message}`,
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

async function downloadImageViaTabOrWorker(tabId, imageUrl, index) {
  if (String(imageUrl).startsWith("data:")) {
    return {
      filename: filenameFromUrl(imageUrl, index),
      data_base64: imageUrl,
    };
  }

  if (tabId && tabId >= 0) {
    try {
      const injected = await chrome.scripting.executeScript({
        target: { tabId },
        func: async (url) => {
          try {
            const resp = await fetch(url, { credentials: "include" });
            if (!resp.ok) {
              return { ok: false, error: `HTTP ${resp.status}` };
            }
            const buf = await resp.arrayBuffer();
            const bytes = new Uint8Array(buf);
            const chunk = 0x8000;
            let binary = "";
            for (let i = 0; i < bytes.length; i += chunk) {
              binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            return { ok: true, data_base64: btoa(binary) };
          } catch (err) {
            return { ok: false, error: String(err) };
          }
        },
        args: [imageUrl],
      });
      const res = injected?.[0]?.result;
      if (res?.ok && res.data_base64) {
        return {
          filename: filenameFromUrl(imageUrl, index),
          data_base64: res.data_base64,
        };
      }
    } catch {
      // Fallback poniżej dla worker-a (np. gdy kadr/CSP blokuje wykonanie)
    }
  }

  const resp = await fetch(imageUrl, { credentials: "include" });
  if (!resp.ok) {
    throw new Error(`Nie udało się pobrać obrazu (${resp.status}): ${imageUrl}`);
  }
  const buf = await resp.arrayBuffer();
  return {
    filename: filenameFromUrl(imageUrl, index),
    data_base64: arrayBufferToBase64(buf),
  };
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const tabId = tab?.id ?? -1;

  if (info.menuItemId === MENU_NAME) {
    const cleanName = normalizeName(info.selectionText);
    if (!cleanName) {
      return;
    }
    await setRememberedTabName(tabId, cleanName, tab?.url);
    const res = await callBridge("/open", "POST", { name: cleanName });
    if (res.ok) {
      flashBadge("OK", "#1f8f4c", `AsOne: ustawiono „${cleanName}”`);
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
      await ensureOptionalOriginPermission(info.srcUrl, tab?.url);
      const img = await downloadImageViaTabOrWorker(tabId, info.srcUrl, 0);
      const remembered = await getRememberedTabName(tabId, tab?.url);
      const payload = remembered ? { name: remembered, images: [img] } : { images: [img] };
      const res = await callBridge("/open", "POST", payload);
      if (res.ok) {
        flashBadge("OK", "#1f8f4c", "AsOne: wysłano obraz");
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
      if (cleanName) {
        await setRememberedTabName(tabId, cleanName, message.tabUrl);
      }

      const images = Array.isArray(message.images) ? [...message.images] : [];
      const urls = Array.isArray(message.urls) ? message.urls : [];
      if (images.length + urls.length > MAX_IMAGES) {
        throw new Error(`Można wysłać maksymalnie ${MAX_IMAGES} obrazów naraz.`);
      }
      for (let i = 0; i < urls.length; i += 1) {
        const downloaded = await downloadImageViaTabOrWorker(tabId, urls[i], images.length);
        images.push(downloaded);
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
        flashBadge("OK", "#1f8f4c", cleanName ? `AsOne: ${cleanName}` : "AsOne: wysłano");
      } else {
        flashBadge("!", "#c62828", `AsOne: ${res.error}`);
      }
      return res;
    })()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
