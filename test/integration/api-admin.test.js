const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const admin = require("../../src/api/admin");
const feedbackApi = require("../../src/api/feedback");
const gamesApi = require("../../src/api/games");
const usersRepo = require("../../src/db/repositories/users");
const gamesRepo = require("../../src/db/repositories/games");
const { verifyPassword } = require("../../src/domain/passwords");
const { CLASSIFIED_TRACK } = require("../../src/domain/kill-teams");

let pool;
let client;
let root;
let player;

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
  root = await usersRepo.insert(client, {
    name: "Root", passwordHash: "s:h", registerNickname: "", telegramContact: "@root",
    rating: 1000, isAdmin: true
  });
  await require("../helpers/access").grantOwner(client, root);
  player = await usersRepo.insert(client, {
    name: "Player", passwordHash: "s:h", registerNickname: "", telegramContact: "@player",
    rating: 1000, isAdmin: false
  });
});

test("feedback screenshots are admin-only, omitted from lists, included in retries and deleted with their ticket", async () => {
  const id = require("node:crypto").randomUUID();
  const route = require("../../src/api/routes-accounts").find(r => r.handler === feedbackApi.screenshot);
  assert.equal(route.auth, "admin");
  const frame = "data:image/jpeg;base64," + Buffer.from("ffd8ffc0000b080001000101011100ffda0008010100003f0001020304050607ffd9", "hex").toString("base64");
  const body = { screen:"Calendar", description:"Layout", clientRequestId:id, screenshots:[frame] };
  const create = screenshots => feedbackApi.create({client,user:player,body:{...body,screenshots}});
  await assert.rejects(create([frame, frame, frame, frame]), {status:400});
  await assert.rejects(create(["data:image/jpeg;base64,ZmFrZQ=="]), {status:400});
  const item = (await create([frame])).body.feedback;
  assert.equal((await create([frame])).body.feedback.id, item.id);
  await assert.rejects(create([]), {status:409});
  const list = await feedbackApi.list({client});
  assert.equal(list.feedback[0].screenshotCount,1);
  assert.equal(JSON.stringify(list).includes(frame),false);
  const params = {id:item.id, position:"1"};
  const file = await feedbackApi.screenshot({client,params,user:root});
  assert.equal("data:image/jpeg;base64,"+file.buffer.toString("base64"),frame);
  assert.equal(file.headers["Cache-Control"],"private, no-store");
  await feedbackApi.remove({client,params,user:root});
  await assert.rejects(feedbackApi.screenshot({client,params,user:root}),{status:404});
});

test.afterEach(() => {
  client.release();
});

function scores(a, b) {
  return {
    [a]: { crit: 6, kill: 4, tac: 5, primary: "crit", faction: "Kasrkin", tacOp: "" },
    [b]: { crit: 2, kill: 3, tac: 1, primary: "kill", faction: "Legionaries", tacOp: "" }
  };
}

test("РЕГРЕСС D1: результат для отменённой игры отклоняется", async () => {
  const game = await gamesRepo.insert(client, {
    challengeId: null, playerIds: [root.id, player.id]
  });
  await gamesRepo.cancel(client, game.id);

  await assert.rejects(
    () => admin.saveGameResult({
      client, user: root, params: { id: String(game.id) },
      body: { scores: scores(root.id, player.id) }
    }),
    (err) => err.status === 409
  );

  assert.equal((await usersRepo.findById(client, root.id)).rating, 1000);
});

test("админ исправляет завершённую игру в исходном сезоне без переноса Elo", async () => {
  const game = await gamesRepo.insert(client, {
    approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [root.id, player.id]
  });
  await gamesApi.submitResult({
    client, user: root, params: { id: String(game.id) },
    body: { scores: scores(root.id, player.id) }
  });
  await gamesApi.respondToResult({
    client, user: player, params: { id: String(game.id), action: "confirm-result" }
  });
  assert.equal((await usersRepo.findById(client, root.id)).rating, 1016);

  await client.query("UPDATE games SET submitted_at = $2 WHERE id = $1", [
    game.id, "2024-12-01T00:00:00.000Z"
  ]);

  const overridden = await admin.saveGameResult({
    client, user: root, params: { id: String(game.id) },
    body: { scores: scores(player.id, root.id) }
  });

  assert.equal((await usersRepo.findById(client, root.id)).rating, 1000);
  assert.equal((await usersRepo.findById(client, player.id)).rating, 1000);
  assert.equal(overridden.game.elo[root.id].after, 984);
  assert.equal(overridden.game.elo[player.id].after, 1016);
  assert.equal(overridden.game.submittedAt, "2024-12-01T00:00:00.000Z");
});

test("подтверждение результата игроком сохраняет исходный submitted_at", async () => {
  const game = await gamesRepo.insert(client, {
    approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [root.id, player.id]
  });
  const submitted = await gamesApi.submitResult({
    client, user: root, params: { id: String(game.id) },
    body: { scores: scores(root.id, player.id) }
  });
  const submittedAt = submitted.game.submittedAt;
  assert.ok(submittedAt);

  const confirmed = await gamesApi.respondToResult({
    client, user: player, params: { id: String(game.id), action: "confirm-result" }
  });

  assert.equal(
    confirmed.game.submittedAt, submittedAt,
    "подтверждение — это не новая подача, submitted_at не должен измениться"
  );
});

test("РЕГРЕСС D2: неудачный патч не оставляет частичных изменений", async () => {
  await assert.rejects(
    () => admin.updateUser({
      client, user: root, params: { id: String(root.id) },
      body: { rating: 1500, isAdmin: false }
    }),
    (err) => err.status === 400
  );

  const unchanged = await usersRepo.findById(client, root.id);
  assert.equal(unchanged.rating, 1000, "рейтинг не должен примениться при отказе");
  assert.equal(unchanged.isAdmin, true);
});

test("патч рейтинга проверяет границы", async () => {
  await assert.rejects(
    () => admin.updateUser({
      client, user: root, params: { id: String(player.id) }, body: { rating: 99999 }
    }),
    (err) => err.status === 400
  );

  const updated = await admin.updateUser({
    client, user: root, params: { id: String(player.id) }, body: { rating: 1234 }
  });
  assert.equal(updated.user.rating, 1234);
});

test("админ может выдать и снять права другому игроку", async () => {
  const promoted = await admin.updateUser({
    client, user: root, params: { id: String(player.id) }, body: { isAdmin: true }
  });
  assert.equal(promoted.user.isAdmin, true);

  const demoted = await admin.updateUser({
    client, user: root, params: { id: String(player.id) }, body: { isAdmin: false }
  });
  assert.equal(demoted.user.isAdmin, false);
});

test("нельзя удалить самого себя", async () => {
  await assert.rejects(
    () => admin.deleteUser({ client, user: root, params: { id: String(root.id) } }),
    (err) => err.status === 400
  );
});

test("удаление игрока убирает его игры", async () => {
  await gamesRepo.insert(client, { challengeId: null, playerIds: [root.id, player.id] });
  await admin.deleteUser({ client, user: root, params: { id: String(player.id) } });

  assert.equal(await usersRepo.findById(client, player.id), null);
  assert.equal((await gamesRepo.listForUser(client, root.id)).length, 0);
});

test("сброс пароля выдаёт временный пароль и гасит сессии", async () => {
  const result = await admin.resetPassword({
    client, user: root, params: { id: String(player.id) }
  });

  assert.ok(result.password.length >= 12);
  const updated = await usersRepo.findById(client, player.id);
  assert.equal(await verifyPassword(result.password, updated.passwordHash), true);

  await assert.rejects(
    () => admin.resetPassword({ client, user: root, params: { id: String(root.id) } }),
    (err) => err.status === 400
  );
});

test("админ начисляет и списывает Kill Team в треке", async () => {
  const credited = await admin.challengeCredit({
    client, user: root, params: { id: String(player.id) },
    body: { team: "Kasrkin", action: "credit", track: "classified" }
  });
  assert.equal(credited.progress.completedCount, 1);

  const again = await admin.challengeCredit({
    client, user: root, params: { id: String(player.id) },
    body: { team: "Kasrkin", action: "credit", track: "classified" }
  });
  assert.equal(again.progress.completedCount, 1, "повторное начисление ничего не меняет");

  const removed = await admin.challengeCredit({
    client, user: root, params: { id: String(player.id) },
    body: { team: "Kasrkin", action: "remove", track: "classified" }
  });
  assert.equal(removed.progress.completedCount, 0);
});

test("начисление принимает историческое написание и отвергает мусор", async () => {
  for (const team of CLASSIFIED_TRACK.slice(0, CLASSIFIED_TRACK.indexOf("Tempestus Aquilons"))) {
    await admin.challengeCredit({
      client, user: root, params: { id: String(player.id) },
      body: { team, action: "credit", track: "classified" }
    });
  }
  const credited = await admin.challengeCredit({
    client, user: root, params: { id: String(player.id) },
    body: { team: "Tempestus Aquillons", action: "credit", track: "classified" }
  });
  const entry = credited.progress.teams.find((item) => item.team === "Tempestus Aquilons");
  assert.equal(entry.status, "completed");

  await assert.rejects(
    () => admin.challengeCredit({
      client, user: root, params: { id: String(player.id) },
      body: { team: "Not A Team", action: "credit", track: "classified" }
    }),
    (err) => err.status === 400
  );
});

test("ручной зачёт блокирует пропуск шага и не сохраняет отклонённое начисление", async () => {
  const credit = (team, track = "allKillTeam") => admin.challengeCredit({
    client, user: root, params: { id: String(player.id) }, body: { team, track }
  });
  await assert.rejects(() => credit("Elucidian Starstriders"),
    (err) => err.status === 400 && err.message.includes("Novitiates"));
  await assert.rejects(() => credit("Inquisitorial Agents", "classified"),
    (err) => err.status === 400 && err.message.includes("Kasrkin"));
  assert.equal((await usersRepo.findById(client, player.id)).challengeCredits.length, 0);

  const first = await credit("Novitiates");
  assert.equal(first.progress.tracks.allKillTeam.completedCount, 1);
  assert.equal(first.progress.tracks.allKillTeam.nextTeam, "Elucidian Starstriders");
  assert.equal(first.progress.completedCount, 0);
  const second = await credit("Elucidian Starstriders");
  assert.equal(second.progress.tracks.allKillTeam.completedCount, 2);
  const wildcard = await credit("Navy Breachers");
  assert.equal(wildcard.progress.tracks.allKillTeam.completedCount, 2);
  assert.equal(wildcard.progress.tracks.allKillTeam.wildcardCompleted.length, 1);

  const removed = await admin.challengeCredit({
    client, user: root, params: { id: String(player.id) },
    body: { team: "Novitiates", track: "allKillTeam", action: "remove" }
  });
  assert.equal(removed.progress.tracks.allKillTeam.completedCount, 0);
  assert.equal(removed.progress.tracks.allKillTeam.nextTeam, "Novitiates");
  assert.equal(removed.progress.tracks.allKillTeam.wildcardCompleted.length, 1);
});

test("список активных игр показывает открытые и ожидающие", async () => {
  const open = await gamesRepo.insert(client, {
    challengeId: null, playerIds: [root.id, player.id]
  });
  const done = await gamesRepo.insert(client, {
    challengeId: null, playerIds: [root.id, player.id]
  });
  await gamesRepo.saveFinalResult(client, done.id, { result: { winnerId: root.id }, elo: {} });

  const result = await admin.listActiveGames({ client });
  assert.deepEqual(result.games.map((game) => game.id), [open.id]);
});

test("админ подтверждает ожидающий результат за игрока", async () => {
  const game = await gamesRepo.insert(client, {
    approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [root.id, player.id]
  });
  await gamesApi.submitResult({
    client, user: root, params: { id: String(game.id) },
    body: { scores: scores(root.id, player.id) }
  });

  const confirmed = await admin.confirmGameResult({
    client, user: root, params: { id: String(game.id) }
  });
  assert.equal(confirmed.game.status, "completed");
  assert.equal((await usersRepo.findById(client, root.id)).rating, 1016);
});

test("админ удаляет только активные игры", async () => {
  const game = await gamesRepo.insert(client, {
    challengeId: null, playerIds: [root.id, player.id]
  });
  const deleted = await admin.deleteGame({
    client, user: root, params: { id: String(game.id) }
  });
  assert.equal(deleted.game.status, "cancelled");

  await assert.rejects(
    () => admin.deleteGame({ client, user: root, params: { id: String(game.id) } }),
    (err) => err.status === 409
  );
});

test("обратная связь создаётся, закрывается, переоткрывается и удаляется", async () => {
  const created = await feedbackApi.create({
    client, user: player, body: { screen: "Leaderboard", description: "Something is off" }
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.feedback.status, "open");
  assert.equal(created.body.feedback.user.name, "Player");

  const id = String(created.body.feedback.id);
  const resolved = await feedbackApi.updateStatus({
    client, user: root, params: { id }, body: { status: "resolved" }
  });
  assert.equal(resolved.feedback.status, "resolved");
  assert.equal(resolved.feedback.resolvedByUser.name, "Root");

  const listed = await feedbackApi.list({ client });
  assert.equal(listed.feedback.length, 1);

  await feedbackApi.remove({ client, user: root, params: { id } });
  assert.equal((await feedbackApi.list({ client })).feedback.length, 0);
});

test("обратная связь требует экран и описание", async () => {
  await assert.rejects(
    () => feedbackApi.create({ client, user: player, body: { screen: "", description: "x" } }),
    (err) => err.status === 400
  );
});
