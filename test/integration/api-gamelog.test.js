const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { migrate } = require("../../src/db/migrate");
const users = require("../../src/db/repositories/users");
const games = require("../../src/db/repositories/games");
const api = require("../../src/api/gamelog");
const profile = require("../../src/api/player-statistics");
const tournaments = require("../../src/api/tournaments");

const pack = require("../../public/game-data").approvedOpsPacks["approved-ops-2025"];

let pool, client, admin, alpha, beta;
const user = (name, isAdmin = false) => users.insert(client, { name, passwordHash: "test-only", registerNickname: "",
  telegramContact: "@secret", rating: 1000, isAdmin });
const scores = (a, b) => ({ [a]: { crit: 6, kill: 5, tac: 4, primary: "crit", primaryBonus: 3, total: 18, faction: "Kasrkin", tacOp: "Plant Banner" },
  [b]: { crit: 1, kill: 1, tac: 1, primary: "kill", primaryBonus: 1, total: 4, faction: "Legionaries", tacOp: "Retrieval" } });
async function played(date, winnerId = alpha.id) {
  const game = await games.insert(client, { approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [alpha.id, beta.id], venueMode: "tts" });
  await games.saveFinalResult(client, game.id, { result: { winnerId, scores: scores(alpha.id, beta.id) } });
  await client.query("UPDATE games SET submitted_at=$2 WHERE id=$1", [game.id, date]);
  return game.id;
}
async function tx(fn) {
  await client.query("BEGIN");
  try { const value = await fn(); await client.query("COMMIT"); return value; }
  catch (error) { await client.query("ROLLBACK"); throw error; }
}
function context(owner, body = {}, id, query = "") {
  const req = { headers: { cookie: "sid=gamelog-" + owner.id, host: "localhost:3000", origin: "http://localhost:3000", "x-gamelog-account": String(owner.id) }, socket: {} };
  req.headers["x-csrf-token"] = api.csrfToken(req);
  return { client, user: owner, req, body, params: { id: String(id) }, query: new URLSearchParams(query) };
}
const log = async (owner = alpha, query = "") => (await api.list(context(owner, {}, "", query))).body;
const manual = (overrides = {}) => ({ playedOn: "2026-12-12", venueMode: "irl", approvedOpsId: "approved-ops-2025", team: "Kommandos",
  opponentTeam: "Pathfinders", opponentName: "Friend", killzone: "", critOp: pack.critOpOptions[0], tacOp: pack.tacOpOptions[0], crit: 4, tac: 3, kill: 5, primary: "kill",
  opponentScore: 10, note: "", ...overrides });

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

test("existing Companion games are in every player's log and equal the public statistics", async () => {
  await played("2026-12-10T00:00:00Z");
  const id = await played("2026-12-11T00:00:00Z", beta.id);
  for (const player of [alpha, beta]) {
    const { games: list, statistics } = await log(player);
    const expected = (await profile.get({ client, params: { id: String(player.id) }, query: new URLSearchParams() })).body
      ?? await profile.get({ client, params: { id: String(player.id) }, query: new URLSearchParams() });
    assert.equal(list.length, 2); assert.equal(list[0].gameId, id);
    for (const key of ["games", "wins", "draws", "losses", "score", "bestStreak", "recent"]) assert.deepEqual(statistics[key], expected[key], key);
  }
  assert.doesNotMatch(JSON.stringify(await log()), /secret|passwordHash/i);
  // A corrected result reaches the log without any copy or sync.
  await client.query("UPDATE games SET result = jsonb_set(result, '{winnerId}', $2::jsonb) WHERE id = $1", [id, String(alpha.id)]);
  assert.equal((await log()).statistics.wins, 2);
});

test("games of an unpublished tournament stay out of the log", async () => {
  const { body } = await tx(() => tournaments.createAdmin({ client, user: admin, body: {
    approvedOpsId: "approved-ops-2025", name: "Log cup", description: "Public test tournament.", gameSystem: "Warhammer 40k Kill Team",
    startsAt: "2026-10-01T10:00:00Z", rulesSummary: "Test rules", rulesLink: "https://example.com/rules",
    format: "swiss", swissRoundCount: 1, ratingPolicy: "unranked", venueMode: "irl" } }));
  const id = body.tournament.id, params = { id: String(id) };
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
  const [game] = (await log()).games;
  assert.equal(game.source, "tournament"); assert.equal(game.tournament.name, "Log cup"); assert.equal(game.tournament.round, 1);
  assert.equal(game.venue, "irl");
  await client.query("UPDATE tournaments SET status='draft' WHERE id=$1", [id]);
  assert.equal((await log()).total, 0);
});

test("a finished tournament gives its registered team to games without one, in the log and the profile", async () => {
  const id = await played("2026-12-10T00:00:00Z");
  const { rows: [event] } = await client.query(`INSERT INTO tournaments(slug, name, status, format, participant_mode)
    VALUES ('old-cup', 'Old cup', 'completed', 'swiss', 'individual') RETURNING id`);
  const seat = async (person, factions) => (await client.query(`INSERT INTO tournament_participants(tournament_id, user_id, status, faction, factions, source, display_name, display_name_key)
    VALUES ($1, $2, 'finished', $3, $4, 'admin_manual', $5, lower($5)) RETURNING id`, [event.id, person.id, factions[0] || "", factions, person.name])).rows[0].id;
  const seats = { [alpha.id]: await seat(alpha, ["Kommandos"]), [beta.id]: await seat(beta, ["Pathfinders", "Legionaries"]) };
  for (const [userId, participant] of Object.entries(seats)) {
    await client.query("UPDATE game_participants SET tournament_participant_id = $3, faction_snapshot = '' WHERE game_id = $1 AND user_id = $2", [id, userId, participant]);
  }
  const saved = async () => (await client.query("SELECT result FROM games WHERE id = $1", [id])).rows[0].result;
  const teams = async person => (await profile.get({ client, params: { id: String(person.id) }, query: new URLSearchParams() })).teams.map(team => team.name);
  assert.deepEqual([(await log()).games[0].team, (await log()).games[0].teamFromRegistration], ["Kasrkin", false], "a saved team always comes first");
  assert.deepEqual(await teams(alpha), ["Kasrkin"]);

  await client.query("UPDATE games SET result = result #- ARRAY['scores', $2, 'faction'] #- ARRAY['scores', $3, 'faction'] WHERE id = $1", [id, String(alpha.id), String(beta.id)]);
  const before = await saved(), { games: [game], statistics } = await log();
  assert.deepEqual([game.team, game.teamFromRegistration], ["Kommandos", true]);
  assert.deepEqual([game.opponentTeam, game.opponentTeamFromRegistration], ["", false], "two registered teams do not say which one was played");
  assert.deepEqual(statistics.teams.map(team => team.name), ["Kommandos"]);
  assert.deepEqual(await teams(alpha), ["Kommandos"]); assert.deepEqual(await teams(beta), []);
  assert.deepEqual(await saved(), before, "the saved result is not rewritten");

  await client.query("UPDATE tournaments SET status = 'in_progress' WHERE id = $1", [event.id]);
  assert.equal((await log()).games[0].team, "", "a running tournament may still hide its teams");
  assert.deepEqual(await teams(alpha), []);
});

test("a player names the own team only where the tournament has none, and only the log shows it", async () => {
  const id = await played("2026-12-10T00:00:00Z"), save = (body, owner = alpha) => tx(() => api.note(context(owner, body, id)));
  await assert.rejects(save({ note: "", team: "Kommandos" }), { status: 409 }, "a saved team cannot be replaced");
  await client.query("UPDATE games SET result = result #- ARRAY['scores', $2, 'faction'] WHERE id = $1", [id, String(alpha.id)]);
  await client.query("UPDATE game_participants SET faction_snapshot = '' WHERE game_id = $1", [id]);
  const shown = async (owner = alpha) => { const { games: [game], statistics } = await log(owner); return [game.team, game.teamEditable, game.note, statistics.teams.length]; };
  assert.deepEqual(await shown(), ["", true, "", 0]);
  await assert.rejects(save({ note: "", team: "Unknown" }), { status: 400 });
  await assert.rejects(save({ note: "", team: "Kommandos" }, await user("Outsider")), { status: 404 });
  await save({ note: "", team: "Kommandos" });
  assert.deepEqual(await shown(), ["Kommandos", true, "", 1]);
  assert.equal((await log(alpha, "team=" + encodeURIComponent((await log()).games[0].teamKey))).games.length, 1);
  assert.equal((await log(beta)).games[0].opponentTeam, "", "the opponent does not see the private entry");
  const publicTeams = async () => { const view = await profile.get({ client, params: { id: String(alpha.id) }, query: new URLSearchParams() }); return (view.body ?? view).teams; };
  assert.deepEqual(await publicTeams(), []);
  await save({ note: "Lost the centre" });
  assert.deepEqual(await shown(), ["Kommandos", true, "Lost the centre", 1], "a note alone keeps the team");
  await client.query("UPDATE games SET result = jsonb_set(result, ARRAY['scores', $2, 'faction'], '\"Kasrkin\"') WHERE id = $1", [id, String(alpha.id)]);
  assert.deepEqual(await shown(), ["Kasrkin", false, "Lost the centre", 1], "the tournament record wins");
  await client.query("UPDATE games SET result = result #- ARRAY['scores', $2, 'faction'] WHERE id = $1", [id, String(alpha.id)]);
  await save({ note: "", team: "" });
  assert.deepEqual(await shown(), ["", true, "", 0]);
  assert.equal((await client.query("SELECT 1 FROM gamelog.game_notes")).rowCount, 0);
});

test("players and admins can read the full profile log but never private notes or team overrides", async () => {
  const id = await played("2026-12-10T00:00:00Z");
  await client.query("UPDATE games SET result = result #- ARRAY['scores', $2, 'faction'], elo=$3 WHERE id=$1",
    [id, String(alpha.id), { [alpha.id]: { before: 1000, after: 1000, delta: 0 }, [beta.id]: { after: 1000, fixed: true } }]);
  await client.query("UPDATE game_participants SET faction_snapshot='' WHERE game_id=$1", [id]);
  await tx(() => api.note(context(alpha, { note: "hidden note", team: "Blooded" }, id)));
  const { body: { id: manualId } } = await tx(() => api.create(context(alpha, manual({ note: "private memo" }))));
  assert.equal((await log(alpha, "rating=ranked")).games[0].team, "Blooded");
  assert.equal((await log(beta, "rating=ranked")).games.length, 0);
  const read = (viewer, query = "", userId = alpha.id) => api.profile(context(viewer, {}, userId, query));
  for (const viewer of [beta, admin]) {
    const { body, headers } = await read(viewer);
    assert.equal(body.accountId, viewer.id);
    assert.equal(headers["Cache-Control"], "no-store");
    assert.equal(body.playerName, "Alpha");
    assert.equal(body.total, 2);
    const other = await profile.get({ client, user: viewer, params: { id: alpha.id } });
    assert.equal(other.recentGames.length, 1, "viewing another profile keeps the public record");
    assert.deepEqual(body.games.map(g => [g.source, g.rating]), [["manual", "unranked"], ["challenge", "ranked"]]);
    assert.doesNotMatch(JSON.stringify(body), /hidden note|private memo|Blooded|secret|teamEditable|manualId|revision|csrfToken|"note"/);
    const { body: filtered } = await read(viewer, "rating=unranked&source=manual");
    assert.equal(filtered.statistics.games, 1);
    assert.equal(filtered.games[0].own.total, 15);
    assert.equal((await read(viewer, "rating=ranked&source=manual")).body.games.length, 0);
    await assert.rejects(tx(() => api.remove(context(viewer, { revision: 1 }, manualId))), { status: 404 });
  }
  await assert.rejects(api.profile({ user: null }), { status: 401 });
  await assert.rejects(read(beta, "", 99999), { status: 404 });
  await assert.rejects(read(beta, "", "99999999999"), { status: 404 });
  const stats = query => profile.get({ client, user: alpha, params: { id: alpha.id }, query: new URLSearchParams(query) });
  const full = await stats("");
  assert.equal(full.games, 1, "manual results stay out of the public totals");
  assert.equal(full.bestStreak, 2);
  assert.deepEqual(full.recentGames, (await log()).games.map(({ outcome, playedAt }) => ({ outcome, playedAt })));
  assert.equal((await stats("venue=irl")).recentGames.length, 1);
  assert.equal((await stats("season=approved-ops-2025")).recentGames.length, 0);
  assert.equal((await profile.get({ client, params: { id: alpha.id } })).recentGames.length, 1);
  assert.doesNotMatch(JSON.stringify(full), /hidden note|private memo|Blooded|secret|manualId/);
  assert.equal((await log()).games[0].note, "private memo");
});

test("a manual game changes only its owner's log and keeps Elo", async () => {
  const { body: { id } } = await tx(() => api.create(context(alpha, manual())));
  const [game] = (await log()).games;
  assert.deepEqual([game.manualId, game.outcome, game.own.total, game.playedOn], [id, "wins", 15, "2026-12-12"]);
  assert.equal((await log(beta)).total, 0);
  const { rows } = await client.query("SELECT rating FROM users WHERE id=$1", [alpha.id]);
  assert.equal(Number(rows[0].rating), 1000);
  const shown = await profile.get({ client, params: { id: String(alpha.id) }, query: new URLSearchParams() });
  assert.equal((shown.body ?? shown).games, 0);
  for (const call of [() => api.update(context(beta, manual({ revision: 1 }), id)), () => api.remove(context(beta, { revision: 1 }, id))]) {
    await assert.rejects(tx(call), { status: 404 });
  }
});

test("linking a Companion opponent does not change their log or rating", async () => {
  const find = async (q, owner = alpha) => (await api.players(context(owner, {}, "", "q=" + encodeURIComponent(q)))).body.players;
  assert.deepEqual(await find("BET"), [{ id: beta.id, name: "Beta" }]);
  const cyrillic = await user("Журавль");
  assert.deepEqual(await find("ЖУР"), [{ id: cyrillic.id, name: "Журавль" }]);
  assert.deepEqual(await find("alp"), [], "the player is not offered as the own opponent");
  assert.deepEqual(await find("b"), []); assert.deepEqual(await find("%%"), []); assert.deepEqual(await find("secret"), []);
  const { body: { id } } = await tx(() => api.create(context(alpha, manual({ opponentName: "anything", opponentUserId: beta.id }))));
  const opponent = async () => (await log()).games[0].opponent;
  assert.deepEqual(await opponent(), { name: "Beta", userId: beta.id });
  assert.equal((await log(beta)).total, 0);
  assert.deepEqual((await client.query("SELECT DISTINCT rating FROM users")).rows.map(row => Number(row.rating)), [1000]);
  await assert.rejects(tx(() => api.create(context(alpha, manual({ opponentUserId: alpha.id })))), { status: 400 });
  await assert.rejects(tx(() => api.create(context(alpha, manual({ opponentUserId: 999 })))), { status: 400 });
  await tx(() => api.update(context(alpha, manual({ opponentName: "Someone else", revision: 1 }), id)));
  assert.deepEqual(await opponent(), { name: "Someone else", userId: null });
  await tx(() => api.update(context(alpha, manual({ opponentUserId: beta.id, revision: 2 }), id)));
  await client.query("DELETE FROM users WHERE id = $1", [beta.id]);
  assert.deepEqual(await opponent(), { name: "Beta", userId: null }, "the name survives a deleted account");
});

test("only the opponent, the score and the operations are required", async () => {
  await played("2026-12-10T00:00:00Z");
  const { opponentName, crit, tac, kill, primary, opponentScore } = manual();
  const { packs, defaultPack } = api.catalog().body, current = packs.find(item => item.id === defaultPack);
  const [critOp] = current.critOpOptions, [tacOp] = current.tacOpOptions;
  await tx(() => api.create(context(alpha, { opponentName, critOp, tacOp, crit, tac, kill, primary, opponentScore })));
  const { games: list } = await log(), game = list.find(item => item.manualId);
  assert.deepEqual([game.playedAt, game.venue, game.team, game.own.total], [null, "", "", 15]);
});

test("a stale revision cannot overwrite or delete a changed game", async () => {
  const { body: { id } } = await tx(() => api.create(context(alpha, manual())));
  await tx(() => api.update(context(alpha, manual({ opponentScore: 20, revision: 1 }), id)));
  assert.equal((await log()).games[0].outcome, "losses");
  await assert.rejects(tx(() => api.update(context(alpha, manual({ revision: 1 }), id))), { status: 409 });
  await assert.rejects(tx(() => api.remove(context(alpha, { revision: 1 }, id))), { status: 409 });
  await tx(() => api.remove(context(alpha, { revision: 2 }, id)));
  assert.equal((await log()).total, 0);
  await assert.rejects(tx(() => api.remove(context(alpha, { revision: 2 }, id))), { status: 404 });
});

test("notes belong to one account and only to its own games", async () => {
  const id = await played("2026-12-10T00:00:00Z"), outsider = await user("Outsider");
  await tx(() => api.note(context(alpha, { note: "Hold the centre" }, id)));
  assert.equal((await log()).games[0].note, "Hold the centre");
  assert.equal((await log(beta)).games[0].note, "");
  await assert.rejects(tx(() => api.note(context(outsider, { note: "x" }, id))), { status: 404 });
  await assert.rejects(tx(() => api.note(context(alpha, { note: "x" }, "99999999999"))), { status: 404 });
  await tx(() => api.note(context(alpha, { note: "" }, id)));
  assert.equal((await client.query("SELECT 1 FROM gamelog.game_notes")).rowCount, 0);
});
