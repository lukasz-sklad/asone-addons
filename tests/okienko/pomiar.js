// Tylko w kopii dodatku dla tests/okienko: pomiar prawdziwego okienka. Przez 4 s co 100 ms rozmiar okienka i strony,
// potem wynik do testu (adres w okienko-test.json). Wspólny dla obu dodatków.
(async () => {
  const { receiver } = await (await fetch(chrome.runtime.getURL("okienko-test.json"))).json();
  // Strona okienka wczytana – test może ją teraz powiększyć (wczytanie kasuje powiększenie ustawione wcześniej).
  await fetch(`${receiver}/otwarte`, { method: "POST", mode: "no-cors", body: "{}" });
  // Pomiar rusza na sygnał testu: od razu albo dopiero po powiększeniu otwartego okienka – cały obejmuje badany stan.
  const until = performance.now() + 20000;
  while (!(await (await fetch(`${receiver}/start`)).json()).start) {
    if (performance.now() > until) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const t0 = performance.now();
  // Zmiany rozmiaru okienka – same zdarzenia `resize` bez zmiany rozmiaru Firefox wysyła także w spokoju.
  let sizeChanges = 0;
  let lastSize = `${innerWidth}×${innerHeight}`;
  addEventListener("resize", () => {
    const size = `${innerWidth}×${innerHeight}`;
    if (size !== lastSize) {
      lastSize = size;
      sizeChanges++;
    }
  });
  const samples = [];
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const html = document.documentElement;
    const body = document.body.getBoundingClientRect();
    const footer = document.querySelector(".footer").getBoundingClientRect();
    const buttons = [...document.querySelectorAll(".footer button")].map((b) => b.getBoundingClientRect().right);
    samples.push({
      ms: Math.round(performance.now() - t0),
      width: innerWidth,
      height: innerHeight,
      bodyWidth: Math.round(body.width),
      bodyHeight: Math.round(body.height),
      footerTop: Math.round(footer.top),
      footerBottom: Math.round(footer.bottom),
      footerHeight: Math.round(footer.height),
      // Prawa krawędź przycisków stopki – w wąskim okienku nie mogą wyjść poza nie.
      footerButtonsRight: Math.round(Math.max(0, ...buttons)),
      scrollbars: [innerWidth - html.clientWidth, innerHeight - html.clientHeight],
      maxHeight: document.body.style.maxHeight,
      maxWidth: document.body.style.maxWidth,
      sizeChanges,
    });
  }
  const result = { samples, tiles: document.querySelectorAll("main img").length };
  fetch(`${receiver}/pomiar`, { method: "POST", mode: "no-cors", body: JSON.stringify(result) });
})();
