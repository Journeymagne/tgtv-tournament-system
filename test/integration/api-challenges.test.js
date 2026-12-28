const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

const { assertRatingHistorySettled } = require("../helpers/rating-history");
const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const api = require("../../src/api/challenges");
const games = require("../../src/api/games");
const statistics = require("../../src/api/player-statistics");
const { listActive } = require("../../src/notifications/tournament-source");
const usersRepo = require("../../src/db/repositories/users");
const gamesRepo = require("../../src/db/repositories/games");
const challengesRepo = require("../../src/db/repositories/challenges");

let pool;
let client;
let alpha;
let bravo;

test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool);
  await migrate(pool);
});

test.after(async () => {
  await pool.end();
});

test.beforeEach(async () => {
  await pool.query("TRUNCATE sessions, feedback, games, challenges, users RESTART IDENTITY CASCADE");
  client = await pool.connect();
  alpha = await usersRepo.insert(client, {
    name: "Alpha", passwordHash: "s:h", registerNickname: "", telegramContact: "@a",
    rating: 1000, isAdmin: false
  });
  bravo = await usersRepo.insert(client, {
    name: "Bravo", passwordHash: "s:h", registerNickname: "", telegramContact: "@b",
    rating: 1000, isAdmin: false
  });
});

test.afterEach(async (t) => {
  try {
    if (t.passed !== false) await assertRatingHistorySettled(client, t.name);
  } finally { client.release(); }
});

test("создание челленджа отдаёт 201 и share-токен", async () => {
  const result = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });

  assert.equal(result.status, 201);
  assert.equal(result.body.challenge.status, "pending");
  assert.equal(result.body.challenge.venueMode, "tts");
  assert.equal(result.body.challenge.ratingPolicy, "ranked");
  assert.equal(result.body.challenge.from.id, alpha.id);
  assert.equal(result.body.challenge.to.id, bravo.id);
  assert.match(result.body.challenge.shareToken, /^[a-f0-9]{36}$/);
});

function scores(winner, loser) {
  return {
    [winner.id]: { crit: 5, kill: 4, tac: 4, primary: "crit", faction: "Kasrkin" },
    [loser.id]: { crit: 1, kill: 3, tac: 2, primary: "kill", faction: "Legionaries" }
  };
}

async function completeChallenge(venueMode, ratingPolicy, share = false) {
  const { body: { challenge } } = await api.create({ client, user: alpha,
    body: { toUserId: bravo.id, venueMode, ratingPolicy } });
  const invite = (await listActive(client, bravo.id)).find(item => item.type === "game_challenge");
  assert.deepEqual([invite.venueMode, invite.ratingPolicy], [venueMode, ratingPolicy]);
  const accepted = share
    ? await api.acceptByShareToken({ client, user: bravo, params: { token: challenge.shareToken } })
    : await api.respond({ client, user: bravo, params: { id: String(challenge.id), action: "accept" } });
  assert.deepEqual([accepted.challenge.venueMode, accepted.challenge.ratingPolicy], [venueMode, ratingPolicy]);
  const params = { id: String(accepted.challenge.gameId) };
  const pending = await games.submitResult({ client, user: alpha, params,
    body: { scores: scores(alpha, bravo), venueMode: "tts", ratingPolicy: "ranked" } });
  assert.deepEqual([pending.game.venueMode, pending.game.ratingPolicy], [venueMode, ratingPolicy]);
  return (await games.respondToResultRoute({ client, user: bravo, params: { ...params, action: "confirm-result" },
    body: { expectedResultRevision: pending.game.resultRevision } })).game;
}

const ratings = async user => (await usersRepo.findById(client, user.id)).ratings;
const stats = async (user, venue) => statistics.get({ client, params: { id: String(user.id) }, query: new URLSearchParams({ venue }) });
const change = async (game, user, action, body = {}) => (await games.changeChallengeResult({
  client, user, params: { id: String(game.id) }, body: { action, expectedResultRevision: game.resultRevision, ...body }
})).game;

test("challenge options must name a supported venue and rating policy", async () => {
  for (const options of [{ venueMode: "combined" }, { ratingPolicy: "maybe" }, { venueMode: null }]) {
    await assert.rejects(api.create({ client, user: alpha, body: { toUserId: bravo.id, ...options } }), { status: 400 });
  }
});

test("unranked challenges count in profiles, game log and history without Elo, including after a replay", async () => {
  const irl = await completeChallenge("irl", "unranked", true);
  const tts = await completeChallenge("tts", "unranked");
  assert.equal(irl.elo, null);
  assert.equal(tts.elo, null);
  await assertRatingHistorySettled(client);
  for (const player of [alpha, bravo]) {
    assert.deepEqual(await ratings(player), { tts: 1000, irl: 1000, combined: 1000 });
    assert.equal((await stats(player, "combined")).games, 2);
    assert.equal((await stats(player, "irl")).games, 1);
  }
  const history = await games.listCompleted({ client, query: new URLSearchParams({ page: 1, rating: "unranked" }) });
  assert.deepEqual(history.games.map(game => game.id), [tts.id, irl.id]);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM tournaments.game_log_with_rating WHERE NOT ranked")).rows[0].n, 4);
  await assert.rejects(require("../../src/api/rating-replay").recalculateCompletedGameRatings(client, { requiredGameId: irl.id }), { status: 409 });
  const corrected = await change(irl, bravo, "correct", { scores: scores(bravo, alpha) });
  assert.equal((await change(corrected, alpha, "approve")).elo, null);
  assert.equal((await stats(bravo, "irl")).wins, 1);
  await change(await change(tts, alpha, "annul"), bravo, "approve");
  assert.equal((await stats(bravo, "combined")).games, 1);
  assert.deepEqual(await ratings(alpha), { tts: 1000, irl: 1000, combined: 1000 });
});

test("a reviewed correction and duplicate cancellation replay later games on the original timeline", async () => {
  const original = await completeChallenge("irl", "ranked");
  assert.deepEqual(await ratings(alpha), { tts: 1000, irl: 1016, combined: 1016 });
  const next = await completeChallenge("tts", "ranked", true);
  assert.equal(next.elo.combined[alpha.id].before, 1016);
  const before = await ratings(alpha);
  const proposed = await change(original, alpha, "correct", { scores: scores(bravo, alpha), winnerId: alpha.id });
  assert.equal(proposed.result.winnerId, alpha.id);
  assert.equal(proposed.resultChange.result.winnerId, bravo.id);
  assert.equal((await stats(alpha, "combined")).wins, 2);
  assert.deepEqual(await ratings(alpha), before);
  const params = { id: String(original.id) };
  assert.equal((await games.getOne({ client, params })).game.resultChange, undefined);
  assert.equal((await games.getOne({ client, user: bravo, params })).game.resultChange.requestedBy, alpha.id);
  const notifications = await listActive(client, bravo.id);
  assert.equal(notifications.find(item => item.type === "result_change").href, `#/games/game/${original.id}`);
  assert.equal((await listActive(client, alpha.id)).length, 0);
  await assert.rejects(change(proposed, alpha, "approve"), { status: 403 });
  await assert.rejects(change(proposed, { id: 999, isAdmin: true }, "approve"), { status: 403 });
  await assert.rejects(change(proposed, bravo, "annul"), { status: 409 });
  await assert.rejects(change(original, bravo, "approve"), { status: 409 });
  const corrected = await change(proposed, bravo, "approve", { scores: scores(alpha, bravo) });
  assert.equal(corrected.submittedAt, original.submittedAt);
  assert.equal(corrected.result.winnerId, bravo.id);
  assert.equal(corrected.result.confirmedBy, bravo.id);
  assert.equal(corrected.elo[alpha.id].after, 984);
  assert.equal((await gamesRepo.findById(client, next.id)).elo.combined[alpha.id].before, 984);
  assert.equal((await stats(alpha, "combined")).wins, 1);
  await assert.rejects(change(proposed, bravo, "approve"), { status: 409 });
  await assertRatingHistorySettled(client);
  const duplicate = await change(corrected, bravo, "annul");
  assert.equal((await stats(alpha, "combined")).games, 2);
  await assert.rejects(change(duplicate, bravo, "approve"), { status: 403 });
  const cancelled = await change(duplicate, alpha, "approve");
  assert.equal(cancelled.status, "cancelled");
  assert.equal((await challengesRepo.findById(client, original.challengeId)).status, "cancelled");
  assert.equal((await gamesRepo.findById(client, next.id)).elo.combined[alpha.id].before, 1000);
  assert.deepEqual(await ratings(alpha), { tts: 1016, irl: 1000, combined: 1016 });
  assert.deepEqual(await ratings(bravo), { tts: 984, irl: 1000, combined: 984 });
  assert.equal((await stats(alpha, "combined")).games, 1);
  assert.deepEqual((await games.listCompleted({ client })).games.map(game => game.id), [next.id]);
  assert.equal((await client.query("SELECT * FROM tournaments.game_log_games WHERE game_id=$1", [original.id])).rowCount, 0);
});

test("correcting a legacy challenge keeps its original season even without a submission date", async () => {
  const game = await completeChallenge("irl", "ranked");
  const date = "2025-03-03T09:00:00.000Z";
  await client.query("UPDATE games SET created_at=$2, submitted_at=NULL WHERE id=$1", [game.id, date]);
  await require("../../src/api/rating-replay").recalculateCompletedGameRatings(client);
  const prior = (await games.getOne({ client, user: alpha, params: { id: String(game.id) } })).game;
  const proposal = await change(prior, alpha, "correct", { scores: scores(bravo, alpha) });
  const corrected = await change(proposal, bravo, "approve");
  assert.equal(corrected.submittedAt, date);
  assert.equal(corrected.elo[bravo.id].after, 1016);
  assert.deepEqual(await ratings(bravo), { tts: 1000, irl: 1000, combined: 1000 });
});

test("declining or withdrawing leaves the result intact, requests require two live challenge players", async () => {
  const game = await completeChallenge("tts", "ranked");
  const outsider = { id: 999, isAdmin: true };
  await assert.rejects(change(game, outsider, "annul"), { status: 403 });
  await assert.rejects(change(game, alpha, "correct", { technicalWinnerId: alpha.id }), /technical win/);
  const proposal = await change(game, alpha, "annul");
  await assert.rejects(change(proposal, bravo, "withdraw"), { status: 403 });
  assert.deepEqual((await change(proposal, alpha, "withdraw")).result, game.result);
  const second = await change(game, bravo, "correct", { scores: scores(bravo, alpha) });
  const declined = await change(second, alpha, "reject");
  assert.equal(declined.resultChange, undefined);
  assert.deepEqual(declined.result, game.result);
  assert.deepEqual(declined.elo, game.elo);
  assert.equal((await listActive(client, alpha.id)).length, 0);
  const open = await gamesRepo.insert(client, { playerIds: [alpha.id, bravo.id] });
  await assert.rejects(change(open, bravo, "annul"), { status: 409 });
  for (const sourceType of ["tournament_match", "team_match_game"]) {
    const event = await gamesRepo.insert(client, { sourceType, playerIds: [alpha.id, bravo.id], sourceId: 777,
      sourceSlot: sourceType === "team_match_game" ? 1 : 0 });
    const final = await gamesRepo.saveFinalResult(client, event.id, { result: game.result, elo: null });
    await assert.rejects(change(final, bravo, "annul"), { status: 409 });
  }
  await client.query("DELETE FROM users WHERE id=$1", [bravo.id]);
  await assert.rejects(change(declined, alpha, "annul"), { status: 409 });
});

test("нельзя вызвать себя или несуществующего игрока", async () => {
  await assert.rejects(
    () => api.create({ client, user: alpha, body: { toUserId: alpha.id } }),
    (err) => err.status === 400
  );
  await assert.rejects(
    () => api.create({ client, user: alpha, body: { toUserId: 9999 } }),
    (err) => err.status === 400
  );
});

test("повторный челлендж той же паре отклоняется", async () => {
  await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  await assert.rejects(
    () => api.create({ client, user: bravo, body: { toUserId: alpha.id } }),
    (err) => err.status === 409
  );
});

test("челлендж поверх активной игры отклоняется", async () => {
  await gamesRepo.insert(client, { challengeId: null, playerIds: [alpha.id, bravo.id] });
  await assert.rejects(
    () => api.create({ client, user: alpha, body: { toUserId: bravo.id } }),
    (err) => err.status === 409
  );
});

test("принятие создаёт игру и связывает её с челленджем", async () => {
  const created = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const id = String(created.body.challenge.id);

  const accepted = await api.respond({
    client, user: bravo, params: { id, action: "accept" }
  });

  assert.equal(accepted.challenge.status, "accepted");
  assert.ok(accepted.challenge.gameId);

  const game = await gamesRepo.findById(client, accepted.challenge.gameId);
  assert.equal(game.status, "open");
  assert.deepEqual(game.playerIds.sort(), [alpha.id, bravo.id].sort());
});

test("принять может только получатель, отменить — только отправитель", async () => {
  const created = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const id = String(created.body.challenge.id);

  await assert.rejects(
    () => api.respond({ client, user: alpha, params: { id, action: "accept" } }),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => api.respond({ client, user: bravo, params: { id, action: "cancel" } }),
    (err) => err.status === 403
  );

  const cancelled = await api.respond({ client, user: alpha, params: { id, action: "cancel" } });
  assert.equal(cancelled.challenge.status, "cancelled");
});

test("отклонение переводит челлендж в declined", async () => {
  const created = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const declined = await api.respond({
    client, user: bravo, params: { id: String(created.body.challenge.id), action: "decline" }
  });
  assert.equal(declined.challenge.status, "declined");
});

test("повторный ответ на обработанный челлендж отклоняется", async () => {
  const created = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const id = String(created.body.challenge.id);
  await api.respond({ client, user: bravo, params: { id, action: "decline" } });

  await assert.rejects(
    () => api.respond({ client, user: bravo, params: { id, action: "accept" } }),
    (err) => err.status === 409
  );
});

test("несуществующий челлендж отдаёт 404", async () => {
  await assert.rejects(
    () => api.respond({ client, user: bravo, params: { id: "9999", action: "accept" } }),
    (err) => err.status === 404
  );
});

test("share-ссылка доступна только участникам", async () => {
  const created = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const token = created.body.challenge.shareToken;

  const seen = await api.byShareToken({ client, user: bravo, params: { token } });
  assert.equal(seen.challenge.id, created.body.challenge.id);

  const charlie = await usersRepo.insert(client, {
    name: "Charlie", passwordHash: "s:h", registerNickname: "", telegramContact: "@c",
    rating: 1000, isAdmin: false
  });
  await assert.rejects(
    () => api.byShareToken({ client, user: charlie, params: { token } }),
    (err) => err.status === 403
  );
});

test("принятие по share-ссылке доступно только получателю", async () => {
  const created = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const token = created.body.challenge.shareToken;

  await assert.rejects(
    () => api.acceptByShareToken({ client, user: alpha, params: { token } }),
    (err) => err.status === 403
  );

  const accepted = await api.acceptByShareToken({ client, user: bravo, params: { token } });
  assert.equal(accepted.challenge.status, "accepted");
  assert.equal(accepted.game.status, "open");
});

test("неизвестный share-токен отдаёт 404", async () => {
  await assert.rejects(
    () => api.byShareToken({ client, user: alpha, params: { token: "f".repeat(36) } }),
    (err) => err.status === 404
  );
});

test("share-токены уникальны", async () => {
  const charlie = await usersRepo.insert(client, {
    name: "Charlie", passwordHash: "s:h", registerNickname: "", telegramContact: "@c",
    rating: 1000, isAdmin: false
  });
  const first = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const second = await api.create({ client, user: alpha, body: { toUserId: charlie.id } });
  assert.notEqual(first.body.challenge.shareToken, second.body.challenge.shareToken);
});

test("нечисловой toUserId отдаёт 400, а не 500", async () => {
  await assert.rejects(
    () => api.create({ client, user: alpha, body: { toUserId: "abc" } }),
    (err) => err.status === 400 && err.message === "Challenge target user not found"
  );
});

test("отсутствующий toUserId отдаёт 400, а не 500", async () => {
  await assert.rejects(
    () => api.create({ client, user: alpha, body: {} }),
    (err) => err.status === 400 && err.message === "Challenge target user not found"
  );
});

test("нечисловой id в respond отдаёт 404, а не 500", async () => {
  await assert.rejects(
    () => api.respond({ client, user: alpha, params: { id: "abc", action: "accept" } }),
    (err) => err.status === 404
  );
});

// Mirrors withTx in test/integration/api-auth.test.js: create() no longer
// manages its own transaction (the router does, via tx: true), so racing it
// from two separate connections needs each side to supply the ambient
// transaction itself.
async function withTx(conn, fn) {
  await conn.query("BEGIN");
  try {
    const result = await fn();
    await conn.query("COMMIT");
    return result;
  } catch (err) {
    await conn.query("ROLLBACK");
    throw err;
  }
}

test("MEDIUM 2: конкурентные челленджи одной паре создают ровно один, а не два", async () => {
  const clientA = await pool.connect();
  const clientB = await pool.connect();
  try {
    const outcomes = await Promise.allSettled([
      withTx(clientA, () => api.create({ client: clientA, user: alpha, body: { toUserId: bravo.id } })),
      withTx(clientB, () => api.create({ client: clientB, user: bravo, body: { toUserId: alpha.id } }))
    ]);

    const fulfilled = outcomes.filter((item) => item.status === "fulfilled");
    const rejected = outcomes.filter((item) => item.status === "rejected");
    assert.equal(fulfilled.length, 1, "ровно один запрос должен создать челлендж");
    assert.equal(rejected.length, 1, "второй должен получить отказ, а не тоже создать челлендж");
    assert.equal(rejected[0].reason.status, 409);

    const stored = await challengesRepo.listForUser(client, alpha.id);
    assert.equal(stored.length, 1, "в БД должен остаться ровно один челлендж на пару");
  } finally {
    clientA.release();
    clientB.release();
  }
});

test("посторонний с валидным share-токеном на обработанном челлендже получает 409, а не 403", async () => {
  const created = await api.create({ client, user: alpha, body: { toUserId: bravo.id } });
  const token = created.body.challenge.shareToken;
  await api.respond({
    client, user: bravo, params: { id: String(created.body.challenge.id), action: "decline" }
  });

  const charlie = await usersRepo.insert(client, {
    name: "Charlie", passwordHash: "s:h", registerNickname: "", telegramContact: "@c",
    rating: 1000, isAdmin: false
  });

  await assert.rejects(
    () => api.acceptByShareToken({ client, user: charlie, params: { token } }),
    (err) => err.status === 409 && err.message === "This challenge has already been handled"
  );
});
