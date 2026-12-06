const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const api = require("../../src/api/games");
const usersRepo = require("../../src/db/repositories/users");
const gamesRepo = require("../../src/db/repositories/games");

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

test.afterEach(() => {
  client.release();
});

function scores(winnerId, loserId) {
  return {
    [winnerId]: { crit: 6, kill: 4, tac: 5, primary: "crit", faction: "Kasrkin", tacOp: "" },
    [loserId]: { crit: 2, kill: 3, tac: 1, primary: "kill", faction: "Legionaries", tacOp: "" }
  };
}

async function openGame(approvedOpsId = "approved-ops-2025") {
  return gamesRepo.insert(client, { approvedOpsId, challengeId: null, playerIds: [alpha.id, bravo.id] });
}

test("Approved Ops 2026 conceals both choices through concurrent confirmations and binds the revealed choices to the score", async () => {
  const preMatch = require("../../src/api/pre-match");
  const game = await openGame("approved-ops-2026");
  const params = { id: String(game.id) };
  const change = (user, body) => withOwnTransaction(db => preMatch.change({ client: db, user, params, body }));
  const submit = () => withOwnTransaction(db => api.submitResult({ client: db, user: alpha, params,
    body: { scores: scores(alpha.id, bravo.id) } }));
  const alphaChoice = { action: "confirm", faction: "Nobz Mob", tacOp: "Ritual", primary: "kill", passOpponent: true };
  const bravoChoice = { action: "confirm", faction: "Blades of Khaine", tacOp: "Scout Ahead", primary: "tac", aspectArchetype: "Recon" };
  assert.equal((await preMatch.get({ client, user: alpha, params })).body.phase, "choosing");
  await assert.rejects(submit(), { status: 409 });
  await assert.rejects(change(alpha, { ...alphaChoice, tacOp: "Scout Ahead" }), { status: 400 });
  await assert.rejects(change(bravo, { ...bravoChoice, aspectArchetype: "Security" }), { status: 400 });
  await assert.rejects(change(alpha, { action: "reveal" }), { status: 409 });
  const outsider = await usersRepo.insert(client, { name: "Other", passwordHash: "s:h", rating: 1000 });
  await assert.rejects(change(outsider, { action: "pass" }), { status: 403 });
  const hidden = await Promise.all([change(alpha, alphaChoice), change(bravo, bravoChoice)]);
  for (const response of hidden) assert.deepEqual(response.body.choices, {});
  const sealed = (await preMatch.get({ client, user: bravo, params })).body;
  assert.equal(sealed.phase, "ready");
  assert.deepEqual(sealed.ready, [alpha.id, bravo.id]);
  assert.deepEqual(sealed.choices, {});
  assert.equal(JSON.stringify((await api.getOne({ client, user: bravo, params })).game).includes("Ritual"), false);
  await assert.rejects(change(alpha, { action: "pass" }), { status: 409 });
  await assert.rejects(submit(), { status: 409 });
  const opened = await Promise.all([change(alpha, { action: "reveal" }), change(bravo, { action: "reveal" })]);
  for (const response of opened) {
    assert.equal(response.body.choices[alpha.id].tacOp, "Ritual");
    assert.equal(response.body.choices[bravo.id].tacOp, "Scout Ahead");
  }
  const saved = (await submit()).game.pendingResult.result;
  assert.equal(saved.scores[alpha.id].primary, "kill");
  assert.equal(saved.scores[alpha.id].primaryBonus, 2);
  assert.equal(saved.scores[bravo.id].faction, "Blades of Khaine");
  await withOwnTransaction(db => api.respondToResult({ client: db, user: bravo, params: { ...params, action: "confirm-result" } }));
  assert.deepEqual((await preMatch.get({ client, user: bravo, params })).body.choices, opened[0].body.choices);
});

test("an already confirmed player can pass for a missing opponent; manual scoring remains available for that side", async () => {
  const preMatch = require("../../src/api/pre-match");
  const game = await openGame("approved-ops-2026");
  const params = { id: String(game.id) };
  const change = body => withOwnTransaction(db => preMatch.change({ client: db, user: alpha, params, body }));
  await change({ action: "confirm", faction: "Kasrkin", tacOp: "Ritual", primary: "tac" });
  await change({ action: "pass-opponent" });
  const revealed = (await change({ action: "reveal" })).body;
  assert.equal(revealed.choices[alpha.id].passed, false);
  assert.equal(revealed.choices[bravo.id].passed, true);
  const submitted = scores(alpha.id, bravo.id);
  submitted[bravo.id].tacOp = "Sabotage";
  const result = await withOwnTransaction(db => api.submitResult({ client: db, user: alpha, params, body: { scores: submitted } }));
  assert.equal(result.game.pendingResult.result.scores[bravo.id].tacOp, "Sabotage");
  assert.equal(result.game.pendingResult.result.scores[bravo.id].primary, "kill");
});

test("игра загружается отдельно по id", async () => {
  const game = await openGame();

  const result = await api.getOne({
    client, user: alpha, params: { id: String(game.id) }
  });

  assert.equal(result.game.id, game.id);
  assert.deepEqual(result.game.players.map((player) => player.id), [alpha.id, bravo.id]);
  assert.match(result.game.resultRevision, /^[a-f0-9]{64}$/);
});

test('mobile result revision rejects a stale confirmation after waiting for the writer lock', { timeout: 15000 }, async () => {
  const game = await openGame();
  const first = await withOwnTransaction(own => api.submitResult({ client: own, user: alpha,
    params: { id: String(game.id) }, body: { scores: scores(alpha.id, bravo.id) } }));
  const writer = await pool.connect();
  let confirmation;
  let lockWaitTimer;
  try {
    await writer.query('BEGIN');
    const changed = await api.submitResult({ client: writer, user: alpha, params: { id: String(game.id) },
      body: { scores: scores(bravo.id, alpha.id), expectedResultRevision: first.game.resultRevision } });
    let announceLock;
    const waitingForLock = new Promise((resolve, reject) => {
      announceLock = () => { clearTimeout(lockWaitTimer); resolve(); };
      lockWaitTimer = setTimeout(() => reject(new Error('Timed out waiting for the result writer lock')), 5000);
    });
    confirmation = withOwnTransaction(own => {
      const observing = { query: (...args) => {
        if (/pg_advisory_xact_lock|FOR UPDATE/i.test(String(args[0]))) announceLock();
        return own.query(...args);
      } };
      return api.respondToResult({ client: observing, user: bravo, params: { id: String(game.id), action: 'confirm-result' },
        body: { expectedResultRevision: first.game.resultRevision } });
    });
    const rejected = assert.rejects(confirmation, error => error.status === 409 && /Game changed/.test(error.message));
    await waitingForLock;
    await writer.query('COMMIT');
    await rejected;
    const stored = await api.getOne({ client, user: bravo, params: { id: String(game.id) } });
    assert.equal(stored.game.status, 'pending_confirmation');
    assert.equal(stored.game.pendingResult.result.winnerId, bravo.id);
    assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1000);
    const confirmed = await withOwnTransaction(own => api.respondToResult({ client: own, user: bravo,
      params: { id: String(game.id), action: 'confirm-result' }, body: { expectedResultRevision: changed.game.resultRevision } }));
    assert.equal(confirmed.game.status, 'completed');
    assert.equal(confirmed.game.result.winnerId, bravo.id);
  } finally {
    clearTimeout(lockWaitTimer);
    await writer.query('ROLLBACK');
    writer.release();
    if (confirmation) await confirmation.catch(() => {});
  }
});

test('mobile stale submit and reject do not overwrite a newer pending score', async () => {
  const game = await openGame();
  const opened = await api.getOne({ client, user: alpha, params: { id: String(game.id) } });
  const submitted = await withOwnTransaction(own => api.submitResult({ client: own, user: alpha,
    params: { id: String(game.id) }, body: { scores: scores(alpha.id, bravo.id), expectedResultRevision: opened.game.resultRevision } }));
  await assert.rejects(withOwnTransaction(own => api.submitResult({ client: own, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(bravo.id, alpha.id), expectedResultRevision: opened.game.resultRevision } })), { status: 409 });
  await assert.rejects(withOwnTransaction(own => api.respondToResult({ client: own, user: bravo,
    params: { id: String(game.id), action: 'reject-result' }, body: { expectedResultRevision: opened.game.resultRevision } })), { status: 409 });
  assert.equal((await api.getOne({ client, user: bravo, params: { id: String(game.id) } })).game.resultRevision, submitted.game.resultRevision);
  await assert.rejects(withOwnTransaction(own => api.submitResult({ client: own, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id), expectedResultRevision: 'not-a-revision' } })), { status: 400 });
});

test("посторонний не может открыть незавершённую игру по id", async () => {
  const game = await openGame();
  const charlie = await usersRepo.insert(client, {
    name: "Charlie", passwordHash: "s:h", registerNickname: "", telegramContact: "@c",
    rating: 1000, isAdmin: false
  });

  await assert.rejects(
    () => api.getOne({ client, user: charlie, params: { id: String(game.id) } }),
    (err) => err.status === 403
  );
});

async function withOwnTransaction(fn) {
  const own = await pool.connect();
  try {
    await own.query("BEGIN");
    const result = await fn(own);
    await own.query("COMMIT");
    return result;
  } catch (err) {
    await own.query("ROLLBACK");
    throw err;
  } finally {
    own.release();
  }
}

test("отправка результата переводит игру в ожидание подтверждения", async () => {
  const game = await openGame();
  const result = await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });

  assert.equal(result.game.status, "pending_confirmation");
  assert.equal(result.game.pendingResult.submittedBy, alpha.id);
  assert.equal(result.game.pendingResult.result.winnerId, alpha.id);
  assert.equal(result.game.result, null);
});

test("посторонний не может отправить результат", async () => {
  const game = await openGame();
  const charlie = await usersRepo.insert(client, {
    name: "Charlie", passwordHash: "s:h", registerNickname: "", telegramContact: "@c",
    rating: 1000, isAdmin: false
  });

  await assert.rejects(
    () => api.submitResult({
      client, user: charlie, params: { id: String(game.id) },
      body: { scores: scores(alpha.id, bravo.id) }
    }),
    (err) => err.status === 403
  );
});

test("нечисловой id игры отдаёт 404, а не 500", async () => {
  await assert.rejects(
    () => api.submitResult({
      client, user: alpha, params: { id: "abc" },
      body: { scores: scores(alpha.id, bravo.id) }
    }),
    (err) => err.status === 404
  );
});

test("подтверждение начисляет Elo обоим игрокам", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });

  const confirmed = await api.respondToResult({
    client, user: bravo, params: { id: String(game.id), action: "confirm-result" }
  });

  assert.equal(confirmed.game.status, "completed");
  assert.equal(confirmed.game.elo[alpha.id].delta, 16);
  assert.equal(confirmed.game.elo[bravo.id].delta, -16);
  assert.equal(confirmed.game.elo.combined[alpha.id].delta, 16);
  assert.equal(confirmed.game.elo.combined[bravo.id].delta, -16);
  const updatedAlpha = await usersRepo.findById(client, alpha.id);
  const updatedBravo = await usersRepo.findById(client, bravo.id);
  assert.equal(updatedAlpha.rating, 1016);
  assert.equal(updatedBravo.rating, 984);
  assert.equal(updatedAlpha.ratings.combined, 1016);
  assert.equal(updatedBravo.ratings.combined, 984);
});

test("отправитель не может подтвердить свой же результат", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });

  await assert.rejects(
    () => api.respondToResult({
      client, user: alpha, params: { id: String(game.id), action: "confirm-result" }
    }),
    (err) => err.status === 403
  );
});

test("отклонение возвращает игру в открытое состояние", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });

  const rejected = await api.respondToResult({
    client, user: bravo, params: { id: String(game.id), action: "reject-result" }
  });

  assert.equal(rejected.game.status, "open");
  assert.equal(rejected.game.pendingResult, null);
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1000);
});

test("повторное сохранение завершённой игры отклоняется", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });
  await api.respondToResult({
    client, user: bravo, params: { id: String(game.id), action: "confirm-result" }
  });

  await assert.rejects(
    () => api.submitResult({
      client, user: alpha, params: { id: String(game.id) },
      body: { scores: scores(alpha.id, bravo.id) }
    }),
    (err) => err.status === 409
  );
});

test("РЕГРЕСС A1: параллельное подтверждение применяет Elo ровно один раз", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });

  const confirm = () =>
    withOwnTransaction((own) =>
      api.respondToResult({
        client: own,
        user: bravo,
        params: { id: String(game.id), action: "confirm-result" }
      })
    );

  const outcomes = await Promise.allSettled([confirm(), confirm()]);
  const fulfilled = outcomes.filter((item) => item.status === "fulfilled");
  const rejected = outcomes.filter((item) => item.status === "rejected");

  assert.equal(fulfilled.length, 1, "подтвердиться должен ровно один запрос");
  assert.equal(rejected.length, 1, "второй запрос должен получить отказ");
  assert.equal(rejected[0].reason.status, 409);

  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1016);
  assert.equal((await usersRepo.findById(client, bravo.id)).rating, 984);
});

test("РЕГРЕСС A1: параллельная отправка результата не задваивается", async () => {
  const game = await openGame();

  const submit = (user) =>
    withOwnTransaction((own) =>
      api.submitResult({
        client: own, user, params: { id: String(game.id) },
        body: { scores: scores(alpha.id, bravo.id) }
      })
    );

  const outcomes = await Promise.allSettled([submit(alpha), submit(bravo)]);
  const fulfilled = outcomes.filter((item) => item.status === "fulfilled");
  assert.equal(fulfilled.length, 1, "принять надо только одну отправку");

  const stored = await gamesRepo.findById(client, game.id);
  assert.equal(stored.status, "pending_confirmation");
});

test("выход из игры отменяет её без начисления Elo", async () => {
  const game = await openGame();
  const exited = await api.exitGame({
    client, user: alpha, params: { id: String(game.id) }
  });

  assert.equal(exited.game.status, "cancelled");
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1000);
});

test("выйти из завершённой игры нельзя", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });
  await api.respondToResult({
    client, user: bravo, params: { id: String(game.id), action: "confirm-result" }
  });

  await assert.rejects(
    () => api.exitGame({ client, user: alpha, params: { id: String(game.id) } }),
    (err) => err.status === 409
  );
});

test("ожидающую игру может удалить только отправивший результат", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });

  await assert.rejects(
    () => api.exitGame({ client, user: bravo, params: { id: String(game.id) } }),
    (err) => err.status === 403
  );
});

test("HIGH 1: устаревший pending_result с пустой фракцией всё ещё можно подтвердить", async () => {
  const game = await openGame();

  // Simulates data written before validation existed (server.js's
  // resultKillTeamInput tolerated blank input): store the pending result
  // directly via the repository, bypassing submitResult's own validation,
  // with alpha's faction left empty.
  const legacyScores = scores(alpha.id, bravo.id);
  legacyScores[alpha.id] = { ...legacyScores[alpha.id], faction: "" };
  await gamesRepo.savePendingResult(client, game.id, {
    submittedBy: alpha.id,
    pendingResult: {
      submittedBy: alpha.id,
      submittedAt: new Date().toISOString(),
      result: { winnerId: alpha.id, scores: legacyScores, killzone: null, tiebreakers: null }
    }
  });

  const confirmed = await api.respondToResult({
    client, user: bravo, params: { id: String(game.id), action: "confirm-result" }
  });

  assert.equal(confirmed.game.status, "completed");
  assert.equal(confirmed.game.result.scores[alpha.id].faction, "");
});

test("список завершённых игр содержит игроков", async () => {
  const game = await openGame();
  await api.submitResult({
    client, user: alpha, params: { id: String(game.id) },
    body: { scores: scores(alpha.id, bravo.id) }
  });
  await api.respondToResult({
    client, user: bravo, params: { id: String(game.id), action: "confirm-result" }
  });

  const list = await api.listCompleted({ client });
  assert.equal(list.games.length, 1);
  assert.equal(list.games[0].players.length, 2);
  assert.equal("challengeCredits" in list.games[0].players[0], false);
});

test("список завершённых игр фильтруется по площадке", async () => {
  const ttsGame = await gamesRepo.insert(client, { challengeId: null, playerIds: [alpha.id, bravo.id] });
  const irlGame = await gamesRepo.insert(client, {
    challengeId: null,
    playerIds: [alpha.id, bravo.id],
    venueMode: "irl"
  });
  for (const game of [ttsGame, irlGame]) {
    await gamesRepo.saveFinalResult(client, game.id, {
      result: { winnerId: alpha.id, scores: scores(alpha.id, bravo.id) },
      elo: {}
    });
  }

  const tts = await api.listCompleted({ client, query: new URLSearchParams("venue=tts") });
  const irl = await api.listCompleted({ client, query: new URLSearchParams("venue=irl") });

  assert.deepEqual(tts.games.map((game) => game.id), [ttsGame.id]);
  assert.deepEqual(irl.games.map((game) => game.id), [irlGame.id]);
  assert.equal(irl.games[0].venueMode, "irl");
});

test("game history pages contain 25 games and filters search beyond the loaded page", async () => {
  const charlie = await usersRepo.insert(client, {
    name: "Чарли-Тест", passwordHash: "s:h", registerNickname: "", telegramContact: "@c",
    rating: 1000, isAdmin: false
  });
  const ids = [];
  for (let index = 0; index < 52; index++) {
    const player = index < 2 ? charlie : alpha;
    const game = await gamesRepo.insert(client, {
      playerIds: [player.id, bravo.id], venueMode: index < 2 ? "irl" : "tts"
    });
    const resultScores = scores(player.id, bravo.id);
    if (index < 3) resultScores[player.id].faction = "Imperial Navy Breachers";
    await gamesRepo.saveFinalResult(client, game.id, {
      result: { winnerId: player.id, scores: resultScores }, elo: {}
    });
    ids.push(game.id);
  }
  await openGame(); // Active games must not affect page counts.
  await client.query("UPDATE games SET submitted_at = '2026-09-28T12:00:00Z' WHERE status = 'completed'");
  const list = (params) => api.listCompleted({ client, query: new URLSearchParams(params) });
  const first = await list({ page: 1 });
  const second = await list({ page: 2 });
  const last = await list({ page: 999 });
  assert.deepEqual(first.pagination, { currentPage: 1, totalPages: 3, total: 52, pageSize: 25, start: 0, end: 25 });
  assert.equal(second.games.length, 25);
  assert.equal(last.pagination.currentPage, 3);
  assert.equal(last.games.length, 2);
  assert.deepEqual([...first.games, ...second.games, ...last.games].map(game => game.id), [...ids].reverse());
  assert.equal((await api.listCompleted({ client })).games.length, 52, "statistics still loads every completed game");

  const searched = await list({ page: 1, playerQuery: "чАрЛи тЕст" });
  assert.equal(searched.totalCompleted, 52);
  assert.deepEqual(searched.games.map(game => game.id), ids.slice(0, 2).reverse());
  assert.deepEqual(searched.players, [{ id: charlie.id, name: charlie.name, games: 2 }]);
  const selected = await list({ page: 1, playerId: charlie.id, team: "Navy Breachers", venue: "irl" });
  assert.equal(selected.pagination.total, 2);
  const faction = await list({ page: 1, team: "Navy Breachers" });
  assert.equal(faction.pagination.total, 3, "legacy faction aliases remain searchable");
  const empty = await list({ page: 2, playerQuery: "No such player" });
  assert.equal(empty.games.length, 0);
  assert.deepEqual(empty.pagination, { currentPage: 1, totalPages: 1, total: 0, pageSize: 25, start: 0, end: 0 });
});

test("invalid game history page and player filters return 400", async () => {
  for (const params of [{ page: 0 }, { page: -1 }, { page: 1.5 }, { page: "abc" },
    { page: Number.MAX_SAFE_INTEGER + 1 }, { page: 1, playerId: "abc" }, { page: 1, playerId: 2147483648 }]) {
    await assert.rejects(() => api.listCompleted({ client, query: new URLSearchParams(params) }), err => err.status === 400);
  }
});
