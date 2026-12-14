"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const { originPatterns, requestOrigins } = require("../chrome-asone/permissions.js");

test("domeny do zgody: tylko inne niż strona, bez powtórzeń", () => {
  const urls = [
    "https://sklep.test/img/a.jpg",
    "https://cdn.test/a.jpg",
    "https://cdn.test/b.jpg?w=1200",
    "http://obrazy.test:8080/c.png",
    "http://obrazy.test:9090/d.png",
    "data:image/png;base64,AAAA",
    "nie-adres",
  ];
  // Bez portu: Firefox nie dopasowuje wzorców z portem, a wzorzec bez portu obejmuje każdy (Chrome i Firefox).
  assert.deepEqual(originPatterns(urls, "https://sklep.test/produkt"), ["https://cdn.test/*", "http://obrazy.test/*"]);
  assert.deepEqual(originPatterns(["http://sklep.test:8080/a.jpg"], "http://sklep.test/"), ["http://sklep.test/*"], "inny port to inny origin");
  assert.deepEqual(originPatterns("https://cdn.test/a.jpg", "https://cdn.test/strona"), []);
  assert.deepEqual(originPatterns(["https://cdn.test/a.jpg"], ""), ["https://cdn.test/*"], "strona bez adresu");
});

test("prośba o zgodę od razu, przed pierwszym await (Firefox)", async () => {
  const calls = [];
  const permissions = {
    contains: () => {
      calls.push("contains");
      return Promise.resolve(false);
    },
    request: ({ origins }) => {
      calls.push(["request", origins]);
      return Promise.resolve(true);
    },
  };
  const pending = requestOrigins(permissions, ["https://cdn.test/a.jpg"], "https://sklep.test/p");
  assert.deepEqual(calls, [["request", ["https://cdn.test/*"]]], "request wywołane synchronicznie, bez contains");
  assert.equal(await pending, true);
});

test("prośba o zgodę: nic do pytania, odmowa i błąd", async () => {
  let asked = false;
  const permissions = {
    request: () => {
      asked = true;
      return Promise.reject(new Error("permissions.request may only be called from a user input handler"));
    },
  };
  assert.equal(await requestOrigins(permissions, ["https://sklep.test/a.jpg"], "https://sklep.test/"), true);
  assert.equal(asked, false, "ta sama domena – bez pytania");
  assert.equal(await requestOrigins(undefined, ["https://cdn.test/a.jpg"], "https://sklep.test/"), true);
  assert.equal(await requestOrigins(permissions, ["https://cdn.test/a.jpg"], "https://sklep.test/"), false);
  const refused = { request: () => Promise.resolve(false) };
  assert.equal(await requestOrigins(refused, ["https://cdn.test/a.jpg"], "https://sklep.test/"), false);
});
