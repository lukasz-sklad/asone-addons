// „Połącz z AsOne” (Opcje dodatku): nazwa przeglądarki do pytania w oknie AsOne i komunikat z odpowiedzi
// `POST /pair`. Same funkcje, bez API przeglądarki – testy w Node (tests/test_pairing.js).
((root) => {
  "use strict";

  const RECEIVER_HINT =
    "Włącz w AsOne: Preferencje › Dodatki przeglądarki › „Odbieraj zdjęcia z przeglądarki”.";

  // Marki z `navigator.userAgentData.brands`, od najbardziej szczegółowej.
  const BRANDS = [
    ["Microsoft Edge", "Edge"],
    ["Opera", "Opera"],
    ["Google Chrome", "Chrome"],
    ["Chromium", "Chromium"],
  ];

  // Nazwa przeglądarki pokazywana w oknie AsOne („Brave, dodatek 0.1.0”).
  function browserName(nav) {
    if (nav && nav.brave) {
      return "Brave";
    }
    const brands = (nav && nav.userAgentData && nav.userAgentData.brands) || [];
    const names = new Set(brands.map((b) => b && b.brand));
    for (const [brand, name] of BRANDS) {
      if (names.has(brand)) {
        return name;
      }
    }
    return "Chromium";
  }

  // Wynik `POST /pair`: `{ ok, token?, manual?, message }`. `status` 0 – brak połączenia. `manual` – pod adresem
  // jest odbiornik bez parowania, token trzeba wkleić w części „Zaawansowane”.
  function pairResult(status, data) {
    const body = data && typeof data === "object" ? data : {};
    if (status === 200 && body.ok && typeof body.token === "string" && body.token) {
      const version = body.version ? ` ${body.version}` : "";
      return {
        ok: true,
        token: body.token,
        message: `Połączono z AsOne${version}. Możesz wysyłać zdjęcia.`,
      };
    }
    if (status === 0) {
      return { ok: false, message: `AsOne nie odpowiada. ${RECEIVER_HINT}` };
    }
    switch (body.code) {
      case "rejected":
        return { ok: false, message: "Połączenie odrzucone w oknie AsOne." };
      case "busy":
        return { ok: false, message: "AsOne pyta już o inne połączenie – odpowiedz najpierw w oknie AsOne." };
      case "cooldown":
        return { ok: false, message: "Połączenie odrzucono przed chwilą – spróbuj za pół minuty." };
      case "timeout":
        return { ok: false, message: "Brak odpowiedzi w oknie AsOne – kliknij „Połącz z AsOne” jeszcze raz." };
      case "stopped":
        return { ok: false, message: `Odbiór zdjęć w AsOne jest wyłączony. ${RECEIVER_HINT}` };
      default:
        break;
    }
    // Bez kodu: mostek asone-bridge albo AsOne bez parowania (0.1.37) – oba odpowiadają 403 albo 404.
    if (status === 403 || status === 404) {
      return {
        ok: false,
        manual: true,
        message:
          "Ten AsOne (0.1.37) albo mostek asone-bridge nie zna jeszcze „Połącz z AsOne”. Skopiuj token z AsOne " +
          "(Preferencje › Dodatki przeglądarki) albo z mostka, wklej go poniżej i kliknij „Zapisz”.",
      };
    }
    return { ok: false, message: body.error || `Błąd HTTP ${status}` };
  }

  const api = { browserName, pairResult, RECEIVER_HINT };

  root.AsOnePairing = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
