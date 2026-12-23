// Okienko przycisku przy wiadomości: zdjęcia z załączników otwartej wiadomości do zaznaczenia, nazwa produktu
// z tematu i wysyłka przez tło (okienko zamyka się, gdy AsOne wysuwa się na wierzch – tło kończy wysyłkę).

const { t } = AsOneI18n;
AsOneI18n.localizePage(document);

const nameInput = document.getElementById("product-name");
const imagesEl = document.getElementById("images");
const statusEl = document.getElementById("status");
const sendBtn = document.getElementById("send");
const items = [];
let messageId = null;
// W trakcie wysyłki przycisk zostaje zablokowany także po zmianie zaznaczenia – bez drugiej wysyłki tych samych zdjęć.
let sending = false;
// Do końca wczytywania (z odznaczeniem zdjęć, które już doszły) przycisk jest zablokowany, także gdy w trakcie
// zmieni się zaznaczenie – inaczej mógłby wysłać je drugi raz.
let loading = true;

function setStatus(text, ok) {
  statusEl.textContent = text;
  statusEl.className = ok === true ? "status ok" : ok === false ? "status err" : "status";
}

function selected() {
  return items.filter((item) => item.checkbox.checked);
}

function updateSend() {
  const count = selected().length;
  sendBtn.disabled = count === 0 || sending || loading;
  sendBtn.textContent = count > 0 ? t("send_button_count", count) : t("send_button");
}

function sizeText(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

// Kafelek z miniaturą. TIFF-a Thunderbird nie wyświetla – zamiast miniatury nazwa formatu.
function addTile(attachment, file, format) {
  const tile = document.createElement("label");
  tile.className = "tile";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = true;
  checkbox.addEventListener("change", updateSend);
  const thumb = document.createElement("div");
  thumb.className = "thumb";
  let url = null;
  if (format === "tiff") {
    thumb.textContent = "TIFF";
  } else {
    url = URL.createObjectURL(file);
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    thumb.append(img);
  }
  // Długa nazwa skrócona w środku (widać początek i rozszerzenie), pełna w podpowiedzi. Zdjęcie wklejone
  // w treść bez nazwy – krótki podpis zamiast skracanego opisu.
  const fileName = attachment.name || file.name;
  const name = fileName || t("inline_photo");
  const caption = document.createElement("span");
  caption.className = "caption";
  caption.textContent = fileName ? AsOneAttachments.shortName(fileName) : t("inline_photo_caption");
  caption.title = name;
  const size = document.createElement("span");
  size.className = "size";
  size.textContent = sizeText(file.size);
  tile.title = name;
  tile.append(checkbox, thumb, caption, size);
  imagesEl.append(tile);
  items.push({ partName: attachment.partName, checkbox, url, tile });
}

// Ptaszek na kafelku: zdjęcie z tej wiadomości już doszło do AsOne.
function markSent(item) {
  if (item.tile.classList.contains("sent")) {
    return;
  }
  item.tile.classList.add("sent");
  const mark = document.createElement("span");
  mark.className = "sent-mark";
  mark.textContent = "✓";
  mark.title = t("already_sent");
  mark.setAttribute("aria-label", t("already_sent"));
  item.tile.append(mark);
}

async function load() {
  const [tab] = await messenger.tabs.query({ active: true, currentWindow: true });
  const list = tab ? await messenger.messageDisplay.getDisplayedMessages(tab.id) : null;
  const messages = (list && list.messages) || [];
  if (messages.length !== 1) {
    setStatus(messages.length > 1 ? t("select_one_message") : t("open_message_with_photos"), false);
    return;
  }
  const message = messages[0];
  messageId = message.id;
  nameInput.value = AsOneAttachments.cleanSubject(message.subject);
  setStatus(t("loading_attachments"));
  const attachments = (await messenger.messages.listAttachments(message.id)).filter(AsOneAttachments.isImageCandidate);
  for (const attachment of attachments) {
    // Załącznik, którego nie da się odczytać, jest pomijany – pozostałe zostają do wysłania.
    let file = null;
    let format = null;
    try {
      file = await messenger.messages.getAttachmentFile(message.id, attachment.partName);
      const head = await file.slice(0, AsOneAttachments.HEADER_BYTES).arrayBuffer();
      format = AsOneAttachments.imageFormat(new Uint8Array(head));
    } catch {
      format = null;
    }
    if (format) {
      addTile(attachment, file, format);
    }
  }
  if (items.length === 0) {
    setStatus(t("no_photos_in_message"), false);
  } else {
    setStatus(t("photos_in_message", items.length));
    // Najpierw koniec wysyłki w tle (jeśli trwa), potem odznaczenie tego, co doszło – w odwrotnej kolejności
    // zdjęcia z kończącej się właśnie wysyłki zostałyby zaznaczone.
    await waitForBackgroundSend();
    await uncheckSentBefore();
  }
}

async function backgroundSending() {
  try {
    const state = await messenger.runtime.sendMessage({ type: "sendState", messageId });
    return Boolean(state && state.sending);
  } catch {
    return false;
  }
}

// Okienko otwarte ponownie w trakcie wysyłki (poprzednie zamknęło się, gdy AsOne wysunął się na wierzch): przycisk
// jest zablokowany, dopóki tło wysyła.
async function waitForBackgroundSend() {
  sending = true;
  updateSend();
  let waited = false;
  while (await backgroundSending()) {
    waited = true;
    setStatus(t("sending_in_background"));
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  sending = false;
  if (waited) {
    setStatus(t("photos_in_message", items.length));
  }
}

// Zdjęcia, które już doszły do AsOne z tej wiadomości (zapamiętane przez tło do zamknięcia Thunderbirda – okienko
// mogło się zamknąć w trakcie wysyłki), są odznaczone i mają ptaszek. „Wszystkie” pozwala wysłać je jeszcze raz.
async function uncheckSentBefore() {
  let sentBefore = [];
  try {
    const key = `sentParts:${messageId}`;
    sentBefore = (await messenger.storage.session.get(key))[key] || [];
  } catch {
    return;
  }
  const parts = new Set(sentBefore);
  let unchecked = 0;
  for (const item of items) {
    if (parts.has(item.partName)) {
      item.checkbox.checked = false;
      markSent(item);
      unchecked += 1;
    }
  }
  if (unchecked > 0) {
    setStatus(t("photos_in_message_sent_before", items.length, AsOneAttachments.photos(unchecked)));
  }
}

sendBtn.addEventListener("click", async () => {
  const partNames = selected().map((item) => item.partName);
  if (partNames.length === 0 || messageId == null || sending || loading) {
    return;
  }
  sending = true;
  updateSend();
  setStatus(t("sending"));
  let res;
  try {
    res = await messenger.runtime.sendMessage({ type: "sendAttachments", messageId, partNames, name: nameInput.value });
  } catch (err) {
    res = { ok: false, error: err.message };
  } finally {
    sending = false;
  }
  const sentParts = new Set((res && res.sentParts) || []);
  for (const item of items) {
    if (sentParts.has(item.partName)) {
      markSent(item);
    }
  }
  // AsOne nie zapisuje drugi raz zdjęcia, które już ma w folderze produktu – także przy częściowej wysyłce.
  const duplicates = res && res.duplicates > 0 ? ` ${t("already_in_asone", res.duplicates)}` : "";
  if (res && res.ok) {
    const skipped = res.skipped ? ` ${t("skipped_count", res.skipped)}` : "";
    setStatus(`${t("sent_to_asone", AsOneAttachments.photos(res.sent))}.${duplicates}${skipped}`, true);
  } else {
    // Przy kilku zgłoszeniach część zdjęć mogła już dojść – odznaczone, żeby ponowienie nie wysłało ich drugi raz.
    for (const item of items) {
      if (sentParts.has(item.partName)) {
        item.checkbox.checked = false;
      }
    }
    const partial = sentParts.size > 0 ? ` ${t("delivered_before_error", AsOneAttachments.photos(sentParts.size))}` : "";
    setStatus(`${(res && res.error) || t("send_error")}${partial}${duplicates}`, false);
  }
  updateSend();
});

document.getElementById("select-all").addEventListener("click", () => {
  for (const item of items) {
    item.checkbox.checked = true;
  }
  updateSend();
});

document.getElementById("select-none").addEventListener("click", () => {
  for (const item of items) {
    item.checkbox.checked = false;
  }
  updateSend();
});

document.getElementById("asone-site").addEventListener("click", (event) => {
  event.preventDefault();
  messenger.windows.openDefaultBrowser(event.currentTarget.href);
  window.close();
});

document.getElementById("open-options").addEventListener("click", () => {
  messenger.runtime.openOptionsPage();
  window.close();
});

// Thunderbird sam dopasowuje panel do strony (do 800 × 600 px), ale z opóźnieniem. Strona dopasowuje się do panelu
// tylko wtedy, gdy ten nie może urosnąć (np. brak miejsca na ekranie): po ustaniu zmian rozmiaru, i bez cofania
// przycięcia – inaczej przycinałaby się do starego panelu, zanim Thunderbird go powiększy, a panel i strona
// zmieniałyby rozmiar w kółko. Przewija się wtedy tylko lista zdjęć.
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

// Okienko powiększone (np. 110 %) dostaje zgłoszenia zmiany rozmiaru co ok. 100 ms, choć rozmiar się nie zmienia.
// Takie zgłoszenia nie odkładają dopasowania – inaczej nie doszłoby do niego nigdy.
window.addEventListener("resize", () => {
  const { width, height } = viewSize();
  const size = `${width}×${height}`;
  if (size !== lastViewSize) {
    lastViewSize = size;
    fitLater();
  }
});

// Rozciąganie okienka za prawy dolny róg (rozmiar zapamiętany). Dwuklik w róg rozciąga je pionowo na pełną
// wysokość, drugi dwuklik wraca do rozmiaru sprzed rozciągnięcia – także po zamknięciu i ponownym otwarciu
// okienka, bo zapamiętany rozmiar rozciągniętego niesie poprzedni (`before`, `null` – domyślny).
const POPUP_SIZE_KEY = "popupSize";
const POPUP_MIN = { width: 360, height: 260 };
const POPUP_MAX = { width: 800, height: 600 };
const resizeGrip = document.getElementById("resize-grip");
let resizeStart = null;
let savedSize = null;

function clampSize(width, height) {
  return {
    width: Math.round(Math.min(POPUP_MAX.width, Math.max(POPUP_MIN.width, width))),
    height: Math.round(Math.min(POPUP_MAX.height, Math.max(POPUP_MIN.height, height))),
  };
}

function applyPopupSize(size) {
  const style = document.body.style;
  // Nowy rozmiar wybrany przez użytkownika – bez wcześniejszego przycięcia; panel urośnie za stroną.
  style.maxWidth = "";
  style.maxHeight = "";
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

function rememberPopupSize(size) {
  savedSize = size;
  const saved = size ? messenger.storage.local.set({ [POPUP_SIZE_KEY]: size }) : messenger.storage.local.remove(POPUP_SIZE_KEY);
  saved.catch(() => {
    if (!statusEl.textContent) {
      setStatus(t("popup_size_failed"), false);
    }
  });
}

function currentPopupSize() {
  const rect = document.body.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

resizeGrip.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) {
    return;
  }
  event.preventDefault();
  resizeGrip.setPointerCapture(event.pointerId);
  // Współrzędne ekranu: okienko przy przycisku może rosnąć w lewo – liczy się tylko przesunięcie myszy.
  resizeStart = { x: event.screenX, y: event.screenY, ...currentPopupSize(), chosen: null };
});

resizeGrip.addEventListener("pointermove", (event) => {
  if (!resizeStart) {
    return;
  }
  const width = resizeStart.width + event.screenX - resizeStart.x;
  const height = resizeStart.height + event.screenY - resizeStart.y;
  resizeStart.chosen = clampSize(width, height);
  applyPopupSize(resizeStart.chosen);
});

function finishResize() {
  if (!resizeStart) {
    return;
  }
  const { chosen } = resizeStart;
  resizeStart = null;
  // Samo kliknięcie (bez przeciągnięcia) niczego nie zapisuje.
  if (chosen) {
    rememberPopupSize(chosen);
  }
}

resizeGrip.addEventListener("pointerup", finishResize);
resizeGrip.addEventListener("lostpointercapture", finishResize);

function validSize(size) {
  return size && Number.isFinite(size.width) && Number.isFinite(size.height) ? clampSize(size.width, size.height) : null;
}

resizeGrip.addEventListener("dblclick", () => {
  resizeStart = null;
  if (savedSize && "before" in savedSize) {
    // Drugi dwuklik: rozmiar sprzed rozciągnięcia.
    const previous = savedSize.before;
    applyPopupSize(previous);
    rememberPopupSize(previous);
    return;
  }
  const width = savedSize ? savedSize.width : currentPopupSize().width;
  const stretched = { ...clampSize(width, POPUP_MAX.height), before: savedSize };
  applyPopupSize(stretched);
  rememberPopupSize(stretched);
});

messenger.storage.local
  .get(POPUP_SIZE_KEY)
  .then((data) => {
    const size = data && data[POPUP_SIZE_KEY];
    const valid = validSize(size);
    if (valid) {
      savedSize = "before" in size ? { ...valid, before: validSize(size.before) } : valid;
      applyPopupSize(savedSize);
    }
  })
  .catch(() => {});

window.addEventListener("unload", () => {
  for (const item of items) {
    if (item.url) {
      URL.revokeObjectURL(item.url);
    }
  }
});

load()
  .catch((err) => setStatus(t("message_load_failed", err.message), false))
  .finally(() => {
    loading = false;
    updateSend();
  });
