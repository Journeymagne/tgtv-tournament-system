"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8").replace(/\r\n/g, "\n");
const extract = (name) => {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf("\n}\n", start) + 2);
};
const parse = (hash) => new Function("hashSegments",
  `const tournamentSlugFromLocation = () => "", sharedChallengeTokenFromHash = () => ""; ${extract("appRouteFromHash")}; return appRouteFromHash();`
)(() => hash.replace(/^#\//, "").split("/"));
const hashFor = (state) => new Function("state", "tournamentMatchIdFromGameId",
  `${extract("appHashForState")}; return appHashForState();`)(state, () => 0);
const isPublic = new Function(`${extract("publicAppRoute")}; return publicAppRoute;`)();

test("every tab of the Games section has an address that survives a reload", () => {
  for (const [hash, gamesTab] of [["#/games", "history"], ["#/games/analytics", "analytics"], ["#/games/all", "all"]]) {
    const route = parse(hash);
    assert.deepEqual(route, { view: "games", gamesTab });
    assert.equal(hashFor({ ...route, me: { id: 1 } }), hash);
  }
  assert.deepEqual(parse("#/games/add"), { view: "games", gamesTab: "history", gameLogAdd: true });
  assert.equal(parse("#/games/unknown").gamesTab, "history");
});

test("a guest reads the public list and signs in for the analytics and the form", () => {
  assert.equal(isPublic(parse("#/games")), true);
  assert.equal(isPublic(parse("#/games/all")), true);
  assert.equal(isPublic(parse("#/games/analytics")), false);
  assert.equal(isPublic(parse("#/games/add")), false);
  assert.equal(hashFor({ view: "games", gamesTab: "all", me: null }), "#/games");
});

test("the section loads the player's log, the public list or the administrator's sessions", async () => {
  const load = async (state) => {
    const calls = [];
    await new Function("state", "adminUi", "loadGames", "loadGameLog",
      `${extract("showsGameLog")}; ${extract("loadGamesSection")}; return loadGamesSection();`
    )(state, () => ({ loadAdminGames: () => calls.push("sessions") }), () => calls.push("all"), () => calls.push("log"));
    return calls;
  };
  const me = { id: 1 }, admin = { id: 1, isAdmin: true };
  assert.deepEqual(await load({ me, gamesTab: "history" }), ["log"]);
  assert.deepEqual(await load({ me, gamesTab: "analytics" }), ["log"]);
  assert.deepEqual(await load({ me, gamesTab: "all" }), ["all"]);
  assert.deepEqual(await load({ me: null, gamesTab: "history" }), ["all"]);
  assert.deepEqual(await load({ me: admin, gamesTab: "sessions", administrationContext: true }), ["sessions"]);
});

test("Back restores the filters of the game log", () => {
  assert.match(extract("navigationContextKeys"), /"gameLog"/);
  assert.match(extract("navigationContextKeys"), /"profileLog"/);
});

test("public game cards link recorded teams and players in the result, leaving hidden picks and guests alone", () => {
  const messages = require("../../public/i18n/en");
  const t = (key, values = {}) => messages[key].replace(/\{(\w+)\}/g, (_, name) => values[name]);
  const render = new Function("KTEntityLinks", "t", "state", `
    const escapeHtml = value => String(value).replaceAll("<", "&lt;"), signed = String;
    ${["gameCard", "gameCardPlayerId", "resultSummary", "pendingResultSummary", "resultHeadline", "winnerScoreText",
      "tournamentMatchLabel", "playerProfileLink"].map(extract).join("\n")}
    return game => gameCard(game, { action: "" });
  `)(require("../../public/entity-links"), t, {});
  const game = { id: 40, sourceType: "tournament_match", tournament: { name: "<Cup>" }, status: "completed",
    players: [{ id: 13, userId: 91, name: "<Winner>", faction: "Pathfinders" }, { id: 16, userId: null, name: "<Guest>", factionHidden: true }],
    result: { winnerId: 13, scores: { 13: { total: 17, faction: "Kommandos" }, 16: { total: 11, faction: "Kasrkin" } } }, elo: {} };
  const html = render(game);
  assert.equal(html.match(/#\/players\/91"/g).length, 3);
  assert.match(html, /#\/stats\/team\/Kommandos"/);
  assert.doesNotMatch(html, /#\/players\/(13|16)"|Kasrkin|Pathfinders|<Winner>|<Guest>|<Cup>/);
  const pending = render({ ...game, status: "pending_confirmation", pendingResult: { result: game.result, submittedBy: 91 } });
  assert.doesNotMatch(pending, /stats\/team|<Winner>|<Guest>/);
  assert.equal(pending.match(/#\/players\/91"/g).length, 3);
});

test("history links to the actual opponent and both teams, while the score opens a dismissible game", async () => {
  const links = require("../../public/entity-links");
  const { companionGame, gameLog } = require("../../src/domain/gamelog");
  const studio = "studio:44c594d7-d021-43a5-a120-70e085fcf0fc:Kasrkin";
  const game = companionGame({ game_id: 44, source_type: "challenge", venue_mode: "tts", played_at: new Date("2026-12-12Z"),
    own_key: 1, user_id: 8, own_faction: "Kommandos", opponent_key: 2, opponent_user_id: 17,
    opponent_name: "<Friend>", opponent_faction: studio, result: { winnerId: 1, scores: { 1: { total: 16 }, 2: { total: 11 } } } });
  const payload = { ...gameLog([game], 8, {}, { profile: true }), playerName: "Owner" };
  const panel = {}, parts = {}, dialog = {
    setAttribute() {}, showModal() { this.open = true; }, close() { this.open = false; this.onclose(); },
    remove() { this.removed = true; }, querySelector() { return null; },
    addEventListener(type, fn) { this["on" + type] = fn; }
  };
  const document = { addEventListener() {}, createElement: () => dialog, body: { append() {} } };
  const container = {
    firstElementChild: { addEventListener(type, fn) { panel[type] = fn; } },
    querySelector(selector) {
      const name = selector.match(/data-gl="(\w+)"/)[1];
      return parts[name] ||= { contains: () => false, addEventListener() {} };
    }
  };
  const window = { addEventListener() {} };
  new Function("window", "document", "fetch", "KTEntityLinks",
    fs.readFileSync(path.join(__dirname, "../../public/tournament-game-log.js"), "utf8")
  )(window, document, async url => ({ ok: true, json: async () => url === "/api/table-games" ? { waiting: [], undoable: [] } : payload }), links);
  const ui = window.KTGameLog;
  const context = { view: ui.emptyView(), userId: 7, profileId: 8, tab: "history", locale: "en", recentGamesMarkup: () => "" };
  await ui.load(context);
  ui.mount(container, context);
  function checkLinks(html) {
    for (const path of [links.teamPath("Kommandos"), links.teamPath(studio), "/tournament#/players/17"]) {
      assert.ok(html.includes('href="' + path + '"'), path);
    }
    assert.doesNotMatch(html, /<Friend>|<button[^>]*>[^<]*<a|#\/players\/2"/);
  }
  checkLinks(parts.body.innerHTML);
  assert.match(parts.body.innerHTML, /<button[^>]*data-game="c44"/);
  const button = { dataset: { game: "c44" }, closest(selector) { return selector === "[data-game]" ? this : null; } };
  panel.click({ target: button });
  assert.ok(dialog.open);
  checkLinks(dialog.innerHTML);
  assert.match(dialog.innerHTML, /#\/players\/8"/);
  dialog.onclick({ target: { closest: selector => selector.includes("a[data-app-link]") } });
  assert.ok(!dialog.open && dialog.removed);

  const analytics = { ...context, userId: 8, profileId: null, tab: "analytics" };
  await ui.load(analytics);
  ui.mount(container, analytics);
  assert.ok(parts.summary.innerHTML.includes(links.teamPath("Kommandos")));
  assert.ok(parts.body.innerHTML.includes(links.teamPath(studio)));
  assert.match(parts.body.innerHTML, /<button[^>]*data-team="Kommandos"[^>]*aria-expanded="false"/);
});

test("a shared history link opens the right profile after signing in", () => {
  const route = parse("#/players/59/history");
  assert.deepEqual(route, { view: "player", selectedPlayerId: 59, profileHistory: true });
  assert.equal(isPublic(route), false);
  assert.equal(isPublic(parse("#/players/59")), true);
  assert.equal(hashFor({ ...route, profileTab: "history", profileTabUserId: 59, playerProfile: { user: { id: 59 } } }), "#/players/59/history");
});

test("Mini App rating and source filters compose and reset with the session", async () => {
  const window = {};
  new Function("window", fs.readFileSync(path.join(__dirname, "../../public/miniapp/gamelog.js"), "utf8"))(window);
  const game = { own: { total: 13 }, other: { total: 10 }, opponent: { name: "Friend" }, outcome: "wins" };
  const games = [
    { ...game, id: "c1", source: "challenge", rating: "ranked" },
    { ...game, id: "m2", source: "manual", rating: "unranked" }
  ];
  const log = window.KTMiniGameLog.create({
    api: async () => ({ total: 2, games, options: { teams: [] }, statistics: { score: { games: 0 } } }),
    tr: String, esc: String, stat: String, heading: String, empty: String, websiteButton: String
  });
  const filter = (logFilter, value) => log.changed({ dataset: { logFilter }, value });
  await log.load([]);
  filter("rating", "ranked");
  assert.match(log.screen([]), /#log\/c1/);
  assert.doesNotMatch(log.screen([]), /#log\/m2/);
  filter("source", "manual");
  assert.doesNotMatch(log.screen([]), /#log\/[cm]/);
  filter("rating", "unranked");
  assert.match(log.screen([]), /#log\/m2/);
  log.reset();
  await log.load([]);
  assert.match(log.screen([]), /#log\/c1[\s\S]*#log\/m2/);
});
