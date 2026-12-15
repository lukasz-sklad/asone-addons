// Zdjęcia już wysłane do AsOne z karty przeglądarki: adresy kafelków okienka, zapamiętane w tle do zamknięcia karty.
// Okienko pokazuje przy nich ptaszek i nie zaznacza ich drugi raz. Adresy są osobno dla każdej strony karty (produktu):
// wysyłka ze strony, z której karta już przeszła dalej, nie zabiera ptaszków bieżącej, a po powrocie są z powrotem.
(function (root) {
  "use strict";

  /** Najwięcej zapamiętanych adresów na kartę, łącznie ze wszystkich stron (najstarsze wypadają). */
  const MAX_SENT_URLS = 500;
  /** Najwięcej stron jednej karty (najdawniej wysyłane wypadają). */
  const MAX_SENT_PAGES = 20;
  /** Dłuższych adresów (np. obraz wpisany w stronę jako `data:`) nie zapamiętujemy. */
  const MAX_URL_LENGTH = 2048;

  function validUrls(urls) {
    return (Array.isArray(urls) ? urls : []).filter(
      (url) => typeof url === "string" && url.length > 0 && url.length <= MAX_URL_LENGTH
    );
  }

  function pagesOf(entry) {
    const pages = entry && typeof entry === "object" && Array.isArray(entry.pages) ? entry.pages : [];
    return pages.filter((page) => page && typeof page === "object" && typeof page.url === "string");
  }

  /** Zapamiętane adresy tej strony karty (adres strony bez kotwicy `#`). */
  function sentOnPage(entry, pageUrl) {
    const page = pagesOf(entry).find((candidate) => candidate.url === pageUrl);
    return page ? validUrls(page.urls) : [];
  }

  /** Wpis karty po wysyłce: adresy dołożone do tej strony, pozostałe strony bez zmian; strona na koniec listy. */
  function addSent(entry, pageUrl, urls) {
    const fresh = new Set(validUrls(urls));
    const previous = sentOnPage(entry, pageUrl).filter((url) => !fresh.has(url));
    const pages = [
      ...pagesOf(entry).filter((page) => page.url !== pageUrl),
      { url: pageUrl, urls: [...previous, ...fresh] },
    ];
    // Limity od najnowszej strony wstecz: najpierw liczba stron, potem łączna liczba adresów.
    const kept = [];
    let room = MAX_SENT_URLS;
    for (let i = pages.length - 1; i >= 0 && kept.length < MAX_SENT_PAGES && room > 0; i -= 1) {
      const pageUrls = validUrls(pages[i].urls).slice(-room);
      kept.unshift({ url: pages[i].url, urls: pageUrls });
      room -= pageUrls.length;
    }
    return { pages: kept };
  }

  const api = { addSent, sentOnPage, MAX_SENT_URLS, MAX_SENT_PAGES, MAX_URL_LENGTH };

  root.AsOneSent = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
