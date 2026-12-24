const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { migrate } = require("../../src/db/migrate");
const { currentSeason, seasons } = require("../../public/game-data");
const { createHandler } = require("../../src/api/kill-team-statistics");
const users = require("../../src/db/repositories/users");
const games = require("../../src/db/repositories/games");
const tournaments = require("../../src/api/tournaments");
let pool, client, admin, alpha, beta;
// Keep historical eligibility fixtures stable as the real current season advances.
const season = seasons.find(s => s.id === "2026-q3-dataslate"), oldSeason = seasons.find(s => s.id === "2026-q2-dataslate");
const createCurrentHandler = createHandler;
function historicalHandler(options = {}) { return createCurrentHandler({ ...options, getSeason: () => season, clock: () => Date.parse('2026-10-15') }); }
async function tx(fn) {
  await client.query("BEGIN");
  try { const value = await fn(); await client.query("COMMIT"); return value; }
  catch (error) { await client.query("ROLLBACK"); throw error; }
}
async function user(name, isAdmin = false) {
  return users.insert(client, { name, passwordHash: "test-only", registerNickname: "", telegramContact: "@test",
    rating: 1000, isAdmin });
}
function scores(a, b, faction = "Kasrkin") {
  return { [a]: { crit: 6, kill: 5, tac: 4, primary: "crit", faction, tacOp: "Plant Banner" },
    [b]: { crit: 1, kill: 1, tac: 1, primary: "kill", faction: "Legionaries", tacOp: "Retrieval" } };
}
async function completedChallenge(date = "2026-10-01T00:00:00Z") {
  const game = await games.insert(client, { approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [alpha.id, beta.id] });
  await games.saveFinalResult(client, game.id, { result: { winnerId: alpha.id, scores: scores(alpha.id, beta.id) } });
  await client.query("UPDATE games SET submitted_at=$2 WHERE id=$1", [game.id, date]);
  return game;
}
async function completedTournament(name, selectedSeason = season.id, faction = "Kasrkin", customAllowed = false) {
  const created = await tx(() => tournaments.createAdmin({ client, user: admin, body: {
    approvedOpsId: "approved-ops-2025", name, description: "Public test tournament.", gameSystem: "Warhammer 40k Kill Team",
    startsAt: "2026-10-01T10:00:00Z", rulesSummary: "Test rules", rulesLink: "https://example.com/rules",
    format: "swiss", swissRoundCount: 1, ratingPolicy: "unranked", seasonId: selectedSeason, venueMode: "irl", customAllowed
  } }));
  const id = created.body.tournament.id, params = { id: String(id) };
  await tx(() => tournaments.publishAdmin({ client, user: admin, params, body: { status: "registration_open" } }));
  // Swiss needs four active participants; only one match is completed.
  const extras = [await user(name + " Extra A"), await user(name + " Extra B")];
  for (const person of [alpha, beta, ...extras]) {
    await tx(() => tournaments.addParticipant({ client, user: admin, params, body: { userId: person.id, faction: person.id === alpha.id ? faction : "Legionaries" } }));
  }
  await tx(() => tournaments.closeRegistration({ client, user: admin, params }));
  await tx(() => tournaments.generateNextRoundAdmin({ client, user: admin, params }));
  const view = await tx(() => tournaments.startAdmin({ client, user: admin, params }));
  const match = view.rounds[0].matches.find(item => !item.isBye &&
    [item.participantA.userId, item.participantB.userId].includes(alpha.id));
  const a = alpha.id;
  const b = match.participantA.userId === a ? match.participantB.userId : match.participantA.userId;
  await tx(() => tournaments.saveMatchResultAdmin({ client, user: admin,
    params: { ...params, matchId: String(match.id) }, body: { scores: scores(a, b, faction) } }));
  await client.query(`UPDATE games SET submitted_at='2026-10-01T12:00:00Z'
    WHERE source_type='tournament_match' AND source_id IN (SELECT id FROM tournament_matches WHERE tournament_id=$1)`, [id]);
  return id;
}
function request(get, team = "Kasrkin") { return get({ client, query: new URLSearchParams({ team }) }); }
test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool); await migrate(pool);
});
test.after(async () => { await pool.end(); });
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query("TRUNCATE accounts.users RESTART IDENTITY CASCADE");
  admin = await user("StatsAdmin", true); alpha = await user("StatsAlpha"); beta = await user("StatsBeta");
});
test.afterEach(() => client.release());

test("guest endpoint aggregates real completed games, restricts tournament results to published current-season events", async () => {
  await completedChallenge();
  await completedChallenge("2026-08-01T00:00:00Z");
  const visible = await completedTournament("Published stats");
  const hidden = await completedTournament("Hidden stats");
  await client.query("UPDATE tournaments SET status='draft' WHERE id=$1", [hidden]);
  await completedTournament("Past season stats", oldSeason.id);
  const response = await request(historicalHandler());
  assert.equal(response.body.team, "Kasrkin");
  assert.equal(response.body.season.id, season.id);
  assert.equal(response.body.games, 2);
  assert.equal(response.body.wins, 2);
  assert.equal(response.body.topTacOps[0].name, "Plant Banner");
  assert.equal(response.body.topTacOps[0].avgPoints, 4);
  assert.ok(response.body.provisionalPlayers.length > 0);
  assert.ok([...response.body.topPlayers, ...response.body.provisionalPlayers].every(player => [alpha.id, beta.id].includes(player.userId)));
  // Tournament selection wins over date: this old timestamp is still in the current season.
  await client.query("UPDATE games SET submitted_at='2026-08-01T00:00:00Z' WHERE source_id IN (SELECT id FROM tournament_matches WHERE tournament_id=$1) AND source_type='tournament_match'", [visible]);
  assert.equal((await request(historicalHandler())).body.games, 2);
});
test("Strike Force Variel tier list statistics include its registered tournament result", async () => {
  const team = require("../../public/tierlist/catalog.json").teams.find(team => team.id === "strike-force-variel");
  assert.ok(team.statsAvailable !== false);
  assert.equal(team.statsName, "Strike Force Variel");
  assert.equal((await request(historicalHandler(), team.statsName)).body.games, 0);
  await completedTournament("Variel Open", season.id, team.statsName);
  const { body } = await request(historicalHandler(), team.statsName);
  assert.equal(body.team, team.statsName);
  assert.equal(body.games, 1);
  assert.equal(body.wins, 1);
});

test("a mixed tournament result is visible to its Studio team and excluded from its official opponent's statistics", async () => {
  const publicationId = require("node:crypto").randomUUID();
  const published = { team: { name: "Studio squad" } };
  await client.query(`INSERT INTO studio.studio_projects
    (owner_id, project_id, project, revision, publication_id, published, published_at, published_revision, approved_at)
    VALUES ($1, 'stats-fixture', $2::jsonb, 1, $3, $2::jsonb, NOW(), 1, NOW())`, [admin.id, published, publicationId]);
  const faction = require("../../public/custom-kill-teams").encode(publicationId, published.team.name);
  await completedTournament("Mixed stats", season.id, faction, true);
  const get = historicalHandler();
  const custom = (await request(get, faction)).body;
  assert.equal(custom.publicationId, publicationId);
  assert.equal(custom.games, 1);
  assert.equal(custom.wins, 1);
  const official = (await request(get, "Legionaries")).body;
  assert.equal(official.matchGames, 0);
  assert.deepEqual(official.topTacOps, []);
  assert.deepEqual(official.provisionalPlayers, []);
});

test("zero-game canonical team is valid and private account fields never enter the response", async () => {
  const response = await request(historicalHandler(), "Dragon Masters");
  assert.equal(response.body.games, 0); assert.equal(response.body.winRate, null);
  assert.deepEqual(response.body.topTacOps, []); assert.deepEqual(response.body.topPlayers, []);
  await completedChallenge();
  const full = await request(historicalHandler());
  assert.doesNotMatch(JSON.stringify(full.body), /password|telegram|registerNickname|csrfToken|email/i);
});

test("global complete and paginated game lists use the summary's published-tournament eligibility", async () => {
  await completedChallenge();
  await completedTournament("Visible global stats");
  const hidden = await completedTournament("Hidden global stats");
  await client.query("UPDATE tournaments SET status='draft' WHERE id=$1", [hidden]);
  const api = require("../../src/api/games");
  const all = await api.listCompleted({ client });
  const page = await api.listCompleted({ client, query: new URLSearchParams({ page: "1" }) });
  assert.equal(all.games.length, 2);
  assert.equal(page.games.length, 2);
  assert.equal(page.totalCompleted, 2);
  assert.ok(!all.games.some(game => game.tournament?.id === hidden));
  const { body: light } = await require("../../src/api/statistics-games").createHandler()({ client });
  assert.deepEqual(light.games.map(game => game.id), all.games.map(game => game.id));
  assert.deepEqual(light.games.map(game => game.result.winnerId), all.games.map(game => game.result.winnerId));
  assert.doesNotMatch(JSON.stringify(light), /telegram|email|registerNickname|avatar|description/i);
});
test("the public statistics route lives only in tournaments, without loading the account", () => {
  const routes = require("../../src/api/routes-tournaments");
  const route = routes.find(item => item.path === "/api/statistics/kill-team");
  assert.ok(route); assert.equal(route.auth, "none"); assert.ok(!route.loadUser);
  assert.ok(!require("../../src/api/routes-tierlists").some(item => item.path === route.path));
});

test('all-time faction qualifications are revoked by corrected results and restored by removing losses', async () => {
  const { forUser } = require('../../src/api/wilson-achievements');
  const losses = [];
  for (let i = 0; i < 11; i++) {
    const game = await completedChallenge('2026-08-01T00:00:00Z');
    if (i >= 9) {
      await client.query(`UPDATE games SET result=jsonb_set(result,'{winnerId}',to_jsonb($2::int)) WHERE id=$1`, [game.id, beta.id]);
      losses.push(game.id);
    }
  }
  const { wilsonAchievements: earned } = await forUser(client, alpha.id);
  assert.deepEqual(earned.map(a => a.threshold), [50]);
  assert.equal(earned[0].games, 11);
  assert.ok(Math.abs(earned[0].wilsonScore - 52.3014) < 0.001);
  const extraLoss = await completedChallenge('2026-11-10T00:00:00Z');
  await client.query(`UPDATE games SET result=jsonb_set(result,'{winnerId}',to_jsonb($2::int)) WHERE id=$1`, [extraLoss.id, beta.id]);
  assert.deepEqual((await forUser(client, alpha.id)).wilsonAchievements, []);
  await client.query('DELETE FROM games WHERE id=$1', [extraLoss.id]);
  assert.deepEqual((await forUser(client, alpha.id)).wilsonAchievements.map(a => a.threshold), [50]);
  const current = await request(createHandler());
  assert.equal(current.body.games, 0);
  assert.equal(current.body.topPlayers.find(p => p.userId === alpha.id).games, 11);
});

test('unpublishing a tournament revokes a qualification supported by its result', async () => {
  const { forUser } = require('../../src/api/wilson-achievements');
  for (let i = 0; i < 9; i++) await completedChallenge();
  assert.deepEqual((await forUser(client, alpha.id)).wilsonAchievements, []);
  const eventId = await completedTournament('Wilson qualification');
  assert.deepEqual((await forUser(client, alpha.id)).wilsonAchievements.map(a => a.threshold), [50, 60, 70]);
  await client.query("UPDATE tournaments SET status='draft' WHERE id=$1", [eventId]);
  assert.deepEqual((await forUser(client, alpha.id)).wilsonAchievements, []);
});

test('Q4 includes new results from a Q3 tournament and excludes them from Q3 totals', async () => {
  const id = await completedTournament('Q4 crossover', season.id);
  await client.query(`UPDATE games SET submitted_at='2026-11-08T20:00:00Z' WHERE source_type='tournament_match'
    AND source_id IN (SELECT id FROM tournament_matches WHERE tournament_id=$1)`, [id]);
  assert.equal((await request(historicalHandler())).body.games, 0);
  const current = await request(createHandler({ clock: () => Date.parse('2026-11-10') }));
  assert.equal(current.body.season.id, '2026-q4-dataslate');
  assert.equal(current.body.games, 1);
});

test('the public faction top promotes the tenth all-time game and demotes a canceled result', async () => {
  for (let i = 0; i < 9; i++) await completedChallenge('2026-08-01T00:00:00Z');
  let result = await request(createHandler());
  assert.equal(result.body.topPlayers.length, 0);
  assert.equal(result.body.provisionalPlayers[0].games, 9);
  assert.equal(result.body.provisionalPlayers[0].rank, null);
  assert.equal(result.body.provisionalPlayers[0].provisional, true);
  const tenth = await completedChallenge('2026-08-01T00:00:00Z');
  result = await request(createHandler());
  assert.equal(result.body.games, 0, 'seasonal totals do not limit all-time qualification');
  assert.equal(result.body.topPlayers[0].games, 10);
  assert.equal(result.body.topPlayers[0].rank, 1);
  assert.equal(result.body.provisionalPlayers.length, 0);
  await games.cancel(client, tenth.id);
  result = await request(createHandler());
  assert.equal(result.body.topPlayers.length, 0);
  assert.equal(result.body.provisionalPlayers[0].rank, null);
  assert.equal(result.body.provisionalPlayers[0].games, 9);
});
