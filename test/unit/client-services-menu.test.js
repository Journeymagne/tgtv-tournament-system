const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { SERVICE_PATHS, HIDDEN_SERVICES } = require("../../src/domain/sites");

const shell = fs.readFileSync(require.resolve("../../public/companion-shell.js"), "utf8");
const source = shell.slice(shell.indexOf("  function mountServices("), shell.indexOf("  function accountReturnUrl("));

function element(tag) {
  const listeners = {};
  return {
    tag, dataset: {}, attributes: {}, children: [], textContent: "", innerHTML: "",
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...items) { this.children.push(...items); },
    prepend(...items) { this.children.unshift(...items); },
    addEventListener(name, listener) { listeners[name] = listener; },
    fire(name, event = {}) { listeners[name](event); },
    showModal() { this.open = true; }, close() { this.open = false; }
  };
}

function openMenu({ active = "faq", hidden = [], locale = "ru" } = {}) {
  const brand = element("div"), body = element("body"), added = [], events = {};
  const window = { KTAppearance: { locale }, matchMedia: () => ({ addEventListener() {} }), addEventListener(name, listener) { events[name] = listener; } };
  const root = { window, active, sites: { hidden }, serviceUrl: name => "https://ktcompanion.ru" + SERVICE_PATHS[name],
    document: { createElement: element, body }, mount: { after: item => added.push(item), querySelector: () => brand } };
  vm.runInNewContext(source + "\nmountServices(mount);", root);
  const dialog = body.children[0];
  return { window, events, brand, dialog, rail: added[0].children[0], drawer: dialog.children[1] };
}

const names = list => list.children.map(link => link.children[0].textContent);

test("the services menu offers every open service once and marks the current one", () => {
  const { rail, drawer } = openMenu({ hidden: HIDDEN_SERVICES });
  const expected = Object.keys(SERVICE_PATHS).filter(name => !HIDDEN_SERVICES.includes(name)).map(name => "https://ktcompanion.ru" + SERVICE_PATHS[name]);
  for (const list of [rail, drawer]) {
    assert.deepEqual(list.children.map(link => link.href).sort(), [...expected].sort());
    assert.deepEqual(list.children.filter(link => link.attributes["aria-current"]).map(link => link.href), ["https://ktcompanion.ru/faq"]);
  }
});

test("a withdrawn service returns to the menu when the server stops hiding it", () => {
  assert(!names(openMenu({ hidden: ["killzoneStudio"] }).drawer).includes("Killzone Studio"));
  assert(names(openMenu().drawer).includes("Killzone Studio"));
});

test("the services menu follows the page language", () => {
  const menu = openMenu();
  assert.equal(names(menu.rail)[1], "Турниры");
  assert.equal(names(menu.drawer)[1], "Турнирная система");
  menu.window.KTAppearance.locale = "en";
  menu.events["kt:locale"]();
  assert.equal(names(menu.rail)[1], "Tournaments");
  assert.equal(names(menu.drawer)[1], "Tournament system");
  assert.equal(menu.dialog.attributes["aria-label"], "Services");
});

test("the phone drawer opens from the header button and closes on the backdrop", () => {
  const { brand, dialog } = openMenu();
  brand.children[0].fire("click");
  assert.equal(dialog.open, true);
  dialog.fire("click", { target: dialog.children[1] });
  assert.equal(dialog.open, true);
  dialog.fire("click", { target: dialog });
  assert.equal(dialog.open, false);
});
