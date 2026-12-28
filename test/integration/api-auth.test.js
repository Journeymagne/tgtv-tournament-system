const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const auth = require("../../src/api/auth");
const weaponProfiles = require("../../src/api/weapon-profiles");
const users = require("../../src/db/repositories/users");
const { HttpError } = require("../../src/http/io");

let pool;
let client;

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
});

test.afterEach(() => {
  client.release();
});

function body(name, overrides = {}) {
  return {
    name,
    password: "password123",
    confirmPassword: "password123",
    telegramContact: `@${name.toLowerCase()}`,
    registerNickname: name,
    ...overrides
  };
}

function requestWithCookie(token) {
  return { headers: { cookie: `sid=${token}` } };
}

// Mirrors withTransaction in src/db/pool.js: register/setup-admin no longer manage
// their own transaction (the router does, via tx: true routes), so any test that
// depends on their advisory-lock serialization has to supply the ambient transaction
// itself — otherwise pg_advisory_xact_lock takes and releases within its own
// single-statement implicit transaction and never actually serializes anything.
async function withTx(client, fn) {
  await client.query("BEGIN");
  try {
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

test("weapon profiles are private by account and mode, and deletion requires the displayed revision", async () => {
  const owner = (await withTx(client, () => auth.register({ client, body: body("Archer") }))).body.user;
  const other = (await withTx(client, () => auth.register({ client, body: body("Fencer") }))).body.user;
  const ctx = (user, mode = 'shoot', payload) => ({ client, user, params: { mode }, body: payload,
    req: { headers: { 'x-weapon-profile-account': String(user.id) } } });
  const model = { numDice: 4, diceStat: 3, normDmg: 3, critDmg: 4, abilities: [], shootWeaponRounds: { px: 'second' } };
  const profile = { name: 'Shared name', model };
  await withTx(client, () => weaponProfiles.save(ctx(owner, 'shoot', profile)));
  const [initial] = (await weaponProfiles.list(ctx(owner))).profiles;
  assert.deepEqual(initial.model, model);
  assert.deepEqual((await weaponProfiles.list(ctx(other))).profiles, []);
  assert.deepEqual((await weaponProfiles.list(ctx(owner, 'fight'))).profiles, []);
  await assert.rejects(() => withTx(client, () => weaponProfiles.remove(ctx(other, 'shoot', initial))), { status: 412 });
  const switched = ctx(other, 'shoot', profile);
  switched.req.headers['x-weapon-profile-account'] = String(owner.id);
  await assert.rejects(() => withTx(client, () => weaponProfiles.save(switched)), { status: 401 });
  await withTx(client, () => weaponProfiles.save(ctx(owner, 'shoot', { ...profile, model: { ...model, numDice: 5 } })));
  await assert.rejects(() => withTx(client, () => weaponProfiles.remove(ctx(owner, 'shoot', initial))), { status: 412 });
  const [updated] = (await weaponProfiles.list(ctx(owner))).profiles;
  assert.equal(updated.model.numDice, 5);
  await withTx(client, () => weaponProfiles.remove(ctx(owner, 'shoot', updated)));
  assert.deepEqual((await weaponProfiles.list(ctx(owner))).profiles, []);
});

test("legacy weapon imports keep conflicting profiles and a retry never resurrects a deleted item", async () => {
  const user = (await withTx(client, () => auth.register({ client, body: body("Importer") }))).body.user;
  const ctx = payload => ({ client, user, params: { mode: 'fight' }, body: payload,
    req: { headers: { 'x-weapon-profile-account': String(user.id) } } });
  const model = { numDice: 4, diceStat: 3, normDmg: 3, critDmg: 4, abilities: [] };
  const original = { name: 'Sword', model };
  await withTx(client, () => weaponProfiles.save(ctx(original)));
  const batch = { importId: require('node:crypto').randomUUID(), profiles: [
    { name: 'Sword', model: { ...model, numDice: 6 } }, { name: 'Sword (2)', model },
  ] };
  await withTx(client, () => weaponProfiles.importLegacy(ctx(batch)));
  const rows = (await weaponProfiles.list(ctx())).profiles;
  assert.deepEqual(new Map(rows.map(row => [row.name, row.model.numDice])),
    new Map([['Sword', 4], ['Sword (2)', 4], ['Sword (3)', 6]]));
  await withTx(client, () => weaponProfiles.remove(ctx(rows.find(row => row.name === 'Sword (3)'))));
  await withTx(client, () => weaponProfiles.importLegacy(ctx(batch)));
  assert.deepEqual((await weaponProfiles.list(ctx())).profiles.map(row => row.name).sort(), ['Sword', 'Sword (2)']);
});

test("регистрация возвращает 201 и ставит cookie", async () => {
  const result = await auth.register({ client, body: body("Alpha") });

  assert.equal(result.status, 201);
  assert.equal(result.body.user.name, "Alpha");
  assert.equal(result.body.user.isAdmin, false);
  assert.ok(result.headers["Set-Cookie"].startsWith("sid="));
  assert.ok(result.headers["Set-Cookie"].includes("HttpOnly"));
  assert.ok(result.headers["Set-Cookie"].includes("SameSite=Lax"));
});

test("хеш пароля не попадает в ответ", async () => {
  const result = await auth.register({ client, body: body("Alpha") });
  assert.ok(!JSON.stringify(result.body).includes("passwordHash"));
});

test("второй пользователь администратором не становится", async () => {
  await auth.register({ client, body: body("Alpha") });
  const second = await auth.register({ client, body: body("Bravo") });
  assert.equal(second.body.user.isAdmin, false);
});

test("занятое имя отклоняется с 409", async () => {
  await auth.register({ client, body: body("Alpha") });
  await assert.rejects(
    () => auth.register({ client, body: body("alpha") }),
    (err) => err instanceof HttpError && err.status === 409
  );
});

test("короткий пароль и несовпадение отклоняются", async () => {
  await assert.rejects(
    () => auth.register({ client, body: body("Alpha", { password: "12345", confirmPassword: "12345" }) }),
    (err) => err.status === 400
  );
  await assert.rejects(
    () => auth.register({ client, body: body("Alpha", { confirmPassword: "other12345" }) }),
    (err) => err.status === 400
  );
});

test("Telegram обязателен", async () => {
  await assert.rejects(
    () => auth.register({ client, body: body("Alpha", { telegramContact: "" }) }),
    (err) => err.status === 400
  );
});

test("setup-admin отключён: владелец назначается локальной командой", async () => {
  await assert.rejects(() => auth.setupAdmin({client,body:body("Root")}), err=>err.status===410);
  assert.equal(await users.hasAdmin(client), false);
});

test("вход по никнейму без учёта регистра и пробелов выдаёт сессию", async () => {
  await auth.register({ client, body: body("Alpha") });
  const result = await auth.login({ client, body: { name: "  aLpHa  ", password: "password123" } });

  assert.equal(result.status, 200);
  assert.equal(result.body.user.name, "Alpha");
  assert.ok(result.headers["Set-Cookie"].startsWith("sid="));
});

test("вход по подтверждённой почте выдаёт сессию того же аккаунта", async () => {
  const registered = await auth.register({ client, body: body("Alpha") });
  await client.query(
    "INSERT INTO user_email_accounts(user_id,email,verified_at) VALUES($1,$2,NOW())",
    [registered.body.user.id, "long.nickname.contact@example.com"]
  );

  const result = await auth.login({ client, body: {
    name: "  Long.Nickname.Contact@EXAMPLE.COM  ", password: "password123"
  } });
  assert.equal(result.status, 200);
  assert.equal(result.body.user.id, registered.body.user.id);
  const token = /sid=([^;]+)/.exec(result.headers["Set-Cookie"])[1];
  const user = await auth.loadUserFromRequest(client, requestWithCookie(token));
  assert.equal(user.id, registered.body.user.id);
});

test("неподтверждённый чужой адрес не меняет владельца входа по почте", async () => {
  const alpha = await auth.register({ client, body: body("Alpha") });
  const bravo = await auth.register({ client, body: body("Bravo", {
    password: "otherPassword123", confirmPassword: "otherPassword123"
  }) });
  await client.query(
    "INSERT INTO user_email_accounts(user_id,email,verified_at) VALUES($1,$2,NOW())",
    [alpha.body.user.id, "shared@example.com"]
  );
  await client.query(
    "INSERT INTO user_email_accounts(user_id,pending_email) VALUES($1,$2)",
    [bravo.body.user.id, "shared@example.com"]
  );

  const result = await auth.login({ client, body: {
    name: "shared@example.com", password: "password123"
  } });
  assert.equal(result.body.user.id, alpha.body.user.id);
  await assert.rejects(() => auth.login({ client, body: {
    name: "shared@example.com", password: "otherPassword123"
  } }), err => err.status === 401);
});

test("ожидающая смена почты сохраняет старый адрес, подтверждение заменяет его", async () => {
  const registered = await auth.register({ client, body: body("Alpha") });
  await client.query(
    "INSERT INTO user_email_accounts(user_id,email,verified_at,pending_email) VALUES($1,$2,NOW(),$3)",
    [registered.body.user.id, "old@example.com", "new@example.com"]
  );
  const login = name => auth.login({ client, body: { name, password: "password123" } });
  assert.equal((await login("old@example.com")).body.user.id, registered.body.user.id);
  const pendingError = await login("new@example.com").catch(err => err);
  const missingError = await login("missing@example.com").catch(err => err);
  const malformedError = await login("invalid@").catch(err => err);
  for (const error of [pendingError, missingError, malformedError]) {
    assert.equal(error.status, 401);
    assert.equal(error.message, "Invalid name or password");
  }

  await client.query(
    "UPDATE user_email_accounts SET email=pending_email,pending_email=NULL WHERE user_id=$1",
    [registered.body.user.id]
  );
  await assert.rejects(() => login("old@example.com"), err => err.status === 401);
  assert.equal((await login("new@example.com")).body.user.id, registered.body.user.id);
  assert.equal((await login("Alpha")).body.user.id, registered.body.user.id);
});

test("неверный пароль и неизвестное имя дают один и тот же 401", async () => {
  await auth.register({ client, body: body("Alpha") });

  const wrongPassword = await auth
    .login({ client, body: { name: "Alpha", password: "nope" } })
    .catch((err) => err);
  const unknownName = await auth
    .login({ client, body: { name: "Ghost", password: "nope" } })
    .catch((err) => err);

  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownName.status, 401);
  assert.equal(wrongPassword.message, unknownName.message);
});

test("loadUserFromRequest узнаёт пользователя по cookie", async () => {
  const registered = await auth.register({ client, body: body("Alpha") });
  const token = /sid=([^;]+)/.exec(registered.headers["Set-Cookie"])[1];

  const loaded = await auth.loadUserFromRequest(client, requestWithCookie(token));
  assert.equal(loaded.name, "Alpha");

  assert.equal(await auth.loadUserFromRequest(client, { headers: {} }), null);
  assert.equal(await auth.loadUserFromRequest(client, requestWithCookie("bogus")), null);
});

test("logout гасит сессию и обнуляет cookie", async () => {
  const registered = await auth.register({ client, body: body("Alpha") });
  const token = /sid=([^;]+)/.exec(registered.headers["Set-Cookie"])[1];

  const result = await auth.logout({ client, req: requestWithCookie(token) });
  assert.equal(result.body.ok, true);
  assert.ok(result.headers["Set-Cookie"].includes("Max-Age=0"));
  assert.equal(await auth.loadUserFromRequest(client, requestWithCookie(token)), null);
});

test("me без сессии сообщает только о наличии администратора", async () => {
  const empty = await auth.me({ client, user: null });
  assert.equal(empty.user, null);
  assert.equal(empty.hasAdmin, false);

  await auth.register({ client, body: body("Alpha") });
  const withAdmin = await auth.me({ client, user: null });
  assert.equal(withAdmin.hasAdmin, false);
  const first = await users.findByNameKey(client, "alpha");
  await require("../../src/db/repositories/access").initializeOwner(client, first.id);
  assert.equal((await auth.me({client,user:null})).hasAdmin, true);
});

test("updateMe меняет профиль и требует текущий пароль для смены пароля", async () => {
  await auth.register({ client, body: body("Alpha") });
  const user = await users.findByNameKey(client, "alpha");

  const renamed = await auth.updateMe({ client, user, body: { name: "Alpha Two" } });
  assert.equal(renamed.user.name, "Alpha Two");

  const fresh = await users.findById(client, user.id);
  await assert.rejects(
    () => auth.updateMe({ client, user: fresh, body: { currentPassword: "wrong", newPassword: "brandnew1" } }),
    (err) => err.status === 401
  );

  await auth.updateMe({
    client,
    user: fresh,
    body: { currentPassword: "password123", newPassword: "brandnew1" }
  });
  const after = await users.findById(client, user.id);
  const { verifyPassword } = require("../../src/domain/passwords");
  assert.equal(await verifyPassword("brandnew1", after.passwordHash), true);
});

test("updateMe не меняет профиль при неверном currentPassword в том же запросе", async () => {
  await auth.register({ client, body: body("Alpha") });
  const user = await users.findByNameKey(client, "alpha");

  await assert.rejects(
    () =>
      auth.updateMe({
        client,
        user,
        body: { name: "Alpha Renamed", currentPassword: "wrong", newPassword: "brandnew1" }
      }),
    (err) => err.status === 401
  );

  const fresh = await users.findById(client, user.id);
  assert.equal(fresh.name, "Alpha");
});

test("конкурентная первая регистрация не создаёт двух администраторов", async () => {
  const clientA = await pool.connect();
  const clientB = await pool.connect();
  try {
    const [alpha, bravo] = await Promise.all([
      withTx(clientA, () => auth.register({ client: clientA, body: body("Racer1") })),
      withTx(clientB, () => auth.register({ client: clientB, body: body("Racer2") }))
    ]);

    const admins = [alpha.body.user.isAdmin, bravo.body.user.isAdmin].filter(Boolean);
    assert.equal(admins.length, 0);
  } finally {
    clientA.release();
    clientB.release();
  }
});

test("updateMe отклоняет занятое имя", async () => {
  await auth.register({ client, body: body("Alpha") });
  await auth.register({ client, body: body("Bravo") });
  const alpha = await users.findByNameKey(client, "alpha");

  await assert.rejects(
    () => auth.updateMe({ client, user: alpha, body: { name: "Bravo" } }),
    (err) => err.status === 409
  );
});

test("concurrent registration of the same normalized name returns 201 and 409", async () => {
  const connections = await Promise.all([pool.connect(), pool.connect()]);
  let checked = 0;
  let releaseChecks;
  const bothChecked = new Promise(resolve => { releaseChecks = resolve; });
  const seen = [];
  // Gate real SELECT replies, after both transactions observed the name absent.
  // Neither transaction can insert before the other has completed its check.
  const clients = connections.map(connection => ({
    async query(sql, params) {
      const result = await connection.query(sql, params);
      if (/SELECT 1 FROM users WHERE name_key/.test(sql)) {
        seen.push(result.rows.length);
        if (++checked === 2) releaseChecks();
        await bothChecked;
      }
      return result;
    }
  }));
  try {
    const outcomes = await Promise.allSettled(clients.map((connection, index) =>
      withTx(connection, () => auth.register({ client: connection,
        body: body(index ? "  rAcEr  " : "Racer") }))));
    assert.deepEqual(seen, [0, 0], "both checks must precede either insertion");
    const winners = outcomes.filter(result => result.status === "fulfilled");
    const losers = outcomes.filter(result => result.status === "rejected");
    assert.equal(winners.length, 1);
    assert.equal(winners[0].value.status, 201);
    assert.equal(losers.length, 1);
    assert.equal(losers[0].reason.status, 409);
    assert.equal(losers[0].reason.message, "This name is already taken");
    const { rows } = await client.query("SELECT name_key FROM users");
    assert.deepEqual(rows, [{ name_key: "racer" }]);
    assert.equal((await client.query("SELECT count(*)::int AS count FROM sessions")).rows[0].count, 1);
  } finally {
    for (const connection of connections) connection.release();
  }
});

test("registration propagates uniqueness violations unrelated to the username", async () => {
  await auth.register({ client, body: body("First", { telegramContact: "@shared" }) });
  await client.query("CREATE UNIQUE INDEX auth_test_telegram_unique ON users(telegram_contact)");
  try {
    await assert.rejects(
      () => withTx(client, () => auth.register({ client,
        body: body("Second", { telegramContact: "@shared" }) })),
      error => error.code === "23505" && error.constraint === "auth_test_telegram_unique" && !error.status
    );
  } finally {
    await client.query("DROP INDEX auth_test_telegram_unique");
  }
});

test("MEDIUM 1: гонка при записи имени (23505) отображается как 409, а не 500", async () => {
  await auth.register({ client, body: body("Alice") });
  await auth.register({ client, body: body("Bob") });
  const alice = await users.findByNameKey(client, "alice");
  const bob = await users.findByNameKey(client, "bob");

  const clientA = await pool.connect();
  const clientB = await pool.connect();
  try {
    await clientA.query("BEGIN");
    await clientB.query("BEGIN");

    // clientA claims "Charlie" for Alice inside its own OPEN (uncommitted)
    // transaction -- exactly the TOCTOU window an unlocked
    // isNameTaken-then-write leaves open for a concurrent request.
    await users.updateProfile(clientA, alice.id, { name: "Charlie" });

    // clientB tries to write the same name for Bob via the fixed helper
    // directly (bypassing isNameTaken, whose own outcome would otherwise
    // depend on real timing here). Its UPDATE blocks on clientA's
    // uncommitted unique-index entry until clientA resolves.
    const promiseB = auth.applyProfilePatch(clientB, bob.id, { name: "Charlie" });

    const rejected = assert.rejects(promiseB,
      (err) => err.status === 409 && err.message === "This name is already taken");
    await clientA.query("COMMIT");
    await rejected;
  } finally {
    await clientA.query("ROLLBACK").catch(() => {});
    await clientB.query("ROLLBACK").catch(() => {});
    clientA.release();
    clientB.release();
  }
});

test("a player deletes the account with the password, once nothing depends on it", async () => {
  const games = require("../../src/db/repositories/games");
  const players = [];
  for (const name of ["Owner", "Leaver", "Rival"]) players.push((await withTx(client, () => auth.register({ client, body: body(name) }))).body.user);
  const [owner, leaver, rival] = players;
  await client.query("INSERT INTO platform_ownership(owner_user_id) VALUES ($1)", [owner.id]);
  const remove = (user, password = "password123") => withTx(client, () => auth.deleteMe({ client, user, body: { password }, req: requestWithCookie("x") }));

  await assert.rejects(remove(leaver, "wrong"), { status: 403 });
  await assert.rejects(remove(leaver, ""), { status: 403 });
  await assert.rejects(remove(owner), { status: 409 });

  const game = await games.insert(client, { approvedOpsId: "approved-ops-2025", challengeId: null, playerIds: [leaver.id, rival.id], venueMode: "tts" });
  await assert.rejects(remove(leaver), { status: 409, message: /open games/ });
  await games.saveFinalResult(client, game.id, { result: { winnerId: leaver.id, scores: {} } });

  const { rows: [team] } = await client.query("INSERT INTO player_teams(slug,name,name_key,leader_user_id) VALUES ('t','T','t',$1) RETURNING id", [leaver.id]);
  await assert.rejects(remove(leaver), { status: 409, message: /teams you lead/ });
  await client.query("UPDATE player_teams SET archived_at=NOW() WHERE id=$1", [team.id]);

  const result = await remove(leaver);
  assert.match(result.headers["Set-Cookie"], /sid=;/);
  assert.equal(await users.findById(client, leaver.id), null);
  const { rows } = await client.query("SELECT display_name_snapshot AS name FROM game_participants WHERE game_id=$1 ORDER BY slot", [game.id]);
  assert.deepEqual(rows.map(row => row.name), ["Deleted player", "Rival"], "the opponent keeps the match");
});

test("profile edits merge unrelated fields and reject a stale edit of the same field", async () => {
  await auth.register({ client, body: body("Alpha") });
  const user = await users.findByNameKey(client, "alpha");
  const edit = patch => withTx(client, () => auth.updateMe({ client, user, body: patch }));
  await edit({ telegramContact: "@fresh", expectedProfile: { telegramContact: "@alpha" } });
  await edit({ registerNickname: "New", expectedProfile: { registerNickname: "Alpha" } });
  await assert.rejects(edit({ telegramContact: "@stale", expectedProfile: { telegramContact: "@alpha" } }), { status: 409 });
  const fresh = await users.findById(client, user.id);
  assert.equal(fresh.registerNickname, "New");
  assert.equal(fresh.telegramContact, "@fresh");
});
