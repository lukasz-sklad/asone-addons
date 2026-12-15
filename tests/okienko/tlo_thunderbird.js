// Tylko w kopii dodatku dla tests/okienko: wiadomość ze zdjęciami w karcie – przycisk dodatku stoi wtedy nad nią.
(async () => {
  const { receiver } = await (await fetch(messenger.runtime.getURL("okienko-test.json"))).json();
  try {
    const blob = await (await fetch(messenger.runtime.getURL("okienko-test.eml"))).blob();
    const file = new File([blob], "zdjecia.eml", { type: "message/rfc822" });
    await messenger.messageDisplay.open({ file, location: "tab", active: true });
    fetch(`${receiver}/gotowe`, { method: "POST", mode: "no-cors", body: "{}" });
  } catch (err) {
    fetch(`${receiver}/blad`, { method: "POST", mode: "no-cors", body: JSON.stringify({ error: String(err) }) });
  }
})();
