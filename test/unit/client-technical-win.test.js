const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");

function sourceOf(name) {
  const body = source.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(body, name);
  return body;
}

// Every global the form uses and the test does not care about is a no-op.
function openForm(name, args, { me, game }) {
  const content = { innerHTML: "" }, calls = [], handlers = {};
  const element = { addEventListener(type, handler) { handlers[type] = handler; }, querySelector: () => null, dataset: {} };
  const known = {
    state: { me }, getKnownGame: () => game, calls,
    t: key => key, escapeHtml: String, i18n: { getLocale: () => "en" },
    opsForGame: () => ({ critOpOptions: [] }), mapLayoutNumbers: () => [],
    args, document: {
      querySelector: selector => selector === "[data-content]" ? content : element,
      querySelectorAll: selector => selector !== "[data-technical-win]" ? [] :
        [...content.innerHTML.matchAll(/data-technical-win="(\d+|both)"/g)].map(([, id]) => ({
          dataset: { technicalWin: id }, addEventListener(type, handler) { handlers["win" + id] = handler; } }))
    },
    setTournamentResultContent: html => { content.innerHTML = html; },
    confirmAction: async () => true,
    approvedOpsPayloadFromForm: () => ({ scores: {} }),
    api: async (url, options) => { calls.push([url, options.body]); return {}; },
    window: { alert: message => calls.push(["alert", message]) }
  };
  const env = new Proxy(known, {
    has: (target, key) => typeof key === "string" && (key in target || !(key in globalThis)),
    get: (target, key) => key === Symbol.unscopables ? undefined : key in target ? target[key] : () => ""
  });
  const names = ["canManageTournamentUi", "canManageGameUi", "canRecordTechnicalWin", "tournamentGameLike", "participantResultPlayer",
    "technicalWinPanel", "wireTechnicalWin", "renderResultForm", "renderTournamentResultForm"];
  new Function("env", `with (env) { ${names.map(sourceOf).join("\n")}\n ${name}(...args); }`)(env);
  return { html: content.innerHTML, calls, handlers };
}

const player = { id: 2, managedTournamentIds: [] }, organizer = { id: 2, managedTournamentIds: [39] };
const game = { id: 1236, sourceType: "tournament_match", status: "open", resultRevision: "r1", tournament: { id: 39 },
  players: [{ id: 61, name: "solevoy" }, { id: 2, name: "Journey" }] };
const submit = { preventDefault() {} };

test("double forfeit is available to Swiss judges from either result form and sends the reviewed pairing", async () => {
  const tournament = { id: 39, format: "swiss", status: "in_progress", participantMode: "individual", slug: "cup" };
  const side = id => ({ id: id + 100, userId: id, displayName: String(id), factions: [], status: "active" });
  const match = { id: 729, gameId: game.id, status: "active", resultRevision: "m2", participantA: side(61), participantB: side(2) };
  const open = (me, options = {}) => openForm("renderTournamentResultForm",
    [{ tournament: { ...tournament, ...options } }, match, { publicRoute: true }], { me });
  for (const form of [open(organizer), openForm("renderResultForm", [game.id], {
    me: organizer, game: { ...game, tournament, tournamentMatch: match } })]) {
    assert.match(form.html, /data-technical-win="both"/);
    await form.handlers.winboth();
    assert.deepEqual(form.calls[0], ["/api/admin/tournaments/39/matches/729/result",
      { doubleForfeit: true, expectedGameId: 1236, expectedMatchRevision: "m2" }]);
  }
  for (const form of [open(player), open(organizer, { format: "single_elimination" }),
    open(organizer, { participantMode: "team" }), open(organizer, { status: "completed" })]) {
    assert.doesNotMatch(form.html, /data-technical-win="both"/);
  }
});

test("an organizer who plays records a technical win from the player form", async () => {
  const form = openForm("renderResultForm", [game.id], { me: organizer, game });
  assert.match(form.html, /data-technical-win-panel/);
  await form.handlers.win2();
  assert.deepEqual(form.calls, [["/api/admin/games/1236/result", { technicalWinnerId: 2, expectedResultRevision: "r1" }]]);

  // The ordinary score still goes to the opponent for confirmation.
  const ordinary = openForm("renderResultForm", [game.id], { me: organizer, game });
  await ordinary.handlers.submit(submit);
  assert.equal(ordinary.calls[0][0], "/api/games/1236/result");
  assert.equal(ordinary.calls[0][1].expectedResultRevision, game.resultRevision);
});

test("players and games outside tournaments get no technical win panel", () => {
  const render = (me, value) => openForm("renderResultForm", [value.id], { me, game: value }).html;
  assert.doesNotMatch(render(player, game), /technical-win/);
  assert.doesNotMatch(render({ id: 2, managedTournamentIds: [40] }, game), /technical-win/);
  assert.doesNotMatch(render({ id: 2, isAdmin: true }, { ...game, sourceType: "challenge", tournament: null }), /technical-win/);
});

test("the tournament page form follows the same rule", async () => {
  const side = (id, displayName) => ({ id: id + 100, userId: id, displayName, factions: [] });
  const match = { id: 729, gameId: 1236, status: "active", resultRevision: "m1", participantA: side(61, "solevoy"), participantB: side(2, "Journey") };
  const open = me => openForm("renderTournamentResultForm", [{ tournament: { id: 39 } }, match, { publicRoute: true }], { me });
  assert.doesNotMatch(open(player).html, /technical-win/);
  const form = open(organizer);
  assert.match(form.html, /data-technical-win-panel/);
  await form.handlers.win61();
  assert.deepEqual(form.calls[0], ["/api/admin/tournaments/39/matches/729/result",
    { technicalWinnerId: 61, expectedGameId: 1236, expectedMatchRevision: "m1" }]);
});
