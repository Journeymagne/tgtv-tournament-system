const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
require("../helpers/shared-rules-global");
const gameData = require("../../public/game-data");
const { createHandler, statisticsGame } = require("../../src/api/statistics-games");

const app = fs.readFileSync(require.resolve("../../public/app.js"), "utf8");
const sourceOf = name => {
  const code = app.match(new RegExp(`function ${name}\\([^]*?\\r?\\n\\}`))?.[0];
  assert.ok(code, name);
  return code;
};
const screen = new Function("KTCustomKillTeams", "canonicalKillTeamName", "statsTeamFilterMatchesWithFilters", `
  ${["killTeamOfScore", "gameScoreEntries", "killTeamWinrateSummary", "tacOpWinrateSummary", "teamDetailSummary", "withWinRate",
    "formatAverage", "statRowSort", "gameStatisticsValues", "approvedTotal"].map(sourceOf).join("\n")}
  return { killTeamWinrateSummary, tacOpWinrateSummary, teamDetailSummary, gameStatisticsValues, approvedTotal };`)(
  require("../../public/custom-kill-teams"), value => value || "", () => true);

const score = (faction, extra = {}) => ({ faction, tacOp: "Plant Banner", tac: 4, crit: 3, kill: 5, primary: "tac", primaryBonus: 2,
  primaryScore: 4, total: 14, ...extra });
function game(id, extra = {}) {
  return { id, publicId: "game_" + id, status: "completed", sourceType: "challenge", venueMode: "tts",
    submittedAt: `2026-12-0${id}T12:00:00.000Z`, createdAt: "2026-12-01T00:00:00.000Z", approvedOpsId: "approved-ops-2026",
    resultRevision: "a".repeat(64), playerIds: [1, 2], pendingResult: null,
    players: [{ id: 1, userId: 1, name: "Alpha", telegramContact: "@alpha", avatarUrl: "/a", rating: 1000 },
      { id: 2, userId: 2, name: "Beta", telegramContact: "@beta", avatarUrl: null, rating: 990 }],
    elo: { k: 32, 1: { before: 1000, after: 1016, delta: 16 }, 2: { before: 1000, after: 984, delta: -16 }, combined: { 1: { delta: 16 } } },
    result: { winnerId: 1, confirmedAt: "2026-12-05T00:00:00.000Z", confirmedBy: 2, killzone: { killzone: "Volkus 2026" },
      scores: { 1: score("Kasrkin"), 2: score("Legionaries", { tac: 1, primary: "crit", total: 9 }) } }, ...extra };
}
const guest = id => ({ id, userId: null, name: "Guest", faction: "Kommandos", hasProfile: false, isProxy: false });
const games = [
  game(5),
  game(4, { sourceType: "tournament_match", venueMode: "irl", players: [guest(-7), { id: 2, userId: 2, name: "Beta", hasProfile: true }],
    tournament: { id: 9, name: "Cup", seasonId: "2026-q4-ao-2026", approvedOpsId: "approved-ops-2025", description: "Long text" },
    tournamentMatch: { id: 1, roundNumber: 3, participantA: {} }, elo: null,
    result: { winnerId: null, scores: { "-7": { tacOp: "Flank", tac: 0, total: 0 }, 2: score("Legionaries") } } }),
  game(3, { sourceType: "team_match_game", teamMatch: { roundNumber: 2 }, players: [{ id: 1, name: "Alpha" }, { id: 2, name: "Beta" }] }),
  game(2, { result: { winnerId: 1, technical: true, scores: { 1: score("Kasrkin"), 2: score("Legionaries") } } }),
  game(1, { result: { winnerId: 2, scores: { 1: score("Kasrkin", { primaryBonus: null }), 2: score("Legionaries") } } })
];

test("the light statistics games give the same tables, team pages and seasons as complete games", () => {
  const light = JSON.parse(JSON.stringify(games.map(statisticsGame)));
  assert.deepEqual(screen.killTeamWinrateSummary(light), screen.killTeamWinrateSummary(games));
  assert.deepEqual(screen.tacOpWinrateSummary(light), screen.tacOpWinrateSummary(games));
  for (const team of ["Kasrkin", "Legionaries", "Kommandos"]) {
    const [expected, actual] = [games, light].map(list => {
      const detail = screen.teamDetailSummary(team, list);
      return { ...detail, recentGames: detail.recentGames.map(row => ({ id: row.game.id, result: row.result, team: row.opponentTeam,
        player: row.player.name, opponent: row.opponent.name, score: screen.approvedTotal(row.score), other: screen.approvedTotal(row.opponentScore),
        sort: screen.gameStatisticsValues(row.game, row.player.userId ?? row.player.id) })) };
    });
    assert.ok(expected.recentGames.length, team);
    assert.deepEqual(actual, expected);
  }
  for (const season of gameData.seasons) {
    assert.deepEqual(light.map(item => gameData.gameInSeason(item, season)), games.map(item => gameData.gameInSeason(item, season)));
  }
  assert.deepEqual(light.map(item => gameData.opsForGame(item).id), games.map(item => gameData.opsForGame(item).id));
});

test("contacts, avatars, descriptions and pairing details stay out of the light answer", () => {
  assert.doesNotMatch(JSON.stringify(games.map(statisticsGame)),
    /telegram|avatar|rating|description|resultRevision|confirmedBy|killzone|combined|participantA/i);
});

test("games outside team statistics are left out by the server", async () => {
  const list = createHandler({ loadCompleted: async () => ({ games: [game(1),
    game(2, { submittedAt: "2024-09-30T00:00:00Z" }), game(3, { result: { scores: { 1: { total: 0 }, 2: { total: 0 } } } }),
    game(4, { result: { historicalSeries: true } }), game(5, { result: { historicalNoStats: true } }), game(6, { result: null })] }) });
  assert.deepEqual((await list({})).body.games.map(item => item.id), [1]);
});

test("one load serves everyone for a minute, and a failed load is not remembered", async () => {
  let now = 0, loads = 0, fail = true;
  const list = createHandler({ clock: () => now, loadCompleted: async () => {
    loads++;
    if (fail) throw Error("database unavailable");
    return { games: [game(loads)] };
  } });
  await assert.rejects(list({}), /database unavailable/);
  fail = false;
  const [first, second] = await Promise.all([list({}), list({})]);
  assert.equal(loads, 2);
  assert.equal(first.body.games, second.body.games);
  assert.equal(first.headers["Cache-Control"], "public, max-age=60");
  now = 59_000;
  assert.equal((await list({})).headers["Cache-Control"], "public, max-age=1");
  assert.equal(loads, 2);
  now = 60_000;
  assert.equal((await list({})).body.games[0].id, 3);
  assert.equal(loads, 3);
});

test("the screen loads the light games, keeps the last ones on failure and reports the error", async () => {
  const state = { statisticsGames: null, statisticsError: "" }, paths = [];
  let fail = false;
  const load = new Function("state", "api", `async ${sourceOf("loadStatisticsGames")}; return loadStatisticsGames;`)(state, async path => {
    paths.push(path);
    if (fail) throw Error("offline");
    return { games: [{ id: 1 }] };
  });
  await load();
  assert.deepEqual([paths, state], [["/api/statistics/games"], { statisticsGames: [{ id: 1 }], statisticsError: "" }]);
  fail = true;
  await load();
  assert.deepEqual(state, { statisticsGames: [{ id: 1 }], statisticsError: "offline" });
});

test("totals are counted once per selection and again after the games change", () => {
  const state = { statisticsGames: [1] };
  let counted = 0;
  const remembered = new Function("state", `${sourceOf("rememberedStatistics")}; return rememberedStatistics;`)(state);
  const read = key => remembered(key, () => ++counted);
  assert.deepEqual([read(["teams", "tts"]), read(["teams", "tts"]), read(["teams", "irl"]), read(["teams", "tts"])], [1, 1, 2, 1]);
  state.statisticsGames = [1, 2];
  assert.deepEqual([read(["teams", "tts"]), read(["teams", "tts"])], [3, 3]);
});

test("the venue switch redraws only the open section and keeps focus on the pressed tab", async () => {
  const state = { statisticsVenue: "combined", selectedStatisticsTeam: "Kasrkin" }, calls = [];
  let click;
  const button = { dataset: { venueTab: "statistics", venue: "irl" }, addEventListener: (_type, handler) => { click = handler; } };
  new Function("state", "document", "syncAppHash", "renderContent", "renderShell", `${sourceOf("wireVenueTabs")}; wireVenueTabs();`)(
    state, { querySelectorAll: () => [button], querySelector: selector => ({ focus: options => calls.push([selector, options]) }) },
    () => calls.push("address"), () => calls.push("content"), () => calls.push("whole page"));
  await click();
  assert.deepEqual(state, { statisticsVenue: "irl", selectedStatisticsTeam: null });
  assert.deepEqual(calls, ["address", "content", ['[data-venue-tab="statistics"][data-venue="irl"]', { preventScroll: true }]]);
});

test("the Statistics page and the tier list panel show the same record, players and averages", () => {
  const { aggregateTeam } = require("../../src/domain/kill-team-statistics");
  for (const team of ["Kasrkin", "Legionaries", "Kommandos"]) {
    const panel = aggregateTeam(team, games, { id: "all" }), page = screen.teamDetailSummary(team, games);
    for (const field of ["games", "wins", "losses", "draws", "mirrorGames", "winRate"]) assert.equal(page[field], panel[field], team + " " + field);
    assert.deepEqual(page.players.map(({ name, games, wins, rank, wilsonScore }) => ({ name, games, wins, rank, wilsonScore })),
      panel.topPlayers.map(({ name, games, wins, rank, wilsonScore }) => ({ name, games, wins, rank, wilsonScore })));
  }
  const panel = new Map(["Kasrkin", "Legionaries", "Kommandos"].flatMap(team => aggregateTeam(team, games, { id: "all" }).topTacOps)
    .map(row => [row.name, 0]));
  for (const team of ["Kasrkin", "Legionaries", "Kommandos"]) {
    for (const row of aggregateTeam(team, games, { id: "all" }).topTacOps) panel.set(row.name, panel.get(row.name) + row.games);
  }
  assert.deepEqual(Object.fromEntries(screen.tacOpWinrateSummary(games).rows.map(row => [row.tacOp, row.games])), Object.fromEntries(panel));
});
