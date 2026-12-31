const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { liveHarness } = require("../helpers/live-refresh");
const { on, blocked } = require("../../public/live-refresh");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const sourceOf = (name) => require("../helpers/client-access-source") + "\n" + source.match(new RegExp(`function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}`, "m"))[0];

test("unchanged responses leave the DOM alone; changed data renders once", async () => {
  const h = liveHarness();
  h.response = 1;
  await h.controller.run();
  assert.deepEqual(h.renders, []);
  h.response = 2;
  await h.controller.run();
  await h.controller.run();
  assert.deepEqual(h.renders, [2]);
});

test("selection/editing defers the newest response and applies it after release", async () => {
  const h = liveHarness();
  h.blocked = true;
  await h.controller.run();
  h.response = 3;
  await h.controller.run();
  assert.deepEqual(h.renders, []);
  h.blocked = false;
  h.controller.flush();
  h.controller.flush();
  assert.deepEqual(h.renders, [3]);
});

test("a deferred final result is applied before polling stops", async () => {
  const h = liveHarness({ apply: () => { h.current = null; } });
  h.blocked = true;
  await h.controller.run();
  assert.equal(h.timers.size, 1);
  h.blocked = false;
  h.controller.flush();
  assert.deepEqual(h.renders, [2]);
  assert.equal(h.timers.size, 0);
});

test("hiding the tab cancels polling and returning requests fresh data", async () => {
  const h = liveHarness();
  h.controller.schedule();
  h.document.visibilityState = "hidden";
  h.events.visibilitychange();
  assert.equal(h.timers.size, 0);
  await h.controller.run();
  assert.equal(h.requests.length, 0);
  h.document.visibilityState = "visible";
  h.events.visibilitychange();
  assert.equal([...h.timers.values()][0].delay, 0);
  await h.tick();
  assert.deepEqual(h.renders, [2]);
});

test("hidden in-flight responses and responses from an old page are discarded", async () => {
  for (const leave of [(h) => { h.current = null; }, (h) => { h.current = { ...h.current, anchor: {} }; },
    (h) => { h.document.visibilityState = "hidden"; h.events.visibilitychange(); }]) {
    let resolve;
    const h = liveHarness({ fetch: () => new Promise((done) => { resolve = done; }) });
    const request = h.controller.run();
    leave(h);
    resolve(2);
    await request;
    assert.deepEqual(h.renders, []);
  }
});

test("writes invalidate stale and deferred responses; requests never overlap", async () => {
  let resolve;
  const h = liveHarness({ fetch: () => new Promise((done) => { resolve = done; }) });
  const request = h.controller.run();
  await h.controller.run();
  assert.equal(h.requests.length, 1);
  h.controller.startWrite();
  h.controller.endWrite();
  resolve(2);
  await request;
  assert.deepEqual(h.renders, []);
  const deferred = liveHarness();
  deferred.blocked = true;
  await deferred.controller.run();
  deferred.controller.startWrite();
  deferred.controller.endWrite();
  deferred.blocked = false;
  deferred.controller.flush();
  assert.deepEqual(deferred.renders, []);
});

test("failed requests keep the screen and retry at its normal interval", async () => {
  const h = liveHarness({ fetch: () => { throw Error("offline"); } });
  await h.controller.run();
  assert.deepEqual(h.renders, []);
  assert.equal([...h.timers.values()][0].delay, 5000);
});

test("rebinding a retained button uses exactly one handler with current data", () => {
  const button = new EventTarget();
  const calls = [];
  on(button, "click", () => calls.push("old"));
  on(button, "click", () => calls.push("new"));
  button.dispatchEvent(new Event("click"));
  assert.deepEqual(calls, ["new"]);
});

test("selection across the updated region and active inputs block updates", () => {
  const element = { contains: () => true, querySelector: () => null };
  const doc = { querySelector: () => null, activeElement: null, defaultView: { getSelection: () => ({ isCollapsed: false, rangeCount: 1, getRangeAt: () => ({ intersectsNode: () => true }) }) } };
  assert.equal(blocked(element, doc), true);
  doc.defaultView.getSelection = () => ({ isCollapsed: true });
  doc.activeElement = { matches: () => true };
  assert.equal(blocked(element, doc), true);
  doc.activeElement = null;
  assert.equal(blocked(element, doc), false);
});

function policy(overrides = {}) {
  const state = { me: { id: 1, isAdmin: false }, view: "play", tournamentInfoTab: "matches", ...overrides };
  const root = { querySelector: () => root };
  let slug = "";
  let game = { id: 7, status: "open" };
  const target = new Function("state", "document", "app", "tournamentSlugFromLocation", "playerTeamSlugFromLocation", "getKnownGame", "tournamentMatchIdFromGameId",
    `${sourceOf("liveTournamentInterval")}; ${sourceOf("liveRefreshTarget")}; return liveRefreshTarget;`)(
    state, { querySelector: () => root }, root, () => slug, () => "", () => game, () => 0);
  return { state, root, target, slug: (value) => { slug = value; }, game: (value) => { game = value; } };
}

test("both tournament formats poll before the first round and between rounds until finished", () => {
  for (const participantMode of ["individual", "team"]) {
    const h = policy();
    h.slug("cup");
    for (const teamMatches of [[], [{ phase: "completed" }]]) {
      h.state.publicTournamentDetail = { tournament: { participantMode, status: "in_progress" }, teamMatches };
      for (const [tab, interval] of [["preview", 15000], ["matches", 5000], ["standings", 15000], ["stats", 5000]]) {
        h.state.tournamentInfoTab = tab;
        assert.equal(h.target().interval, interval);
      }
    }
    for (const status of ["draft", "registration_open", "registration_closed", "completed", "cancelled"]) {
      h.state.publicTournamentDetail.tournament.status = status;
      assert.equal(h.target(), null);
    }
  }
});

test("live attendance refreshes for organizers while check-in is open", () => {
  const h = policy();
  h.slug("cup");
  h.state.tournamentInfoTab = "participants";
  const tournament = { checkInEnabled: true, viewer: { canAdmin: true } };
  h.state.publicTournamentDetail = { tournament };
  tournament.status = "registration_open";
  assert.equal(h.target(), null);
  for (const status of ["registration_closed", "in_progress"]) {
    tournament.status = status;
    assert.equal(h.target().interval, 5000);
  }
  tournament.status = "completed";
  assert.equal(h.target(), null);
  tournament.status = "registration_closed";
  tournament.checkInEnabled = false;
  assert.equal(h.target(), null);
  tournament.checkInEnabled = true;
  tournament.viewer.canAdmin = false;
  assert.equal(h.target(), null);
});

test("anonymous pairing uses 5s during choices, 10s during games, and stops on completion", () => {
  const h = policy({ me: null, view: "teamPairing", selectedTeamMatchId: 7, teamPairingDetail: { tournament: { status: "in_progress" }, teamMatch: { phase: "shield_selection" } } });
  assert.equal(h.target().interval, 5000);
  h.state.teamPairingDetail.teamMatch.phase = "in_progress";
  assert.equal(h.target().interval, 10000);
  h.state.teamPairingDetail.teamMatch.phase = "completed";
  assert.equal(h.target(), null);
});

test("my games, game status and admin live views poll; editing and static views do not", () => {
  const h = policy();
  assert.equal(h.target().interval, 15000);
  h.state.view = "gameDetail";
  h.state.selectedGameId = 7;
  assert.equal(h.target().interval, 10000);
  h.game({ id: 7, status: "completed" });
  assert.equal(h.target(), null);
  h.state.me.isAdmin = true;
  h.state.view = "games";
  h.state.gamesTab = "sessions";
  assert.equal(h.target().interval, 15000);
  h.state.gamesTab = "history";
  assert.equal(h.target(), null);
  Object.assign(h.state, { view: "tournaments", tournamentsTab: "admin", adminTournamentMode: "detail", selectedTournamentId: 1,
    adminTournamentDetail: { tournament: { status: "in_progress" } } });
  assert.equal(h.target().interval, 5000);
  for (const tab of ["settings", "participants", "tables"]) {
    h.state.tournamentInfoTab = tab;
    assert.equal(h.target(), null);
  }
  for (const view of ["top", "profile", "player", "teams", "statistics", "challenge", "documentation", "feedback"]) {
    h.state.view = view;
    assert.equal(h.target(), null);
  }
  h.state.view = "play";
  h.root.querySelector = () => null;
  assert.equal(h.target(), null);
});

// Live updates patch the DOM in place, so the same node is wired again after
// every update. A handler added with addEventListener would then run once per
// update that the page has received.
function retainedNode(dataset) {
  const handlers = new Set();
  return {
    dataset, isConnected: true, disabled: false,
    addEventListener: (type, handler) => { if (type === "click") handlers.add(handler); },
    removeEventListener: (type, handler) => { if (type === "click") handlers.delete(handler); },
    click: () => Promise.all([...handlers].map(handler => handler()))
  };
}

test("roster links wired on every live update open the roster once", async () => {
  const link = retainedNode({ rosterProfileLink: "7" });
  const opened = [];
  const wire = new Function("onLive", "openRosterProfile",
    `${source.match(/function wireRosterLinks\([^\n]*\) \{[\s\S]*?\n\}/)[0]}; return wireRosterLinks;`)(on, id => opened.push(id));
  const root = { querySelectorAll: () => [link] };
  wire(root); wire(root); wire(root);
  await link.click();
  assert.deepEqual(opened, ["7"]);
});

test("the pairing undo button wired on every live update sends one request", async () => {
  const body = source.match(/document\.querySelectorAll\("\[data-team-match-undo\]"\)\.forEach\(\(button\) => \{[\s\S]*?\n  \}\);/)[0];
  const button = retainedNode({ teamMatchUndo: "5", revision: "3", resetsResults: "false" });
  const requests = [];
  const wire = new Function("document", "onLive", "confirmAction", "t", "submitTeamPairingAction", "setMessage", "data", "options", body);
  const run = () => wire({ querySelectorAll: () => [button] }, on, async () => true, key => key,
    async (data, options, url, payload) => { requests.push([url, payload]); }, () => {}, { tournament: { id: 9 } }, {});
  run(); run(); run();
  await button.click();
  assert.deepEqual(requests, [["/api/tournaments/9/team-matches/5/undo", { revision: 3, confirmResultsReset: false }]]);
});

test("an unchanged feed that returns the object on screen is not serialised", async () => {
  let serialised = 0;
  const detail = { rounds: [1, 2, 3], toJSON() { serialised += 1; return { rounds: this.rounds }; } };
  const h = liveHarness({ fetch: () => h.response });
  h.current.snapshot = detail;
  h.response = detail;
  await h.controller.run();
  await h.controller.run();
  assert.equal(serialised, 0);
  assert.deepEqual(h.renders, []);
  // A different object still goes through the comparison: equal content is left alone, new content renders.
  h.response = { rounds: [1, 2, 3] };
  await h.controller.run();
  assert.deepEqual(h.renders, []);
  h.response = { rounds: [1, 2, 3, 4] };
  await h.controller.run();
  assert.deepEqual(h.renders, [{ rounds: [1, 2, 3, 4] }]);
});
