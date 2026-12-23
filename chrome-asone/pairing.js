// „Połącz z AsOne” (Opcje dodatku): nazwa przeglądarki do pytania w oknie AsOne i komunikat z odpowiedzi
// `POST /pair`. Same funkcje, bez API przeglądarki – testy w Node (tests/test_pairing.js). Teksty z i18n.js.
((root) => {
  "use strict";

  const t = (...args) => root.AsOneI18n.t(...args);

  // Przerwa po „Odrzuć” w AsOne trwa 30 s. AsOne podaje, ile z niej zostało (`retry_after`); bez tego pola – cała.
  const DEFAULT_PAUSE = 30;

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
    return id ? t("waiting_for_approval_id", id) : t("waiting_for_approval");
  }

  // Sekundy przerwy z odpowiedzi AsOne: liczba całkowita 1–600, inaczej cała przerwa.
  function retryAfter(body) {
    const seconds = body && body.retry_after;
    return Number.isInteger(seconds) && seconds >= 1 && seconds <= 600 ? seconds : DEFAULT_PAUSE;
  }

  // Komunikat w czasie przerwy po odmowie – Opcje odliczają w nim sekundy do zera.
  function pauseMessage(code, seconds) {
    return t(code === "rejected" ? "pause_rejected" : "pause_cooldown", seconds);
  }

  // Wynik `POST /pair`: `{ ok, token?, manual?, message }`, a po odmowie w AsOne także `code` i `retryAfter`
  // (sekundy przerwy). `status` 0 – brak połączenia. `manual` – pod adresem
  // jest odbiornik bez parowania, token trzeba wkleić w części „Zaawansowane”.
  function pairResult(status, data) {
    const body = data && typeof data === "object" ? data : {};
    if (status === 200 && body.ok && typeof body.token === "string" && body.token) {
      return {
        ok: true,
        token: body.token,
        message: body.version ? t("paired_version", body.version) : t("paired"),
      };
    }
    if (status === 0) {
      return { ok: false, message: `${t("asone_not_responding")} ${t("receiver_hint")}` };
    }
    switch (body.code) {
      case "busy":
        return { ok: false, message: t("pair_busy") };
      case "rejected":
      case "cooldown": {
        const seconds = retryAfter(body);
        return { ok: false, code: body.code, retryAfter: seconds, message: pauseMessage(body.code, seconds) };
      }
      case "timeout":
        return { ok: false, message: t("pair_timeout") };
      case "stopped":
        return { ok: false, message: `${t("receiver_stopped")} ${t("receiver_hint")}` };
      default:
        break;
    }
    // Bez kodu: AsOne bez parowania (0.1.37) – odpowiada 403 albo 404.
    if (status === 403 || status === 404) {
      return {
        ok: false,
        manual: true,
        message: t("pair_manual"),
      };
    }
    return { ok: false, message: body.error || t("http_error", status) };
  }

  const api = {
    browserName,
    pairResult,
    pauseMessage,
    waitingMessage,
    // Teksty w języku chwili odczytu (i18n.js może być gotowe dopiero po wczytaniu tego pliku).
    get PAUSE_OVER() {
      return t("pause_over");
    },
    get RECEIVER_HINT() {
      return t("receiver_hint");
    },
  };

  root.AsOnePairing = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
