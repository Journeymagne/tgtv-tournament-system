"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { errorText, pageLocale, RUSSIAN, ENGLISH } = require("../../src/http/error-text");

const files = (folder) => fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(folder, entry.name);
  if (entry.isDirectory()) return entry.name === "migrations" ? [] : files(file);
  return entry.name.endsWith(".js") && entry.name !== "error-text.js" ? [file] : [];
});
const source = files(path.join(__dirname, "../../src")).map((file) => fs.readFileSync(file, "utf8")).join("\n").replace(/\\"/g, '"');

test("every translated refusal still exists in the server code", () => {
  const stale = [...Object.keys(RUSSIAN), ...Object.keys(ENGLISH)].filter((text) => !source.includes(text));
  assert.deepEqual(stale, []);
});

test("Russian and English refusals are written in their language", () => {
  for (const text of Object.values(RUSSIAN)) assert.match(text, /[А-Яа-я]/);
  for (const text of Object.values(ENGLISH)) assert.doesNotMatch(text, /[А-Яа-я]/);
});

test("the refusal follows the language of the page", () => {
  assert.equal(pageLocale({ cookie: "a=1; tgtv-locale=en", "sec-fetch-site": "same-origin" }), "en");
  assert.equal(pageLocale({ "sec-fetch-site": "same-origin" }), "ru");
  assert.equal(pageLocale({}), null);
  assert.equal(errorText("Game not found", "ru"), "Игра не найдена.");
  assert.equal(errorText("Game not found", "en"), "Game not found");
  assert.equal(errorText("Game not found", null), "Game not found");
  assert.equal(errorText("Карта не найдена.", "en"), "Map not found.");
  assert.equal(errorText("Swiss requires at least 4 active participants", "ru"), "Для швейцарки нужно не менее 4 действующих участников.");
  assert.equal(errorText("An unknown refusal", "ru"), "An unknown refusal");
});

test("the Mini App names its own language, and its sign-in keeps the original wording", () => {
  const headers = { cookie: "tgtv-locale=ru", "sec-fetch-site": "same-origin" };
  assert.equal(pageLocale(headers, "/api/miniapp/session"), null);
  assert.equal(pageLocale({ ...headers, "x-kt-locale": "en" }, "/api/miniapp/games"), "en");
  assert.equal(pageLocale({ ...headers, "x-kt-locale": "de" }, "/api/miniapp/games"), null);
});
