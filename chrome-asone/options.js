const DEFAULT_BRIDGE_URL = "http://127.0.0.1:47321";

const urlInput = document.getElementById("bridge-url");
const tokenInput = document.getElementById("token");
const saveBtn = document.getElementById("save");
const testBtn = document.getElementById("test");
const statusEl = document.getElementById("status");

function setStatus(text, ok) {
  statusEl.textContent = text;
  statusEl.className = ok === true ? "ok" : ok === false ? "err" : "";
}

async function load() {
  const data = await chrome.storage.local.get({
    bridgeUrl: DEFAULT_BRIDGE_URL,
    token: "",
  });
  urlInput.value = data.bridgeUrl || DEFAULT_BRIDGE_URL;
  tokenInput.value = data.token || "";
}

async function save() {
  const bridgeUrl = (urlInput.value || DEFAULT_BRIDGE_URL).trim().replace(/\/+$/, "");
  const token = tokenInput.value.trim();
  await chrome.storage.local.set({ bridgeUrl, token });
  setStatus("Zapisano ustawienia.", true);
  return { bridgeUrl, token };
}

saveBtn.addEventListener("click", save);

testBtn.addEventListener("click", async () => {
  const { bridgeUrl, token } = await save();
  setStatus("Sprawdzam połączenie z mostkiem…");
  const res = await chrome.runtime.sendMessage({
    type: "testBridge",
    bridgeUrl,
    token,
  });
  if (res?.ok) {
    const binInfo = res.asone_found
      ? `znaleziono AsOne (${res.asone_bin})`
      : "uwaga: nie znaleziono pliku wykonywalnego `asone`";
    setStatus(`Połączenie działa — ${binInfo}.`, res.asone_found);
  } else {
    setStatus(res?.error || "Błąd połączenia.", false);
  }
});

load();
