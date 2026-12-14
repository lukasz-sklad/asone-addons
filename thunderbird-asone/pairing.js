// „Połącz z AsOne” (Opcje dodatku): nazwa przeglądarki do pytania w oknie AsOne i komunikat z odpowiedzi
// `POST /pair`. Same funkcje, bez API przeglądarki – testy w Node (tests/test_pairing.js).
((root) => {
  "use strict";

  const RECEIVER_HINT =
    "Włącz w AsOne: Preferencje › Dodatki przeglądarki › „Odbieraj zdjęcia z przeglądarki”.";

  // Przerwa po „Odrzuć” w AsOne trwa 30 s. AsOne podaje, ile z niej zostało (`retry_after`); bez tego pola – cała.
  const DEFAULT_PAUSE = 30;
  const PAUSE_OVER = "Możesz już spróbować ponownie – kliknij „Połącz z AsOne”.";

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
    // Firefox i Thunderbird nie mają `userAgentData` – zostaje zwykły nagłówek przeglądarki. Thunderbird podaje
    // „Thunderbird/153.9.0” bez „Firefox/”.
    const userAgent = (nav && nav.userAgent) || "";
    if (/\bThunderbird\//.test(userAgent)) {
      return "Thunderbird";
    }
    if (/\bFirefox\//.test(userAgent)) {
      return "Firefox";
    }
    return "Chromium";
  }

  // Komunikat w czasie czekania na decyzję. `id` to identyfikator z adresu Opcji (`location.host`): ten sam, który
  // okno AsOne pokazuje przy pytaniu (Chrome: identyfikator dodatku, Firefox: UUID instalacji). Po nim widać, że
  // pytanie w AsOne przyszło od tego dodatku, a nie od innego, który zapytał w tej samej chwili.
  function waitingMessage(id) {
    const start = "Czekam na zgodę w oknie AsOne…";
    return id ? `${start} Zezwól, jeśli okno pokazuje identyfikator ${id}.` : start;
  }

  // Sekundy przerwy z odpowiedzi AsOne: liczba całkowita 1–600, inaczej cała przerwa.
  function retryAfter(body) {
    const seconds = body && body.retry_after;
    return Number.isInteger(seconds) && seconds >= 1 && seconds <= 600 ? seconds : DEFAULT_PAUSE;
  }

  // Komunikat w czasie przerwy po odmowie – Opcje odliczają w nim sekundy do zera.
  function pauseMessage(code, seconds) {
    const start = code === "rejected" ? "Połączenie odrzucone w oknie AsOne." : "Połączenie odrzucono przed chwilą.";
    return `${start} Spróbuj ponownie za ${seconds} s.`;
  }

  // Wynik `POST /pair`: `{ ok, token?, manual?, message }`, a po odmowie w AsOne także `code` i `retryAfter`
  // (sekundy przerwy). `status` 0 – brak połączenia. `manual` – pod adresem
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
      case "busy":
        return { ok: false, message: "AsOne pyta już o inne połączenie – odpowiedz najpierw w oknie AsOne." };
      case "rejected":
      case "cooldown": {
        const seconds = retryAfter(body);
        return { ok: false, code: body.code, retryAfter: seconds, message: pauseMessage(body.code, seconds) };
      }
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

  const api = { browserName, pairResult, pauseMessage, waitingMessage, PAUSE_OVER, RECEIVER_HINT };

  root.AsOnePairing = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
