const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = ["app.js", "admin.js", "resource-quotas.js"].map(file => fs.readFileSync(path.join(__dirname, "../../public", file), "utf8")).join("\n");
function load(name, dependencies = {}) {
  const body = source.match(new RegExp(`function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`, "m"))?.[0];
  assert.ok(body, `Missing ${name}`);
  return new Function(...Object.keys(dependencies), `${body}; return ${name};`)(...Object.values(dependencies));
}

test("shared player lookup finds partial nicknames in any case and treats punctuation literally", () => {
  const matches = load("userSearchMatches");
  const users = [
    { id: 1, name: "Thunder.Fox" }, { id: 2, name: "Громовой Волк" },
    { id: 3, name: "Night [Owl]" }, { id: 4, name: "Other" }
  ];
  for (const [query, ids] of [["", [1, 2, 3, 4]], ["  THUNDER  ", [1]], ["воЛК", [2]], ["[owl]", [3]], [".", [1]], ["not found", []]]) {
    assert.deepEqual(users.filter(user => matches(user.name, query)).map(user => user.id), ids, query);
  }
});

test("player search keeps IDs distinct for matching nicknames and handles missing ratings", () => {
  const items = load("userComboItems")([
    { id: 11, name: "Twin", rating: 1000 }, { id: 12, name: "Twin", rating: 1000 },
    { id: 13, name: "No Rating", registerNickname: "contact" }
  ]);
  assert.deepEqual(items.map(item => item.value), ["11", "12", "13"]);
  assert.equal(items[0].label, items[1].label);
  assert.equal(items[2].label, "No Rating");
  assert.deepEqual(items.map(item => item.search), ["Twin", "Twin", "No Rating"]);
});

test("tournament pickers include the organizer once, even outside the loaded page, and respect occupied seats", () => {
  const me = { id: 7, name: "Journey" };
  const state = { me, adminUsers: [{ id: 8, name: "Other" }] };
  const available = load("availableTournamentUsers", { state, userSearchMatches: load("userSearchMatches") });
  assert.deepEqual(available([]), [me, ...state.adminUsers]);
  assert.equal(state.adminUsers.length, 1);
  state.adminUsers = [me];
  assert.deepEqual(available([]), [me]);
  for (const status of ["active", "joined", "pending_placement"]) {
    assert.deepEqual(available([{ userId: me.id, status }]), []);
  }
  for (const status of ["removed", "withdrawn"]) {
    assert.deepEqual(available([{ userId: me.id, status }]), [me]);
  }
  assert.deepEqual(available([], { seatUserId: me.id }), []);
});

test("remote participant search keeps Journey for Jou and filters linked players after the response", async () => {
  const state = { me: { id: 7, name: "Journey", rating: 1200 }, adminUsers: [] };
  const availableTournamentUsers = load("availableTournamentUsers", { state, userSearchMatches: load("userSearchMatches") });
  let onInput, request;
  const input = { isConnected: true, addEventListener: (_, fn) => { onInput = fn; } };
  const combo = { dataset: {}, querySelector: () => input, dispatchEvent: event => assert.equal(event.type, "combo-options-change") };
  const wire = load("wireRemoteAccountCombos", {
    availableTournamentUsers, userComboItems: load("userComboItems"),
    setTimeout: fn => { request = fn; }, clearTimeout() {}, setMessage: message => assert.fail(message),
    api: async url => ({ users: url.endsWith("Jou") ? [{ id: 8, name: "Joueur" }, { id: 9, name: "Joust" }] : [] })
  });
  const participants = [{ userId: 8, status: "active" }];
  wire({ querySelectorAll: () => [combo] }, participants);
  async function search(query) {
    input.value = query;
    onInput();
    await request();
    return JSON.parse(combo.dataset.comboItems).map(item => item.value);
  }
  assert.deepEqual(await search("Jou"), ["7", "9"]);
  assert.deepEqual(await search("JOURNEY"), ["7"]);
  assert.deepEqual(await search("Elsewhere"), []);
  participants.push({ userId: 7, status: "pending_placement" });
  assert.deepEqual(await search("Jou"), ["9"]);
});
