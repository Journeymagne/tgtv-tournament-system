const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { TEST_DATABASE_URL } = require("../helpers/db");
const { startApiServer, createClient } = require("../helpers/client");
const { createRouter } = require("../../src/http/router");
const routes = require("../../src/api/routes");
const { loadUserFromRequest } = require("../../src/api/auth");
const { migrate } = require("../../src/db/migrate");
const cups = require("../../src/api/tournaments");
const users = require("../../src/db/repositories/users");
const games = require("../../src/db/repositories/games");
const gameApi = require("../../src/api/games");
const { calculateElo } = require("../../src/domain/elo");
let pool, server, root, alpha, admin, player, guest;

async function run(fn, transaction = false) {
  const client = await pool.connect();
  try {
    if (transaction) await client.query("BEGIN");
    const result = await fn(client);
    if (transaction) await client.query("COMMIT");
    return result;
  } catch (error) {
    if (transaction) await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
test.before(async () => {
  const target = new URL(TEST_DATABASE_URL);
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname) && /test/.test(target.pathname));
  pool = new Pool(require("../helpers/schema").poolOptions);
  await migrate(pool);
  server = await startApiServer(createRouter(routes, { withClient: fn => run(fn), withTransaction: fn => run(fn, true), loadUser: loadUserFromRequest }));
});
test.after(async () => { await server?.close(); await pool?.end(); });
test.beforeEach(async () => {
  await pool.query("TRUNCATE games, tournaments, users RESTART IDENTITY CASCADE");
  admin = createClient(server.baseUrl); player = createClient(server.baseUrl); guest = createClient(server.baseUrl);
  const people = [];
  for (const [http, name] of [[admin, "RatingAdmin"], [player, "RatingPlayer"]]) {
    const response = await http.post("/api/register", { name, password: "rating-test-password", confirmPassword: "rating-test-password", telegramContact: `@${name}` });
    assert.equal(response.status, 201);
    people.push(response.body.user);
  }
  [root, alpha] = people;
  await require("../helpers/access").grantOwner(pool, root);
});
const scores = (a, b, draw = false) => ({
  [a]: { crit: 6, tac: 6, kill: 6, primary: "crit" },
  [b]: { crit: draw ? 6 : 1, tac: draw ? 6 : 1, kill: draw ? 6 : 1, primary: "crit" }
});
async function guestGame(client, { venueMode = "irl", ratingPolicy = "ranked", draw = false } = {}) {
  const { body: { tournament } } = await cups.createAdmin({ client, user: root, body: {
    tacOpChoice: false, name: "Guest rating cup", description: "Rating regression", startsAt: "2026-09-19T12:00:00Z",
    rulesSummary: "Approved Ops", format: "swiss", swissRoundCount: 1, venueMode, ratingPolicy
  } });
  const ctx = body => ({ client, user: root, params: { id: tournament.id }, body });
  await cups.publishAdmin(ctx({ status: "registration_open" }));
  for (const body of [{ displayName: "Posossum" }, { userId: alpha.id }, { displayName: "Guest three" }, { displayName: "Guest four" }]) await cups.addParticipant(ctx(body));
  await cups.closeRegistration(ctx());
  await cups.generateNextRoundAdmin(ctx());
  const started = await cups.startAdmin(ctx());
  const match = started.rounds[0].matches.find(m => [m.participantA.userId, m.participantB.userId].includes(alpha.id));
  const opponent = [match.participantA, match.participantB].find(p => !p.userId);
  await cups.saveMatchResultAdmin({ ...ctx({ scores: scores(-opponent.id, alpha.id, draw) }), params: { id: tournament.id, matchId: match.id } });
  return { game: await games.findById(client, match.gameId), tournament, guestKey: -opponent.id, match };
}

for (const venueMode of ["tts", "irl"]) {
  test(`guest loss updates ${venueMode} and combined, and admin replay repairs old +15 without changing results`, async () => {
    const seeded = await run(async client => {
      const fixture = await guestGame(client, { venueMode });
      assert.equal(fixture.game.elo[alpha.id].delta, -16);
      assert.equal(fixture.game.elo.combined[alpha.id].delta, -16);
      // Reproduce the old production bug: the loser received +15 instead of -16.
      const oldTrack = { flat: 15, [alpha.id]: { before: 1000, after: 1015, delta: 15 } };
      await games.updateElo(client, fixture.game.id, { ...oldTrack, combined: oldTrack });
      await users.addRating(client, alpha.id, 31, venueMode);
      await users.addRating(client, alpha.id, 31, "combined");
      // Same transaction time and ascending IDs keep both games in the active season.
      const later = await games.insert(client, { playerIds: [alpha.id, root.id], venueMode });
      await gameApi.applyElo(client, later, await users.findById(client, alpha.id), await users.findById(client, root.id), {
        winnerId: alpha.id, scores: scores(alpha.id, root.id)
      }, root.id, { newSubmission: true, submittedBy: root.id });
      return { ...fixture, before: await games.findById(client, fixture.game.id), later: await games.findById(client, later.id) };
    }, true);
    const path = `/api/admin/games/${seeded.game.id}/recalculate-rating`;
    assert.equal((await guest.post(path)).status, 401);
    assert.equal((await player.post(path)).status, 403);
    const repaired = await admin.post(path);
    assert.equal(repaired.status, 200, JSON.stringify(repaired.body));
    assert.equal(repaired.body.game.elo[alpha.id].delta, -16);
    assert.equal(repaired.body.game.elo.combined[alpha.id].delta, -16);
    assert.equal(repaired.body.game.elo[seeded.guestKey].fixed, true);
    assert.deepEqual(repaired.body.game.result, seeded.before.result);
    assert.equal(repaired.body.game.submittedAt, seeded.before.submittedAt);
    const snapshot = () => run(async client => ({
      alpha: (await users.findById(client, alpha.id)).ratings,
      root: (await users.findById(client, root.id)).ratings,
      game: await games.findById(client, seeded.game.id), later: await games.findById(client, seeded.later.id)
    }));
    const state = await snapshot();
    const delta = calculateElo(984, 1000, 1).deltaA;
    assert.equal(state.alpha[venueMode], 984 + delta);
    assert.equal(state.alpha.combined, 984 + delta);
    assert.equal(state.alpha[venueMode === "tts" ? "irl" : "tts"], 1000);
    assert.equal(state.root[venueMode], 1000 - delta);
    assert.equal(state.later.elo[alpha.id].before, 984);
    assert.deepEqual(state.later.result, seeded.later.result);
    assert.equal(state.later.submittedAt, seeded.later.submittedAt);
    const link = (await pool.query("SELECT elo FROM tournament_match_results WHERE game_id = $1", [seeded.game.id])).rows[0];
    assert.deepEqual(link.elo, state.game.elo);
    const rowVersions = async () => (await pool.query("SELECT id, xmin::text AS version FROM games ORDER BY id")).rows;
    const versions = await rowVersions();
    assert.equal((await admin.post(path)).status, 200);
    assert.deepEqual(await snapshot(), state, "second recalculation must be idempotent");
    assert.deepEqual(await rowVersions(), versions, "a replay that changes no Elo must not rewrite game rows");
    const audit = await pool.query("SELECT * FROM tournament_audit_events WHERE event_type = 'game_rating_recalculated'");
    assert.equal(audit.rows.length, 2);
    assert.ok(audit.rows.every(row => row.actor_user_id === root.id));
  });
}

test("draw versus guest gives zero at equal ratings; unranked and unfinished games cannot be recalculated", async () => {
  const draw = await run(client => guestGame(client, { draw: true }), true);
  assert.equal(draw.game.elo[alpha.id].delta, 0);
  const unranked = await run(client => guestGame(client, { ratingPolicy: "unranked" }), true);
  assert.equal(unranked.game.elo, null);
  assert.equal((await admin.post(`/api/admin/games/${unranked.game.id}/recalculate-rating`)).status, 409);
  const open = await run(client => games.insert(client, { playerIds: [alpha.id, root.id] }));
  assert.equal((await admin.post(`/api/admin/games/${open.id}/recalculate-rating`)).status, 409);
  assert.equal((await admin.post('/api/admin/games/999999/recalculate-rating')).status, 404);
});

test("guest rating documentation upgrade preserves custom edits and is repeatable", async () => {
  await run(async client => {
    const migration = require("../../src/db/migrations/031_guest_rating_docs");
    await require("../../src/db/migrations/018_documentation").up(client);
    await client.query("UPDATE documentation_pages SET markdown = '+15 legacy rule', version = 1, updated_by = NULL WHERE page_id = 'mmr' AND locale = 'ru'");
    await client.query("UPDATE documentation_pages SET markdown = '+15 custom document', version = 2, updated_by = $1 WHERE page_id = 'mmr' AND locale = 'en'", [root.id]);
    await migration.up(client);
    const first = (await client.query("SELECT locale, markdown, version FROM documentation_pages WHERE page_id = 'mmr' ORDER BY locale")).rows;
    assert.equal(first[0].markdown, '+15 custom document');
    assert.match(first[1].markdown, /фиксированный рейтинг 1000/);
    assert.equal(first[1].version, 2);
    await migration.up(client);
    assert.deepEqual((await client.query("SELECT locale, markdown, version FROM documentation_pages WHERE page_id = 'mmr' ORDER BY locale")).rows, first);
  }, true);
});

test("deleting an account keeps its opponents' Elo: replay uses its rating at the time of each game", async () => {
  const registered = await createClient(server.baseUrl).post("/api/register", {
    name: "StrongOpponent", password: "rating-test-password", confirmPassword: "rating-test-password", telegramContact: "@StrongOpponent"
  });
  assert.equal(registered.status, 201);
  const strong = registered.body.user;
  await run(client => require("../../src/api/admin").updateUser({
    client, user: root, params: { id: String(strong.id) },
    body: { ratingTts: 1400, ratingIrl: 1400, ratingCombined: 1400 }
  }), true);
  const expectedDelta = calculateElo(1000, 1400, 1).deltaA;
  const upset = await run(async client => {
    const { body: { tournament } } = await cups.createAdmin({ client, user: root, body: {
      tacOpChoice: false, name: "Deleted opponent cup", description: "Rating regression", startsAt: "2026-09-19T12:00:00Z",
      rulesSummary: "Approved Ops", format: "swiss", swissRoundCount: 1, venueMode: "irl", ratingPolicy: "ranked"
    } });
    const ctx = body => ({ client, user: root, params: { id: tournament.id }, body });
    await cups.publishAdmin(ctx({ status: "registration_open" }));
    const seats = [];
    for (const body of [{ userId: alpha.id }, { userId: strong.id }, { displayName: "Guest three" }, { displayName: "Guest four" }]) {
      seats.push((await cups.addParticipant(ctx(body))).body.participant.id);
    }
    await cups.closeRegistration(ctx());
    await cups.generateNextRoundAdmin(ctx({ matchups: [
      { participantAId: seats[0], participantBId: seats[1] }, { participantAId: seats[2], participantBId: seats[3] }
    ] }));
    const match = (await cups.startAdmin(ctx())).rounds[0].matches.find(m => m.participantAId === seats[0]);
    await cups.saveMatchResultAdmin({ ...ctx({ scores: scores(alpha.id, strong.id) }), params: { id: tournament.id, matchId: match.id } });
    return games.findById(client, match.gameId);
  }, true);
  assert.equal(upset.elo[alpha.id].delta, expectedDelta);
  assert.equal(upset.elo.combined[alpha.id].delta, expectedDelta);

  // Accounts are deleted only by the platform owner outside the API.
  await run(client => require("../../src/api/admin").deleteUser({ client, user: root, params: { id: String(strong.id) } }), true);
  // Any later ranked result replays the whole rating history.
  await run(client => require("../../src/api/rating-replay").recalculateCompletedGameRatings(client), true);

  const replayed = await run(client => games.findById(client, upset.id));
  assert.equal(replayed.elo[alpha.id].delta, expectedDelta);
  assert.equal(replayed.elo[strong.id].before, 1400);
  assert.equal(replayed.elo.combined[alpha.id].delta, expectedDelta);
  assert.equal(replayed.elo.combined[strong.id].before, 1400);
  const ratings = (await run(client => users.findById(client, alpha.id))).ratings;
  assert.equal(ratings.irl, 1000 + expectedDelta);
  assert.equal(ratings.combined, 1000 + expectedDelta);

  const corrected = await run(client => require("../../src/api/admin").saveGameResult({
    client, user: root, params: { id: String(upset.id) }, body: { scores: scores(strong.id, alpha.id) }
  }), true);
  for (const track of [corrected.game.elo, corrected.game.elo.combined]) {
    assert.equal(track[alpha.id].delta, -3);
    assert.deepEqual(track[strong.id], { before: 1400, after: 1403, delta: 3 });
  }
});

test("deleted challenge opponent keeps each rating track in chronological replay without a public profile", async () => {
  const challenges = require("../../src/db/repositories/challenges");
  const administration = require("../../src/api/admin");
  const remove = id => run(client => administration.deleteUser({ client, user: root, params: { id: String(id) } }), true);
  const { opponent, first, second, third, open } = await run(async client => {
    const opponent = await users.insert(client, { name: "FormerOpponent", registerNickname: "PrivateNick",
      telegramContact: "@PrivateContact", passwordHash: "s:h", rating: 1000 });
    await users.setRating(client, opponent.id, 1400, "combined");
    async function play(other) {
      const challenge = await challenges.insert(client, { fromUserId: alpha.id, toUserId: other.id });
      const game = await games.insert(client, { challengeId: challenge.id, playerIds: [alpha.id, other.id], venueMode: "irl" });
      await challenges.attachGame(client, challenge.id, game.id);
      return gameApi.applyElo(client, game, await users.findById(client, alpha.id), await users.findById(client, other.id),
        { winnerId: alpha.id, scores: scores(alpha.id, other.id) }, other.id, { newSubmission: true, submittedBy: alpha.id });
    }
    const first = await play(root);
    const second = await play(opponent);
    const third = await play(opponent);
    const open = await games.insert(client, { playerIds: [root.id, opponent.id] });
    return { opponent, first, second, third, open };
  }, true);
  assert.equal(second.elo[opponent.id].before, 1000);
  assert.equal(second.elo.combined[opponent.id].before, 1400);
  assert.equal(third.elo[opponent.id].before, second.elo[opponent.id].after);
  const snapshot = async () => run(async client => ({
    alpha: (await users.findById(client, alpha.id)).ratings,
    root: (await users.findById(client, root.id)).ratings,
    tracks: await Promise.all([first, second, third].map(async game => (await games.findById(client, game.id)).elo))
  }));
  const original = await snapshot();
  await remove(opponent.id);
  assert.equal(await games.findById(pool, open.id), null);
  const params = { id: String(second.id) };
  const { game } = await gameApi.getOne({ client: pool, user: null, params });
  assert.equal(game.challengeId, null);
  assert.equal(game.players.length, 2);
  assert.deepEqual(game.players[1], { id: opponent.id, userId: null, hasProfile: false, name: "Deleted player" });
  assert.doesNotMatch(JSON.stringify(game), /FormerOpponent|PrivateNick|PrivateContact/);
  const { rows } = await pool.query("SELECT user_id,display_name_snapshot FROM game_participants WHERE game_id=$1 AND slot=2", [second.id]);
  assert.deepEqual(rows, [{ user_id: null, display_name_snapshot: "Deleted player" }]);
  await assert.rejects(run(client => administration.saveGameResult({ client, user: root, params,
    body: { scores: scores(opponent.id, alpha.id) } }), true), error => error.status === 409);
  for (let count = 0; count < 2; count++) {
    await run(client => administration.recalculateGameRating({ client, user: root, params }), true);
    assert.deepEqual(await snapshot(), original);
  }
  await remove(alpha.id);
  assert.equal(await games.findById(pool, second.id), null);
  assert.equal(await games.findById(pool, third.id), null);
  assert.ok(await games.findById(pool, first.id));
});

test("every result path leaves a history that a replay of the whole history would not change", async () => {
  const { assertRatingHistorySettled } = require("../helpers/rating-history");
  const administration = require("../../src/api/admin");
  const settled = label => run(client => assertRatingHistorySettled(client, label), true);
  const faction = (a, b) => ({
    [a]: { crit: 6, kill: 4, tac: 5, primary: "crit", faction: "Kasrkin", tacOp: "" },
    [b]: { crit: 2, kill: 3, tac: 1, primary: "kill", faction: "Legionaries", tacOp: "" }
  });
  const open = () => run(client => games.insert(client, { approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [alpha.id, root.id], venueMode: "irl" }), true);
  const submit = (game, winner, loser) => run(client => gameApi.submitResult({ client, user: winner, params: { id: String(game.id) },
    body: { scores: faction(winner.id, loser.id) } }), true);
  const confirm = (game, user) => run(client => gameApi.respondToResult({ client, user, params: { id: String(game.id), action: "confirm-result" } }), true);
  const stored = id => run(client => games.findById(client, id));

  // Alpha's win waits for confirmation while two later results are saved.
  const waiting = await open();
  await submit(waiting, alpha, root);
  const cup = await run(client => guestGame(client), true);
  await settled("a tournament result");
  const played = await open();
  await submit(played, root, alpha);
  await confirm(played, alpha);
  await settled("a confirmed game");
  assert.equal((await stored(cup.game.id)).elo[alpha.id].before, 1000);

  // The confirmed result keeps the moment it was submitted, before both of them.
  await confirm(waiting, root);
  const first = await stored(waiting.id);
  assert.ok(first.submittedAt < (await stored(cup.game.id)).submittedAt);
  assert.equal(first.elo[alpha.id].before, 1000);
  assert.equal((await stored(cup.game.id)).elo[alpha.id].before, first.elo[alpha.id].after);
  assert.equal((await stored(played.id)).elo[alpha.id].before, (await stored(cup.game.id)).elo[alpha.id].after);
  await settled("a result confirmed after later games");

  // Both result corrections keep their original date and season.
  const matchParams = { id: cup.tournament.id, matchId: cup.match.id };
  await run(client => cups.saveMatchResultAdmin({ client, user: root, params: matchParams, body: { scores: scores(alpha.id, cup.guestKey) } }), true);
  assert.equal((await stored(cup.game.id)).result.winnerId, alpha.id);
  await settled("a corrected tournament result");
  await run(client => administration.saveGameResult({ client, user: root, params: { id: String(waiting.id) },
    body: { scores: faction(root.id, alpha.id) } }), true);
  const corrected = await stored(waiting.id);
  assert.equal(corrected.submittedAt, first.submittedAt);
  assert.equal((await stored(cup.game.id)).elo[alpha.id].before, corrected.elo[alpha.id].after);
  assert.equal(corrected.elo[alpha.id].before, 1000);
  assert.equal((await stored(played.id)).elo[alpha.id].before, (await stored(cup.game.id)).elo[alpha.id].after);
  await settled("a corrected game");

  // A removed result and a deleted tournament take their Elo out of every later game.
  const { revision } = await run(client => cups.previewMatchResetAdmin({ client, user: root, params: matchParams }));
  await run(client => cups.resetMatchResultAdmin({ client, user: root, params: matchParams,
    body: { expectedRevision: revision, confirmResultsReset: true } }), true);
  assert.equal((await stored(played.id)).elo[alpha.id].before, corrected.elo[alpha.id].after);
  await settled("a removed tournament result");
  await run(client => cups.saveMatchResultAdmin({ client, user: root, params: matchParams, body: { scores: scores(cup.guestKey, alpha.id) } }), true);
  await settled("a tournament result saved again");
  await run(client => cups.deleteAdmin({ client, user: root, params: { id: cup.tournament.id } }), true);
  assert.deepEqual((await pool.query("SELECT count(*)::int AS n FROM games WHERE status='completed'")).rows, [{ n: 2 }]);
  await settled("a deleted tournament");
  const ratings = (await run(client => users.findById(client, alpha.id))).ratings;
  assert.equal(ratings.irl, (await stored(played.id)).elo[alpha.id].after);
});
