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
let currentTabUrl = "";
let allImages = [];
// Galeria produktu (gallery.js) i pozostałe obrazy strony – gdy galerii nie ma, wszystko jest w allImages.
let galleryImages = [];
let otherImages = [];
let othersOpen = false;
const selectedUrls = new Set();
// Zdjęcia już wysłane do AsOne z tej strony (zapamiętane w tle do zamknięcia karty): ptaszek na kafelku, domyślnie
// niezaznaczone. „Wszystkie” zaznacza także je. Porównanie po kluczu zdjęcia (`canonicalImageKey`) dla wszystkich
// wariantów kafelka – z menu obrazu przychodzi adres z elementu strony, a kafelek może mieć inny wariant.
const sentKeys = new Set();
const imageKey = (url) => globalThis.AsOneImageVariants?.canonicalImageKey(url) ?? url;

function isSent(item) {
  return [item.url, ...(Array.isArray(item.variants) ? item.variants : [])].some((url) => sentKeys.has(imageKey(url)));
}
const MAX_IMAGES = 100;

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind ? `status ${kind}` : "status";
}

function withoutSmall(list) {
  if (showSmallChk.checked) {
    return list;
  }
  // Mała miniatura nie ukrywa grupy, w której jest wariant o nieznanych wymiarach (np. pełny obraz
  // z data-zoom-image) – rozmiar tego wariantu poznamy dopiero przy pobieraniu.
  return list.filter(
    (img) =>
      img.hasUnmeasured ||
      (img.width === 0 && img.height === 0) ||
      Math.max(img.width, img.height) >= MIN_DEFAULT_SIDE
  );
}

/** Obrazy, które można wysłać: cała galeria (także małe miniatury) i pozostałe obrazy według filtra rozmiaru. */
function visibleImages() {
  if (galleryImages.length > 0) {
    return [...galleryImages, ...withoutSmall(otherImages)];
  }
  return withoutSmall(allImages);
}

function updateSendButton() {
  const count = Array.from(selectedUrls).filter((u) => visibleImages().some((v) => v.url === u)).length;
  sendSelectedBtn.textContent = `Otwórz zaznaczone (${count}) w AsOne`;
  sendSelectedBtn.disabled = count === 0;
}

function renderGallery() {
  galleryEl.innerHTML = "";
  if (galleryImages.length > 0) {
    renderProductGallery();
    updateSendButton();
    return;
  }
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
    galleryEl.appendChild(renderCard(item));
  }
  updateSendButton();
}

/** Galeria produktu u góry, pozostałe obrazy strony niżej – zwinięte, rozwijane przyciskiem. */
function renderProductGallery() {
  const title = document.createElement("div");
  title.className = "section-title";
  title.textContent = `Zdjęcia produktu (${galleryImages.length})`;
  galleryEl.appendChild(title);
  for (const item of galleryImages) {
    galleryEl.appendChild(renderCard(item));
  }

  const others = withoutSmall(otherImages);
  if (others.length === 0) {
    return;
  }
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "section-toggle";
  toggle.textContent = `${othersOpen ? "▾" : "▸"} Inne obrazy na stronie (${others.length})`;
  toggle.setAttribute("aria-expanded", String(othersOpen));
  toggle.addEventListener("click", () => {
    othersOpen = !othersOpen;
    renderGallery();
  });
  galleryEl.appendChild(toggle);
  if (othersOpen) {
    for (const item of others) {
      galleryEl.appendChild(renderCard(item));
    }
  }
}

function renderCard(item) {
  const card = document.createElement("label");
  card.className = selectedUrls.has(item.url) ? "card selected" : "card";

  const thumb = document.createElement("img");
  thumb.src = item.url;
  thumb.loading = "lazy";
  thumb.alt = "";
  card.appendChild(thumb);
  if (isSent(item)) {
    card.classList.add("sent");
    const mark = document.createElement("span");
    mark.className = "sent-mark";
    mark.textContent = "✓";
    mark.title = "Już wysłane do AsOne";
    mark.setAttribute("aria-label", "Już wysłane do AsOne");
    card.appendChild(mark);
  }

  const meta = document.createElement("div");
  meta.className = "card-meta";

  const chk = document.createElement("input");
  chk.type = "checkbox";
  chk.checked = selectedUrls.has(item.url);
  chk.addEventListener("change", () => {
    if (chk.checked) {
      if (selectedUrls.size >= MAX_IMAGES) {
        chk.checked = false;
        setStatus(`Możesz zaznaczyć maksymalnie ${MAX_IMAGES} obrazów naraz.`, "err");
        return;
      }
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
  card.appendChild(meta);
  return card;
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    setStatus("Brak aktywnej karty.", "err");
    return;
  }
  currentTabId = tab.id;
  currentTabUrl = tab.url || "";

  let remembered = await chrome.runtime.sendMessage({
    type: "getTabName",
    tabId: currentTabId,
    tabUrl: currentTabUrl,
  });
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: currentTabId },
      files: ["image_variants.js", "gallery.js", "content.js"],
    });
    const data = results?.[0]?.result;
    if (data) {
      // Nazwa, ptaszki i zapis wysyłki dla strony, którą naprawdę przeskanowano: sklep mógł zmienić produkt (i adres)
      // bez przeładowania, zanim okienko się otworzyło.
      if (typeof data.pageUrl === "string" && data.pageUrl && data.pageUrl !== currentTabUrl) {
        currentTabUrl = data.pageUrl;
        remembered = await chrome.runtime
          .sendMessage({ type: "getTabName", tabId: currentTabId, tabUrl: currentTabUrl })
          .catch(() => null);
      }
      const sent = await chrome.runtime
        .sendMessage({ type: "getSentUrls", tabId: currentTabId, tabUrl: currentTabUrl })
        .catch(() => null);
      for (const url of Array.isArray(sent?.urls) ? sent.urls : []) {
        sentKeys.add(imageKey(url));
      }
      nameInput.value = remembered?.name || data.suggestedName || "";
      allImages = Array.isArray(data.images) ? data.images : [];
      galleryImages = Array.isArray(data.gallery) ? data.gallery : [];
      if (galleryImages.length > 0) {
        // Pozostałe obrazy: bez tych, które są już w galerii (pod dowolnym wariantem adresu). Ich adresy
        // przechodzą do wariantów zdjęcia galerii – mostek sprawdzi także je (np. większą wersję z og:image).
        const keyOf = (url) => globalThis.AsOneImageVariants?.canonicalImageKey(url) ?? url;
        const byKey = new Map();
        for (const item of galleryImages) {
          item.variants = Array.isArray(item.variants) ? item.variants : [];
          for (const url of [item.url, ...item.variants]) byKey.set(keyOf(url), item);
        }
        otherImages = [];
        for (const img of allImages) {
          const urls = [img.url, ...(img.variants || [])];
          const match = urls.map((u) => byKey.get(keyOf(u))).find(Boolean);
          if (!match) {
            otherImages.push(img);
            continue;
          }
          for (const url of urls) {
            if (url !== match.url && !match.variants.includes(url)) match.variants.push(url);
          }
        }
        for (const img of galleryImages) {
          if (selectedUrls.size >= MAX_IMAGES) {
            break;
          }
          if (!isSent(img)) {
            selectedUrls.add(img.url);
          }
        }
      } else {
        for (const img of allImages) {
          if (selectedUrls.size >= MAX_IMAGES) {
            break;
          }
          if (Math.max(img.width, img.height) >= MIN_DEFAULT_SIDE && !isSent(img)) {
            selectedUrls.add(img.url);
          }
        }
      }
      const sentShown = visibleImages().filter(isSent).length;
      if (sentShown > 0) {
        setStatus(`✓ Już wysłane do AsOne z tej strony: ${sentShown} (odznaczone).`);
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
  let clipped = false;
  // Przy galerii: zaznacza galerię, a pozostałe obrazy tylko wtedy, gdy są rozwinięte (widoczne).
  const shown = galleryImages.length > 0 && !othersOpen ? galleryImages : visibleImages();
  for (const item of shown) {
    if (selectedUrls.size >= MAX_IMAGES) {
      clipped = true;
      break;
    }
    selectedUrls.add(item.url);
  }
  renderGallery();
  if (clipped) {
    setStatus(`Zaznaczono pierwsze ${MAX_IMAGES} obrazów (limit jednego wysłania).`, "err");
  }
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
    tabUrl: currentTabUrl,
    name,
    urls: [],
  });
  if (res?.ok) {
    setStatus(`Wysłano nazwę: „${res.name || name}”`, "ok");
  } else {
    setStatus(res?.error || "Błąd połączenia z AsOne.", "err");
    if (res?.missingToken) {
      chrome.runtime.openOptionsPage();
    }
  }
});

function requestCrossOriginPermissions(urls) {
  return globalThis.AsOnePermissions.requestOrigins(chrome.permissions, urls, currentTabUrl);
}

sendSelectedBtn.addEventListener("click", async () => {
  const selectedItems = visibleImages().filter((v) => selectedUrls.has(v.url));
  if (selectedItems.length === 0) {
    return;
  }
  if (selectedItems.length > MAX_IMAGES) {
    setStatus(`Można wysłać maksymalnie ${MAX_IMAGES} obrazów naraz.`, "err");
    return;
  }
  sendSelectedBtn.disabled = true;

  const permissionUrls = [];
  for (const item of selectedItems) {
    permissionUrls.push(item.url);
    if (globalThis.AsOneImageVariants) {
      permissionUrls.push(
        ...globalThis.AsOneImageVariants.buildCandidateUrls(item.url, item.variants || [])
      );
    }
  }
  await requestCrossOriginPermissions(permissionUrls);

  setStatus(`Szukam największych wersji i wysyłam (${selectedItems.length}) do AsOne…`);
  const res = await chrome.runtime.sendMessage({
    type: "sendToAsOne",
    tabId: currentTabId,
    tabUrl: currentTabUrl,
    name: nameInput.value.trim(),
    items: selectedItems.map((v) => ({
      url: v.url,
      variants: Array.isArray(v.variants) ? v.variants : [],
    })),
  });
  if (res?.ok) {
    const suffix = res.upgradedCount > 0 ? " (wybrano większe wersje)" : "";
    // Mostek potwierdza zapis plików i uruchomienie AsOne, nie zakończony import w edytorze.
    // Przy wysyłce częściowej odznaczamy zdjęcia z tej wysyłki, które doszły – ponowienie nie wyśle ich
    // drugi raz. Reszta zaznaczenia (także zmiany zrobione w trakcie wysyłki) zostaje bez zmian.
    // Zdjęcia, które doszły, dostają ptaszek.
    const failedUrls = Array.isArray(res.failedUrls) ? res.failedUrls : [];
    const failed = new Set(failedUrls);
    for (const item of selectedItems) {
      if (!failed.has(item.url)) {
        sentKeys.add(imageKey(item.url));
        if (failedUrls.length > 0) {
          selectedUrls.delete(item.url);
        }
      }
    }
    renderGallery();
    const allStillSelected = failedUrls.every((url) => selectedUrls.has(url));
    const skipped =
      failedUrls.length > 0
        ? `; nie udało się pobrać: ${failedUrls.length}${allStillSelected ? " (zostały zaznaczone)" : ""}`
        : "";
    // AsOne nie zapisuje drugi raz zdjęcia, które już ma w folderze produktu (`duplicates`, od wersji z tym polem).
    const duplicates = Number(res.duplicates) > 0 ? `; już były w AsOne: ${res.duplicates}` : "";
    setStatus(
      `Wysłano do AsOne: ${res.count} zdj.${suffix}${duplicates}${skipped}`,
      failedUrls.length > 0 ? "err" : "ok"
    );
  } else {
    setStatus(res?.error || "Nie udało się wysłać obrazów.", "err");
    if (res?.missingToken) {
      chrome.runtime.openOptionsPage();
    }
  }
  updateSendButton();
});

// Przeglądarka sama dopasowuje okienko do strony (do 800 × 600 px), ale z opóźnieniem. Strona dopasowuje się do
// okienka tylko wtedy, gdy to nie może urosnąć (np. powiększenie stron 110 % albo brak miejsca na ekranie): po
// ustaniu zmian rozmiaru i bez cofania przycięcia. Przycinana od razu, przycinała się do okienka, którego przeglądarka
// jeszcze nie powiększyła – w Firefoksie zostawał pasek szeroki na 16 px albo pusty pas pod galerią, a okienko
// i strona zmieniały rozmiar w kółko. Przewija się wtedy tylko galeria.
const FIT_DELAY_MS = 250;
let fitTimer = null;
let lastViewSize = "";

// Dokładny rozmiar okienka, z ułamkiem piksela (przy powiększeniu 110 % np. 733,33 px; `innerWidth` podaje 733).
function viewSize() {
  const view = window.visualViewport;
  return view ? { width: view.width, height: view.height } : { width: window.innerWidth, height: window.innerHeight };
}

function fitToPopup() {
  const style = document.body.style;
  const rect = document.body.getBoundingClientRect();
  const view = viewSize();
  if (rect.height > view.height + 1) {
    // Bez najmniejszej wysokości z popup.css (360 px) – w niższym okienku stopka zostaje widoczna, kurczy się galeria.
    style.minHeight = "0";
    style.maxHeight = `${view.height}px`;
  }
  if (rect.width > view.width + 1) {
    style.maxWidth = `${view.width}px`;
  }
}

function fitLater() {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(fitToPopup, FIT_DELAY_MS);
}

// Firefox przy powiększonym okienku (np. 110 %) zgłasza zmianę rozmiaru co ok. 100 ms, choć rozmiar się nie zmienia.
// Takie zgłoszenia nie odkładają dopasowania – inaczej nie doszłoby do niego nigdy.
window.addEventListener("resize", () => {
  const { width, height } = viewSize();
  const size = `${width}×${height}`;
  if (size !== lastViewSize) {
    lastViewSize = size;
    fitLater();
  }
});

// Rozciąganie okienka za prawy dolny róg: w prawo i w dół – większe. Rozmiar jest zapamiętany, dwuklik
// przywraca domyślny. Więcej niż 800 × 600 px przeglądarka i tak nie pokaże.
const POPUP_SIZE_KEY = "popupSize";
const POPUP_MIN = { width: 420, height: 360 };
const POPUP_MAX = { width: 800, height: 600 };
const resizeGrip = document.getElementById("resize-grip");
let resizeStart = null;

function clampSize(width, height) {
  return {
    width: Math.round(Math.min(POPUP_MAX.width, Math.max(POPUP_MIN.width, width))),
    height: Math.round(Math.min(POPUP_MAX.height, Math.max(POPUP_MIN.height, height))),
  };
}

function applyPopupSize(size) {
  const style = document.body.style;
  // Nowy rozmiar wybrany przez użytkownika – bez wcześniejszego przycięcia; okienko urośnie za stroną.
  style.maxWidth = "";
  style.maxHeight = "";
  style.minHeight = "";
  if (size) {
    style.setProperty("--popup-width", `${size.width}px`);
    style.setProperty("--popup-height", `${size.height}px`);
    style.setProperty("--popup-max-height", "none");
  } else {
    style.removeProperty("--popup-width");
    style.removeProperty("--popup-height");
    style.removeProperty("--popup-max-height");
  }
  fitLater();
}

function currentPopupSize() {
  const rect = document.body.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

resizeGrip.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  resizeGrip.setPointerCapture(event.pointerId);
  // Współrzędne ekranu: przeglądarka może trzymać okienko przy ikonie dodatku i poszerzać je w lewo –
  // rozmiar zależy wtedy tylko od przesunięcia myszy, nie od położenia uchwytu.
  resizeStart = { x: event.screenX, y: event.screenY, ...currentPopupSize(), chosen: null };
});

resizeGrip.addEventListener("pointermove", (event) => {
  if (!resizeStart) return;
  const width = resizeStart.width + event.screenX - resizeStart.x;
  const height = resizeStart.height + event.screenY - resizeStart.y;
  resizeStart.chosen = clampSize(width, height);
  applyPopupSize(resizeStart.chosen);
});

const POPUP_SIZE_ERROR = "Nie udało się zapamiętać rozmiaru okienka – spróbuj jeszcze raz.";

/** Zapamiętuje rozmiar wybrany przeciągnięciem (nie ten, do którego przycięła go chwilowo przeglądarka). */
function rememberPopupSize(size) {
  const storage = chrome.storage?.local;
  if (!storage) return;
  const saved = size ? storage.set({ [POPUP_SIZE_KEY]: size }) : storage.remove(POPUP_SIZE_KEY);
  // Komunikat o rozmiarze nie zastępuje wyniku wysyłki: pojawia się tylko w pustej stopce, a udane
  // ponowienie zdejmuje wyłącznie jego.
  const ownStatus = () => !statusEl.textContent || statusEl.textContent === POPUP_SIZE_ERROR;
  saved.then(
    () => {
      if (statusEl.textContent === POPUP_SIZE_ERROR) setStatus("");
    },
    () => {
      if (ownStatus()) setStatus(POPUP_SIZE_ERROR, "err");
    }
  );
}

function finishResize() {
  if (!resizeStart) return;
  const { chosen } = resizeStart;
  resizeStart = null;
  // Samo kliknięcie (bez przeciągnięcia) niczego nie zapisuje.
  if (chosen) rememberPopupSize(chosen);
}

resizeGrip.addEventListener("pointerup", finishResize);
resizeGrip.addEventListener("lostpointercapture", finishResize);

resizeGrip.addEventListener("dblclick", () => {
  resizeStart = null;
  applyPopupSize(null);
  rememberPopupSize(null);
});

chrome.storage?.local
  .get(POPUP_SIZE_KEY)
  .then((data) => {
    const size = data?.[POPUP_SIZE_KEY];
    if (size && Number.isFinite(size.width) && Number.isFinite(size.height)) {
      applyPopupSize(clampSize(size.width, size.height));
    }
  })
  .catch(() => {});

init();
