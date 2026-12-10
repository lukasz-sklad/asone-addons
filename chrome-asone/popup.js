const MIN_DEFAULT_SIDE = 150;

const nameInput = document.getElementById("product-name");
const clearNameBtn = document.getElementById("clear-name");
const sendNameOnlyBtn = document.getElementById("send-name-only");
const showSmallChk = document.getElementById("show-small");
const selectAllBtn = document.getElementById("select-all");
const selectNoneBtn = document.getElementById("select-none");
const galleryEl = document.getElementById("gallery");
const statusEl = document.getElementById("status");
const sendSelectedBtn = document.getElementById("send-selected");
const openOptionsBtn = document.getElementById("open-options");

let currentTabId = -1;
let allImages = [];
const selectedUrls = new Set();

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind ? `status ${kind}` : "status";
}

function visibleImages() {
  if (showSmallChk.checked) {
    return allImages;
  }
  return allImages.filter((img) => img.width === 0 && img.height === 0 || Math.max(img.width, img.height) >= MIN_DEFAULT_SIDE);
}

function updateSendButton() {
  const count = Array.from(selectedUrls).filter((u) => visibleImages().some((v) => v.url === u)).length;
  sendSelectedBtn.textContent = `Wyślij zaznaczone (${count}) do AsOne`;
  sendSelectedBtn.disabled = count === 0;
}

function renderGallery() {
  galleryEl.innerHTML = "";
  const list = visibleImages();
  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-msg";
    empty.textContent = allImages.length > 0
      ? "Brak dużych obrazów. Zaznacz „Pokaż małe (< 150 px)”."
      : "Nie znaleziono obrazów na tej karcie.";
    galleryEl.appendChild(empty);
    updateSendButton();
    return;
  }

  for (const item of list) {
    const card = document.createElement("label");
    card.className = selectedUrls.has(item.url) ? "card selected" : "card";

    const thumb = document.createElement("img");
    thumb.src = item.url;
    thumb.loading = "lazy";
    thumb.alt = "";

    const meta = document.createElement("div");
    meta.className = "card-meta";

    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = selectedUrls.has(item.url);
    chk.addEventListener("change", () => {
      if (chk.checked) {
        selectedUrls.add(item.url);
        card.classList.add("selected");
      } else {
        selectedUrls.delete(item.url);
        card.classList.remove("selected");
      }
      updateSendButton();
    });

    const dims = document.createElement("span");
    dims.textContent = item.width && item.height ? `${item.width}×${item.height}` : item.source;

    meta.appendChild(dims);
    meta.appendChild(chk);
    card.appendChild(thumb);
    card.appendChild(meta);
    galleryEl.appendChild(card);
  }
  updateSendButton();
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    setStatus("Brak aktywnej karty.", "err");
    return;
  }
  currentTabId = tab.id;

  const remembered = await chrome.runtime.sendMessage({ type: "getTabName", tabId: currentTabId });
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: currentTabId },
      files: ["content.js"],
    });
    const data = results?.[0]?.result;
    if (data) {
      nameInput.value = remembered?.name || data.suggestedName || "";
      allImages = Array.isArray(data.images) ? data.images : [];
      for (const img of allImages) {
        if (Math.max(img.width, img.height) >= MIN_DEFAULT_SIDE) {
          selectedUrls.add(img.url);
        }
      }
    }
  } catch (err) {
    nameInput.value = remembered?.name || tab.title || "";
    setStatus(`Nie można przeskanować tej strony: ${err.message}`, "err");
  }
  renderGallery();
}

openOptionsBtn.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

clearNameBtn.addEventListener("click", () => {
  nameInput.value = "";
  nameInput.focus();
});

showSmallChk.addEventListener("change", renderGallery);

selectAllBtn.addEventListener("click", () => {
  for (const item of visibleImages()) {
    selectedUrls.add(item.url);
  }
  renderGallery();
});

selectNoneBtn.addEventListener("click", () => {
  selectedUrls.clear();
  renderGallery();
});

sendNameOnlyBtn.addEventListener("click", async () => {
  const name = nameInput.value.trim();
  if (!name) {
    setStatus("Wpisz najpierw nazwę produktu.", "err");
    return;
  }
  setStatus("Wysyłam nazwę do AsOne…");
  const res = await chrome.runtime.sendMessage({
    type: "sendToAsOne",
    tabId: currentTabId,
    name,
    urls: [],
  });
  if (res?.ok) {
    setStatus(`Wysłano nazwę: „${res.name || name}”`, "ok");
  } else {
    setStatus(res?.error || "Błąd połączenia z mostkiem.", "err");
    if (res?.missingToken) {
      chrome.runtime.openOptionsPage();
    }
  }
});

sendSelectedBtn.addEventListener("click", async () => {
  const urls = visibleImages()
    .map((v) => v.url)
    .filter((u) => selectedUrls.has(u));
  if (urls.length === 0) {
    return;
  }
  sendSelectedBtn.disabled = true;
  setStatus(`Pobieram i wysyłam (${urls.length}) do AsOne…`);
  const res = await chrome.runtime.sendMessage({
    type: "sendToAsOne",
    tabId: currentTabId,
    name: nameInput.value.trim(),
    urls,
  });
  if (res?.ok) {
    setStatus(`Otworzono w AsOne: ${res.count} zdj.`, "ok");
  } else {
    setStatus(res?.error || "Nie udało się wysłać obrazów.", "err");
    if (res?.missingToken) {
      chrome.runtime.openOptionsPage();
    }
  }
  updateSendButton();
});

init();
