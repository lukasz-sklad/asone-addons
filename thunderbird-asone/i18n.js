// Teksty dodatku w języku przeglądarki albo Thunderbirda: `_locales/<język>/messages.json`, a dla innych języków
// angielski (`default_locale` w manifeście). Wspólne dla obu dodatków (tools/wspolne.sh). W testach Node teksty
// podaje `useMessages` (treść messages.json), bo nie ma tam `chrome.i18n`.
((root) => {
  "use strict";

  let testMessages = null;

  // $1…$9 jak w `chrome.i18n.getMessage`; $$ – sam znak dolara.
  function substitute(text, subs) {
    return text.replace(/\$(\$|[1-9])/g, (_, mark) => (mark === "$" ? "$" : (subs[mark - 1] ?? "")));
  }

  function lookup(key, subs) {
    if (testMessages) {
      const entry = testMessages[key];
      return entry ? substitute(entry.message, subs) : "";
    }
    const i18n = root.chrome && root.chrome.i18n;
    return i18n ? i18n.getMessage(key, subs) : "";
  }

  // Tekst o kluczu `key` z podstawieniami $1, $2… Brak tekstu – sam klucz, żeby było widać, czego brakuje.
  function t(key, ...subs) {
    return lookup(key, subs.map(String)) || key;
  }

  // Język wybranych tekstów („en”, „pl”) – do liczebników i atrybutu `lang` stron.
  function locale() {
    return lookup("locale", []) || "en";
  }

  // Tekst z liczbą w formie, której wymaga język: klucze `key_one`, `key_few`, `key_many`, `key_other`
  // (Intl.PluralRules), liczba jako $1, dalsze podstawienia jako $2…
  function plural(key, count, ...subs) {
    const n = Number(count) || 0;
    const values = [String(n), ...subs.map(String)];
    const form = new Intl.PluralRules(locale()).select(n);
    return lookup(`${key}_${form}`, values) || lookup(`${key}_other`, values) || key;
  }

  // Tekst z elementami strony w miejscach {1}, {2}… (np. pogrubiona nazwa przycisku) – bez innerHTML.
  function fill(el, text) {
    const parts = [...el.children];
    if (parts.length === 0) {
      el.textContent = text;
      return;
    }
    const nodes = [];
    for (const piece of text.split(/(\{[1-9]\})/)) {
      const part = /^\{([1-9])\}$/.exec(piece) && parts[Number(piece[1]) - 1];
      if (part) {
        nodes.push(part);
      } else if (piece) {
        nodes.push(el.ownerDocument.createTextNode(piece));
      }
    }
    el.replaceChildren(...nodes);
  }

  const ATTRIBUTES = [
    ["data-i18n-title", "title"],
    ["data-i18n-placeholder", "placeholder"],
    ["data-i18n-aria-label", "aria-label"],
  ];

  // Strona dodatku: treść elementów z `data-i18n` (od najgłębszych, żeby elementy w {1} miały już swój tekst),
  // atrybuty z `data-i18n-title`, `data-i18n-placeholder` i `data-i18n-aria-label` oraz `lang` dokumentu.
  function localizePage(doc) {
    doc.documentElement.lang = locale();
    for (const el of [...doc.querySelectorAll("[data-i18n]")].reverse()) {
      fill(el, t(el.getAttribute("data-i18n")));
    }
    for (const [source, target] of ATTRIBUTES) {
      for (const el of doc.querySelectorAll(`[${source}]`)) {
        el.setAttribute(target, t(el.getAttribute(source)));
      }
    }
  }

  // Nazwa z manifestu. Chrome zwraca w `runtime.getManifest()` sam zapis `__MSG_…__`, Firefox – gotowy tekst.
  function manifestText(value) {
    const match = /^__MSG_(\w+)__$/.exec(String(value || ""));
    return match ? t(match[1]) : String(value || "");
  }

  function useMessages(messages) {
    testMessages = messages;
  }

  const api = { t, plural, locale, localizePage, manifestText, useMessages };

  root.AsOneI18n = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
