// Prośba o dostęp do domen ze zdjęciami (`optional_host_permissions`) – wspólna dla okienka (popup.js) i menu
// obrazu (background.js). Bez innych API przeglądarki – testy w Node (tests/test_permissions.js) i w Firefoksie.
((root) => {
  "use strict";

  function parseHttp(raw) {
    try {
      const parsed = new URL(raw);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
    } catch {
      return null;
    }
  }

  // Wzorce `https://host/*` adresów spoza strony (inny origin), bez powtórzeń. Bez portu: Firefox nie dopasowuje
  // wzorców z portem (zgoda na `http://host:8080/*` nie daje dostępu), a wzorzec bez portu obejmuje każdy port –
  // w Chrome i w Firefoksie.
  function originPatterns(urls, pageUrl) {
    const page = parseHttp(pageUrl);
    const patterns = [];
    for (const raw of Array.isArray(urls) ? urls : [urls]) {
      const url = parseHttp(raw);
      if (!url || (page && url.origin === page.origin)) {
        continue;
      }
      const pattern = `${url.protocol}//${url.hostname}/*`;
      if (!patterns.includes(pattern)) {
        patterns.push(pattern);
      }
    }
    return patterns;
  }

  // `permissions.request` od razu, bez `permissions.contains` przed nim: Firefox pozwala na nie tylko w obsłudze
  // kliknięcia, przed pierwszym `await` („may only be called from a user input handler”). Zgoda dana wcześniej
  // wraca od razu jako `true`, bez pytania – w Chrome i w Firefoksie. Odmowa albo błąd: `false`, a pobieranie
  // spróbuje z karty strony albo przez CORS.
  async function requestOrigins(permissions, urls, pageUrl) {
    const origins = originPatterns(urls, pageUrl);
    if (origins.length === 0 || !permissions) {
      return true;
    }
    try {
      return await permissions.request({ origins });
    } catch {
      return false;
    }
  }

  const api = { originPatterns, requestOrigins };

  root.AsOnePermissions = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
