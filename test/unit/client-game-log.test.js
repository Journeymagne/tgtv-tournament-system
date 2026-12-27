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
