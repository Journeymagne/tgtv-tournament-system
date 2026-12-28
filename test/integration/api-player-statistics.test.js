const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { migrate } = require("../../src/db/migrate");
const users = require("../../src/db/repositories/users");
const games = require("../../src/db/repositories/games");
const tournaments = require("../../src/api/tournaments");
const { get } = require("../../src/api/player-statistics");
const routes = require("../../src/api/routes-tournaments");

let pool, client, admin, alpha, beta;
const user = (name, isAdmin = false) => users.insert(client, { name, passwordHash: "test-only", registerNickname: "",
  telegramContact: "@secret", rating: 1000, isAdmin });
const scores = (a, b) => ({ [a]: { crit: 6, kill: 5, tac: 4, primary: "crit", primaryBonus: 3, total: 18, faction: "Kasrkin", tacOp: "Plant Banner" },
  [b]: { crit: 1, kill: 1, tac: 1, primary: "kill", primaryBonus: 1, total: 4, faction: "Legionaries", tacOp: "Retrieval" } });
async function played({ date, venueMode = "tts", winnerId = alpha.id }) {
  const game = await games.insert(client, { approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [alpha.id, beta.id], venueMode });
  await games.saveFinalResult(client, game.id, { result: { winnerId, scores: scores(alpha.id, beta.id) } });
  await client.query("UPDATE games SET submitted_at=$2, venue_mode=$3 WHERE id=$1", [game.id, date, venueMode]);
  return game;
}
async function tx(fn) {
  await client.query("BEGIN");
  try { const value = await fn(); await client.query("COMMIT"); return value; }
  catch (error) { await client.query("ROLLBACK"); throw error; }
}
const read = (query = "", id = alpha.id) => get({ client, params: { id: String(id) }, query: new URLSearchParams(query) });

test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool); await migrate(pool);
});
test.after(() => pool.end());
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query("TRUNCATE accounts.users RESTART IDENTITY CASCADE");
  admin = await user("Admin", true); alpha = await user("Alpha"); beta = await user("Beta");
});
test.afterEach(() => client.release());

test("guests read a player's statistics, filtered by venue and Elo season", async () => {
  await played({ date: "2026-12-10T00:00:00Z" });
  await played({ date: "2026-12-11T00:00:00Z", venueMode: "irl", winnerId: beta.id });
  await played({ date: "2026-10-01T00:00:00Z" });
  const all = await read();
  assert.deepEqual([all.games, all.wins, all.losses, all.bestStreak], [3, 2, 1, 2]);
  assert.deepEqual(all.score, { games: 3, own: 18, opponent: 4 });
  assert.deepEqual(all.rivals.map(row => [row.userId, row.name, row.games]), [[beta.id, "Beta", 3]]);
  assert.equal((await read("venue=irl")).games, 1);
  assert.equal((await read("season=approved-ops-2026")).games, 2);
  assert.equal((await read("season=approved-ops-2025&venue=tts")).games, 1);
  assert.equal((await read("", beta.id)).wins, 1);
  assert.doesNotMatch(JSON.stringify(all), /secret|passwordHash|telegram/i);
  const route = routes.find(route => route.path === "/api/users/:id/statistics");
  assert.equal(route.auth, "none");
  assert.equal(route.loadUser, true);
  assert.deepEqual(all.recentGames.map(game => game.outcome), ["losses", "wins", "wins"]);
  assert.equal(all.recentGames[0].playedAt, "2026-12-11T00:00:00.000Z");
});

test("unknown filters and players are refused", async () => {
  await assert.rejects(read("venue=moon"), { status: 400 });
  await assert.rejects(read("season=kt21"), { status: 400 });
  await assert.rejects(read("", 999999), { status: 404 });
  await assert.rejects(read("", "abc"), { status: 404 });
});

test("results of an unpublished tournament are not disclosed", async () => {
  const created = await tx(() => tournaments.createAdmin({ client, user: admin, body: {
    approvedOpsId: "approved-ops-2025", name: "Stats cup", description: "Public test tournament.", gameSystem: "Warhammer 40k Kill Team",
    startsAt: "2026-10-01T10:00:00Z", rulesSummary: "Test rules", rulesLink: "https://example.com/rules",
    format: "swiss", swissRoundCount: 1, ratingPolicy: "unranked", venueMode: "irl" } }));
  const id = created.body.tournament.id, params = { id: String(id) };
  await tx(() => tournaments.publishAdmin({ client, user: admin, params, body: { status: "registration_open" } }));
  for (const person of [alpha, beta, await user("Extra A"), await user("Extra B")]) {
    await tx(() => tournaments.addParticipant({ client, user: admin, params, body: { userId: person.id, faction: "Kasrkin" } }));
  }
  await tx(() => tournaments.closeRegistration({ client, user: admin, params }));
  await tx(() => tournaments.generateNextRoundAdmin({ client, user: admin, params }));
  const view = await tx(() => tournaments.startAdmin({ client, user: admin, params }));
  const match = view.rounds[0].matches.find(item => [item.participantA.userId, item.participantB.userId].includes(alpha.id));
  const other = match.participantA.userId === alpha.id ? match.participantB.userId : match.participantA.userId;
  await tx(() => tournaments.saveMatchResultAdmin({ client, user: admin, params: { ...params, matchId: String(match.id) },
    body: { scores: scores(alpha.id, other) } }));
  const visible = await read();
  assert.equal(visible.games, 1);
  assert.equal(visible.teams[0].name, "Kasrkin");
  await client.query("UPDATE tournaments SET status='draft' WHERE id=$1", [id]);
  assert.equal((await read()).games, 0);
});
