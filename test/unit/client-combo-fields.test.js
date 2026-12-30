const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
function extract(name) {
  const result = source.match(new RegExp(`function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(result, name);
  return result;
}

function comboHarness() {
  class Element extends EventTarget {
    dataset = {};
    attributes = {};
    value = "";
    innerHTML = "";
    hidden = false;
    classes = new Set();
    classList = { add: (name) => this.classes.add(name), remove: (name) => this.classes.delete(name) };
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    setCustomValidity(value) { this.validationMessage = value; }
    scrollIntoView() {}
  }
  const input = new Element(), value = new Element(), menu = new Element(), toggle = new Element(), combo = new Element();
  const document = new Element();
  document.querySelectorAll = () => [combo];
  input.focus = () => {
    if (document.activeElement !== input) {
      document.activeElement = input;
      input.dispatchEvent(new Event("focus"));
    }
  };
  const options = [
    { value: "11", label: "Notthefallen · Celestian Insidiants", search: "Notthefallen" },
    { value: "12", label: "Player032 (Kasrkin)", search: "Player032" },
    { value: "13", label: "Player053 (Sanctifiers)", search: "Player053" }
  ];
  combo.dataset = { comboOptions: "users", comboValueMode: "value", comboItems: JSON.stringify(options) };
  combo.contains = (element) => [combo, input, value, menu, toggle].includes(element);
  combo.querySelector = (selector) => ({ "[data-combo-input]": input, "[data-combo-value-input]": value, "[data-combo-menu]": menu, "[data-combo-toggle]": toggle })[selector];
  input.value = options[0].label;
  value.value = options[0].value;
  menu.id = "options";
  menu.hidden = true;
  menu.querySelectorAll = () => [...menu.innerHTML.matchAll(/data-combo-value="([^"]+)"/g)].map((match) => Object.assign(new Element(), { dataset: { comboValue: match[1] } }));
  Object.defineProperty(menu, "children", { get: () => menu.querySelectorAll() });
  const names = ["wireComboFields", "comboOptionsFor", "normalizeComboOptions", "comboOptionValue", "comboOptionLabel", "comboOptionSearchText", "userSearchMatches"];
  const wire = new Function("document", "window", "t", "escapeHtml", `
    const enhanceUserSelects = () => {};
    const comboOptionStartsWithQuery = (option, query) => option.label.toLowerCase().startsWith(query.toLowerCase());
    ${names.map(extract).join("\n")}; return wireComboFields;
  `)(document, { setTimeout: (fn) => fn() }, (key) => key, String);
  wire();
  return {
    input, value, menu, combo, toggle, options,
    shown: () => menu.querySelectorAll().map((option) => option.dataset.comboValue),
    key: (key) => input.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key })),
    type: (text) => { input.value = text; input.dispatchEvent(new Event("input")); }
  };
}

test("clicking a selected player label opens the same full list as the arrow without clearing selection", () => {
  const ui = comboHarness();
  ui.input.focus();
  ui.input.dispatchEvent(new Event("click"));
  assert.deepEqual(ui.shown(), ["11", "12", "13"]);
  assert.equal(ui.input.value, ui.options[0].label);
  assert.equal(ui.value.value, "11");
  assert.equal(ui.input.validationMessage, "");
  ui.key("Escape");
  ui.toggle.dispatchEvent(new Event("click"));
  assert.deepEqual(ui.shown(), ["11", "12", "13"]);
});

test("keyboard navigation keeps the open list and clicking the still-focused input reopens it after selection", () => {
  const ui = comboHarness();
  ui.input.focus();
  ui.key("ArrowDown");
  ui.key("ArrowDown");
  assert.deepEqual(ui.shown(), ["11", "12", "13"]);
  ui.key("Enter");
  assert.equal(ui.value.value, "12");
  assert.equal(ui.input.value, ui.options[1].label);
  assert.equal(ui.menu.hidden, true);
  ui.input.dispatchEvent(new Event("click"));
  assert.equal(ui.menu.hidden, false);
  assert.deepEqual(ui.shown(), ["11", "12", "13"]);
});

test("typing still filters by nickname or visible label, preserves the filter on option updates, and reports genuine misses", () => {
  const ui = comboHarness();
  ui.input.focus();
  ui.type("sanct");
  assert.deepEqual(ui.shown(), ["13"]);
  assert.equal(ui.value.value, "");
  ui.combo.dispatchEvent(new Event("combo-options-change"));
  ui.key("ArrowDown");
  assert.deepEqual(ui.shown(), ["13"]);
  ui.key("Enter");
  assert.equal(ui.value.value, "13");
  ui.type("  PLAYER03  ");
  assert.deepEqual(ui.shown(), ["12"]);
  ui.type("definitely absent");
  assert.match(ui.menu.innerHTML, /common.noMatches/);
  ui.type(ui.options[0].label);
  assert.deepEqual(ui.shown(), ["11"]);
  assert.equal(ui.value.value, "11");
});

test("Studio registrations keep the assigned publication and distinguish same-name choices", () => {
  const custom = require("../../public/custom-kill-teams");
  const first = custom.encode("aaaaaaaa-0000-0000-0000-000000000001", "Kasrkin");
  const second = custom.encode("aaaaaaaa-0000-0000-0000-000000000002", "Kasrkin");
  const labels = custom.pickerLabels(["Kasrkin", first, second]);
  assert.equal(labels.get("Kasrkin"), "Kasrkin");
  assert.match(labels.get(first), /^Kasrkin · Studio/);
  assert.notEqual(labels.get(first), labels.get(second));
  const render = new Function("KTCustomKillTeams", "t", "escapeHtml", "killTeamOptions", "killTeamAliases", "validKillTeamName",
    ["tournamentFactionFields", "tournamentRegisteredFactions", "factionPicker"].map(extract).join("\n") + ";return tournamentFactionFields;")(
      custom, key => key, String, ["Kasrkin"], new Map(), () => "");
  assert.doesNotMatch(render({}, "faction"), /data-approved-studio-teams|studio:/);
  const html = render({ customAllowed: true }, "faction", { faction: first });
  assert.match(html, /data-approved-studio-teams/);
  assert.ok(html.includes(`value="${first}" data-aliases="" selected>Kasrkin · Studio</option>`));
  assert.ok(!html.includes(second));
});

test("Classified registration offers the listed teams in every slot and keeps TBD separate", () => {
  const links = require("../../public/entity-links");
  const render = new Function("KTEntityLinks", "KTCustomKillTeams", "t", "escapeHtml", "i18n",
    "const { killTeamOptions, killTeamAliases, validKillTeamName } = KTEntityLinks;\n" +
    ["tournamentFactionFields", "tournamentRegisteredFactions", "factionPicker"].map(extract).join("\n") +
    ";return tournamentFactionFields;")(links, require("../../public/custom-kill-teams"), key => key, String, { getLocale: () => "ru" });
  const html = render({ classifiedOnly: true, factionCount: 3 }, "faction", {}, { allowTbd: true });
  assert.equal(html.match(/data-classified-help="ru"/g)?.length, 3);
  assert.equal(html.match(/value="TBD"/g)?.length, 1);
  assert.doesNotMatch(html, /data-approved-studio-teams|Kommandos|Strike Force Variel|Legionaries|Kasrkin|Navy Breachers/);
  for (const team of links.classifiedTeams) assert.equal(html.split(`value="${team}"`).length, 4);
  assert.match(render({}, "faction"), /value="Kasrkin"/);
  assert.match(links.classifiedBadge("en"), /Classified only/);
});

test("TBD is a choice in the primary picker only and never becomes a submitted faction", () => {
  const { render, read } = new Function("KTCustomKillTeams", "t", "escapeHtml", "killTeamOptions", "killTeamAliases", "validKillTeamName",
    ["tournamentFactionFields", "tournamentRegisteredFactions", "factionPicker", "factionsFromForm"].map(extract).join("\n") +
    ";return {render:tournamentFactionFields, read:factionsFromForm};")(
      require("../../public/custom-kill-teams"), key => key, String, ["Kasrkin"], new Map(), () => "");
  const cup = { factionCount: 3 };
  assert.doesNotMatch(render(cup, "faction"), /value="TBD"/);
  const html = render(cup, "faction", {}, { allowTbd: true });
  assert.equal(html.match(/value="TBD"/g)?.length, 1);
  assert.match(html.split("</select>")[0], /value="TBD" data-pinned data-aliases="tbd"[^>]*>tournaments.registration.tbd/);
  assert.doesNotMatch(html, /type="checkbox"|value="TBD"[^>]*selected/);
  const pending = render(cup, "faction", { factions: [], factionDeadline: "2030-01-01" }, { allowTbd: true });
  assert.match(pending, /value="TBD"[^>]*selected/);
  let first = "TBD";
  const form = {querySelector: selector => ({ value: selector.includes("extra-3") ? "" : selector.includes("extra-2") ? "Kasrkin" : first })};
  assert.deepEqual(read(form, "faction"), []);
  first = "Kommandos";
  assert.deepEqual(read(form, "faction"), ["Kommandos", "Kasrkin"]);
});

test("picker shortcuts use committed team values and linked player IDs only", () => {
  const classes = {};
  const document = { documentElement: { lang: "ru" }, addEventListener() {} };
  const window = { KTEntityLinks: require("../../public/entity-links") };
  for (const name of ["team-picker", "opponent-picker"]) {
    const js = fs.readFileSync(path.join(__dirname, "../../public/" + name + ".js"), "utf8");
    new Function("HTMLElement", "customElements", "window", "document", js)(
      class {}, { define(tag, ctor) { classes[tag] = ctor; } }, window, document);
  }
  const link = () => ({ setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; } });
  const team = new classes["team-picker"]();
  team.link = link();
  team.input = { value: "Kasrkin" };
  team.select = { value: "71" };
  team.updateLink();
  assert.equal(team.link.hidden, true, "a roster named Kasrkin is not a kill team");
  team.select.value = "studio:aaaaaaaa-0000-0000-0000-000000000001:Kasrkin";
  team.updateLink();
  assert.equal(team.link.href, "/tournament#/stats/team/" + encodeURIComponent(team.select.value));
  assert.match(team.link["aria-label"], /статистику.*Kasrkin/);
  team.select.inert = true;
  team.commit({ value: "Kommandos" });
  assert.match(team.select.value, /^studio:/, "a revealed pre-match choice cannot be replaced");
  team.dirty = true;
  team.updateLink();
  assert.equal(team.link.href, undefined);
  document.documentElement.lang = "en";
  const rival = new classes["opponent-picker"]();
  Object.assign(rival, { link: link(), input: { value: "Rival" }, account: { value: "15" }, status: {}, dataset: {} });
  rival.describe();
  assert.equal(rival.link.href, "/tournament#/players/15");
  assert.match(rival.link["aria-label"], /profile.*Rival/);
  rival.account.value = "";
  rival.describe();
  assert.equal(rival.link.hidden, true);
  assert.equal(rival.link.href, undefined);
});

test("manual AO 2026 tournament score cards accept an empty Tac Op", () => {
  const render = new Function("t", "escapeHtml", "formPlayerLink", "factionPicker", "killTeamOptions", "opLabels",
    ["normalizeComboOptions", "comboField", "scoreCard"].map(extract).join("\n") + ";return scoreCard;")(
      String, String, () => "", () => "", [], {});
  for (const [pack, manual, required] of [
    ["approved-ops-2026", true, false], ["approved-ops-2026", false, true], ["approved-ops-2025", true, true]
  ]) {
    const html = render({ id: 1 }, {}, { id: pack, tacOpOptions: ["Ritual"] }, manual);
    const input = html.match(/<input\s[^>]*name="tac-op-1"[^>]*>/)?.[0];
    assert.ok(input);
    assert.equal(/\brequired\b/.test(input), required);
  }
});
