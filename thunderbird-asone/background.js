// Tło dodatku w Thunderbirdzie: „Otwórz w AsOne” pod prawym przyciskiem na załącznikach, wysyłka zdjęć
// z wiadomości do AsOne (także z okienka przycisku przy wiadomości) i test połączenia z Opcji.
// bridge_client.js i attachments.js ładuje wcześniej manifest (`background.scripts`).

const MENU_ATTACHMENTS = "asone-attachments";
const ACTION_TITLE = "Otwórz w AsOne";

function ensureMenus() {
  messenger.menus.removeAll().then(() => {
    messenger.menus.create({
      id: MENU_ATTACHMENTS,
      title: "Otwórz w AsOne",
      contexts: ["message_attachments", "all_message_attachments"],
    });
  });
}

messenger.runtime.onInstalled.addListener(ensureMenus);
messenger.runtime.onStartup.addListener(ensureMenus);

let badgeTimer = null;
function flashBadge(text, color, title) {
  clearTimeout(badgeTimer);
  messenger.messageDisplayAction.setBadgeText({ text });
  messenger.messageDisplayAction.setBadgeBackgroundColor({ color });
  messenger.messageDisplayAction.setTitle({ title: title || ACTION_TITLE });
  badgeTimer = setTimeout(() => {
    messenger.messageDisplayAction.setBadgeText({ text: "" });
    messenger.messageDisplayAction.setTitle({ title: ACTION_TITLE });
    badgeTimer = null;
  }, 2600);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      resolve(dataUrl.slice(dataUrl.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// Zdjęcia z wybranych załączników wiadomości do AsOne, z nazwą produktu. Załącznik, który nie jest zdjęciem
// w formacie AsOne (po pierwszych bajtach), jest pomijany. Więcej niż 100 zdjęć albo ok. 90 MiB – kilka
// zgłoszeń, każde z tą samą nazwą. Odpowiedź podaje też `sentParts` – załączniki z przyjętych zgłoszeń, także po
// błędzie kolejnego (okienko odznacza je, żeby ponowienie nie wysłało ich drugi raz).
// Wiadomości, z których zdjęcia właśnie idą do AsOne – druga wysyłka z tej samej czeka na koniec pierwszej.
const sendingMessages = new Set();

async function sendAttachments(messageId, partNames, name) {
  if (sendingMessages.has(messageId)) {
    return {
      ok: false,
      sent: 0,
      skipped: 0,
      sentParts: [],
      error: "Zdjęcia z tej wiadomości jeszcze się wysyłają – poczekaj na koniec.",
    };
  }
  sendingMessages.add(messageId);
  try {
    return await sendImages(messageId, partNames, name);
  } finally {
    sendingMessages.delete(messageId);
  }
}

// Załączniki przyjęte przez AsOne, zapisywane po każdym zgłoszeniu i pamiętane do zamknięcia Thunderbirda
// (`storage.session`). Okienko zamyka się, gdy AsOne wysuwa się na wierzch – wynik wysyłki do niego nie dociera,
// więc po ponownym otwarciu odznacza je stąd.
function sentPartsKey(messageId) {
  return `sentParts:${messageId}`;
}

async function rememberSentParts(messageId, parts) {
  try {
    const key = sentPartsKey(messageId);
    const previous = (await messenger.storage.session.get(key))[key] || [];
    await messenger.storage.session.set({ [key]: [...new Set([...previous, ...parts])] });
  } catch {
    // Bez zapamiętania zostaje odznaczanie w otwartym okienku.
  }
}

// Thunderbird podaje załącznik jako plik w pamięci, więc zdjęcia są czytane po kolei i od razu dokładane do
// bieżącego zgłoszenia, które wychodzi, gdy następne zdjęcie już się w nim nie zmieści. W pamięci jest najwyżej jedno
// zgłoszenie (ok. 90 MiB zdjęć), a nie wszystkie zdjęcia z wiadomości.
async function sendImages(messageId, partNames, name) {
  const cleanName = String(name || "").replace(/\s+/g, " ").trim();
  let skipped = 0;
  let accepted = 0;
  let sent = 0;
  // Ile zdjęć AsOne już miał w folderze produktu (nie zapisał ich drugi raz).
  let duplicates = 0;
  const sentParts = [];
  let batch = { images: [], parts: [], bytes: 0 };

  async function sendBatch() {
    const payload = { images: batch.images };
    if (cleanName) {
      payload.name = cleanName;
    }
    const { parts } = batch;
    batch = { images: [], parts: [], bytes: 0 };
    const res = await callBridge("/open", "POST", payload);
    if (res.ok) {
      sent += parts.length;
      duplicates += Math.max(0, Number(res.duplicates) || 0);
      sentParts.push(...parts);
      await rememberSentParts(messageId, parts);
    }
    return res;
  }

  try {
    for (const partName of Array.isArray(partNames) ? partNames : []) {
      // Załącznik, którego nie da się odczytać, jest pomijany jak plik, który nie jest zdjęciem.
      let file = null;
      let format = null;
      try {
        file = await messenger.messages.getAttachmentFile(messageId, partName);
        const head = await file.slice(0, AsOneAttachments.HEADER_BYTES).arrayBuffer();
        format = AsOneAttachments.imageFormat(new Uint8Array(head));
      } catch {
        format = null;
      }
      if (!format) {
        skipped += 1;
        continue;
      }
      if (AsOneAttachments.startsNewBatch(batch.parts.length, batch.bytes, file.size)) {
        const res = await sendBatch();
        if (!res.ok) {
          return { ...res, sent, duplicates, skipped, sentParts };
        }
      }
      accepted += 1;
      const filename = AsOneAttachments.imageFilename(file.name, format, accepted);
      batch.images.push({ filename, data_base64: await blobToBase64(file) });
      batch.parts.push(partName);
      batch.bytes += file.size;
    }
    if (accepted === 0) {
      return { ok: false, sent: 0, skipped, error: "Wśród wybranych załączników nie ma zdjęć, które AsOne otwiera." };
    }
    const res = await sendBatch();
    if (!res.ok) {
      return { ...res, sent, duplicates, skipped, sentParts };
    }
  } catch (err) {
    return { ok: false, error: err.message, sent, duplicates, skipped, sentParts };
  }
  return { ok: true, sent, duplicates, skipped, sentParts, name: cleanName };
}

function report(res) {
  if (res.ok) {
    const what = AsOneAttachments.photos(res.sent);
    flashBadge("OK", "#1f8f4c", res.name ? `AsOne: wysłano ${what} – „${res.name}”` : `AsOne: wysłano ${what}`);
  } else {
    flashBadge("!", "#c62828", `AsOne: ${res.error}`);
    if (res.missingToken) {
      messenger.runtime.openOptionsPage();
    }
  }
  return res;
}

async function displayedMessage(tabId) {
  if (tabId == null) {
    return null;
  }
  const list = await messenger.messageDisplay.getDisplayedMessages(tabId);
  const messages = (list && list.messages) || [];
  return messages.length === 1 ? messages[0] : null;
}

messenger.menus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ATTACHMENTS) {
    return;
  }
  const attachments = (info.attachments || []).filter(AsOneAttachments.isImageCandidate);
  if (attachments.length === 0) {
    flashBadge("!", "#c62828", "AsOne: wśród zaznaczonych załączników nie ma zdjęć");
    return;
  }
  try {
    // Wiadomość z karty, w której kliknięto załącznik. `attachment.message` to co innego: nagłówek wiadomości,
    // która sama jest załącznikiem.
    const message = await displayedMessage(tab && tab.id);
    if (!message) {
      flashBadge("!", "#c62828", "AsOne: nie wiadomo, z której wiadomości są załączniki");
      return;
    }
    const partNames = attachments.map((attachment) => attachment.partName);
    report(await sendAttachments(message.id, partNames, AsOneAttachments.cleanSubject(message.subject)));
  } catch (err) {
    flashBadge("!", "#c62828", `AsOne: ${err.message}`);
  }
});

messenger.runtime.onMessage.addListener((message) => {
  if (!message || typeof message !== "object") {
    return undefined;
  }
  if (message.type === "testBridge") {
    return callBridge("/health", "GET", null, { bridgeUrl: message.bridgeUrl, token: message.token });
  }
  if (message.type === "sendState") {
    return Promise.resolve({ sending: sendingMessages.has(message.messageId) });
  }
  if (message.type === "sendAttachments") {
    return sendAttachments(message.messageId, message.partNames, message.name)
      .then(report)
      .catch((err) => report({ ok: false, sent: 0, skipped: 0, error: err.message }));
  }
  return undefined;
});
