const test = require("node:test");
const assert = require("node:assert/strict");
const { playerStatistics } = require("../../src/domain/player-statistics");

let nextId = 1;
const ops = (crit, tac, kill, primary, extra = {}) => ({ crit, tac, kill, primary,
  primaryBonus: Math.ceil({ crit, tac, kill }[primary] / 2),
  total: crit + tac + kill + Math.ceil({ crit, tac, kill }[primary] / 2), ...extra });
function game({ winnerId = 1, own = {}, other = {}, opponent = { id: 2, userId: 2, name: "Beta" }, result = {}, ...extra } = {}) {
  return { id: nextId++, status: "completed", sourceType: "challenge", submittedAt: "2026-12-10T00:00:00Z",
    players: [{ id: 1, userId: 1, name: "Alpha" }, opponent],
    result: { winnerId, scores: { 1: { faction: "Kasrkin", ...own }, [opponent.id]: { faction: "Legionaries", ...other } }, ...result }, ...extra };
}
// The repository returns the newest game first.
const count = games => playerStatistics([...games].reverse(), 1);

test("record, best streak, recent form and rivals count every public game, in playing order", () => {
  const gamma = { id: 3, userId: 3, name: "Gamma" }, guest = { id: 900, userId: null, hasProfile: false, name: "Guest" };
  const stats = count([game(), game({ winnerId: 1, result: { technical: true } }), game({ winnerId: 1, opponent: gamma }),
    game({ winnerId: 2 }), game({ winnerId: null, opponent: guest }), game({ winnerId: 1, opponent: gamma })]);
  assert.deepEqual([stats.games, stats.wins, stats.draws, stats.losses], [6, 4, 1, 1]);
  assert.equal(stats.bestStreak, 3);
  assert.deepEqual(stats.recent, ["wins", "wins", "losses", "draws", "wins"], "the latest game is the last one");
  assert.equal(stats.opponents, 2, "a guest has no account to tell them apart by");
  assert.deepEqual(stats.rivals.map(({ userId, name, games, wins, losses }) => ({ userId, name, games, wins, losses })),
    [{ userId: 2, name: "Beta", games: 3, wins: 2, losses: 1 }], "two meetings are not enough for a rival");
});

test("recent games merge all sources without changing public totals or disclosing an undated game's creation date", () => {
  const match = (day, sourceType, winnerId, extra) => game({ sourceType, winnerId, submittedAt: `2026-12-${day}T12:00:00Z`, ...extra });
  const stats = playerStatistics([
    match(28, "team_match_game", 2), match(25, "challenge", 1),
    match(24, "tournament_match", null), match(21, "challenge", 2)
  ], 1, [match(29, "manual", 2, { undated: true }), match(26, "table_game", 1)]);
  assert.equal(stats.games, 4);
  assert.equal(stats.formGames, 6);
  assert.equal(stats.bestStreak, 2);
  assert.deepEqual(stats.recentGames.map(game => game.outcome), ["losses", "losses", "wins", "wins", "draws"]);
  assert.deepEqual(stats.recentGames[0], { outcome: "losses", playedAt: null });
});

test("technical results, the previous edition and series totals stay out of teams, scores and operations", () => {
  const score = { own: ops(6, 4, 4, "crit"), other: ops(2, 2, 2, "kill") };
  const stats = count([game(score), game({ ...score, result: { technical: true } }),
    game({ ...score, submittedAt: "2023-05-01T00:00:00Z" }), game({ ...score, result: { historicalSeries: true } }),
    game({ own: { total: 0 }, other: { total: 0 }, winnerId: null })]);
  assert.equal(stats.games, 5);
  assert.deepEqual(stats.score, { games: 1, own: 17, opponent: 7 });
  assert.deepEqual(stats.teams.map(row => [row.name, row.games]), [["Kasrkin", 1]]);
  assert.equal(stats.operations.games, 1);
});

test("mirror matches count for the own team and not for matchups; most played teams come first", () => {
  const stats = count([game({ other: { faction: "Kasrkin" } }), game(), game({ winnerId: 2 }),
    game({ own: { faction: "Nemesis Claw" }, other: { faction: "Kasrkin" } }), game({ own: { faction: "" }, other: { faction: "" } })]);
  assert.deepEqual(stats.teams.map(({ name, games, wins, winRate }) => [name, games, wins, winRate]),
    [["Kasrkin", 3, 2, 67], ["Nemesis Claw", 1, 1, 100]]);
  assert.deepEqual(stats.matchups.map(({ name, games, wins }) => [name, games, wins]), [["Legionaries", 2, 1], ["Kasrkin", 1, 1]]);
});

test("archived games with a final score only count towards the score, not towards operations", () => {
  const stats = count([game({ own: ops(6, 5, 4, "crit", { tacOp: "Plant Banner" }), other: ops(2, 1, 3, "kill") }),
    game({ own: { total: 10 }, other: { total: 11 }, winnerId: 2 })]);
  assert.deepEqual(stats.score, { games: 2, own: 14, opponent: 9.5 });
  assert.deepEqual(stats.operations, { games: 1, own: { crit: 6, tac: 5, kill: 4, primary: 3 }, opponent: { crit: 2, tac: 1, kill: 3, primary: 2 } });
  assert.deepEqual(stats.tacOps.map(({ name, games, wins, avgPoints }) => [name, games, wins, avgPoints]), [["Plant Banner", 1, 1, 5]]);
});

test("yearly editions of one killzone are counted together", () => {
  const on = (killzone, extra = {}) => game({ own: { total: 14 }, other: { total: 10 }, ...extra, result: { killzone: { killzone }, ...extra.result } });
  const stats = count([on("Volkus"), on("Volkus 2025", { winnerId: 2 }), on("Volkus 2026"), on("Volkus Any"), on("Octarius 2025"),
    on("Non-specific"), on("Non-Specific Killzone"), on(""), game(), on("Octarius", { result: { technical: true } })]);
  assert.deepEqual(stats.killzones.map(({ name, games, wins, losses, avgPoints }) => [name, games, wins, losses, avgPoints]),
    [["Volkus", 4, 3, 1, 14], ["Octarius", 1, 1, 0, 14]]);
});

test("a proxy seat, an unknown player and an empty history produce no numbers", () => {
  const proxy = game();
  proxy.players[0].isProxy = true;
  const stats = playerStatistics([proxy], 1);
  assert.equal(stats.games, 0);
  assert.deepEqual(stats.score, { games: 0, own: null, opponent: null });
  assert.equal(stats.operations.own.crit, null);
  assert.deepEqual([stats.recent, stats.teams, stats.matchups, stats.tacOps, stats.killzones, stats.rivals], [[], [], [], [], [], []]);
});
