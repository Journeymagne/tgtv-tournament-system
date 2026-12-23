const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const usersRepo = require("../../src/db/repositories/users");
const gamesRepo = require("../../src/db/repositories/games");

let pool, client, alpha, bravo, charlie;

test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool);
  await migrate(pool);
});
test.after(async () => { await pool.end(); });
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  await client.query("TRUNCATE sessions, feedback, games, challenges, users RESTART IDENTITY CASCADE");
  const create = (name) => usersRepo.insert(client, { name, passwordHash: "s:h", rating: 1000 });
  [alpha, bravo, charlie] = [await create("Alpha"), await create("Bravo"), await create("Charlie")];
});
test.afterEach(async () => { await client.query("ROLLBACK"); client.release(); });

test("the games table has a GIN index on its players and replaying the migration changes nothing", async () => {
  // Read on the test connection: it holds the TRUNCATE lock on games.
  const read = async () => (await client.query(
    "SELECT indexdef FROM pg_indexes WHERE schemaname='tournaments' AND indexname='games_player_ids_gin'")).rows;
  const [index] = await read();
  assert.match(index.indexdef, /ON tournaments\.games USING gin \(player_ids\)/);
  await require("../../src/db/migrations/191_games_player_ids_gin").up(client);
  assert.deepEqual(await read(), [index]);
});

test("player lookups return the games they returned before the index", async () => {
  const insert = (playerIds, extra = {}) => gamesRepo.insert(client, { challengeId: null, playerIds, ...extra });
  const open = await insert([alpha.id, bravo.id]);
  const completed = await insert([bravo.id, alpha.id]);
  const irl = await insert([alpha.id, charlie.id], { venueMode: "irl" });
  const pending = await insert([alpha.id, bravo.id]);
  const others = await insert([bravo.id, charlie.id]);
  await gamesRepo.saveFinalResult(client, completed.id, { result: { winnerId: alpha.id, scores: {} }, elo: null });
  await gamesRepo.saveFinalResult(client, irl.id, { result: { winnerId: charlie.id, scores: {} }, elo: null });
  await gamesRepo.savePendingResult(client, pending.id, { submittedBy: alpha.id, pendingResult: { result: { winnerId: alpha.id, scores: {} } } });
  const ids = (games) => games.map((game) => game.id).sort((a, b) => a - b);

  assert.deepEqual(ids(await gamesRepo.listForUser(client, alpha.id)), [open.id, completed.id, irl.id, pending.id]);
  assert.deepEqual(ids(await gamesRepo.listForUser(client, charlie.id)), [irl.id, others.id]);
  assert.deepEqual(ids(await gamesRepo.listForUser(client, String(bravo.id))), [open.id, completed.id, pending.id, others.id]);
  assert.deepEqual(await gamesRepo.listForUser(client, 999999), []);
  assert.deepEqual(await gamesRepo.listForUser(client, null), []);
  assert.deepEqual(ids(await gamesRepo.listCompletedForUser(client, alpha.id)), [completed.id, irl.id]);
  assert.deepEqual(ids(await gamesRepo.listCompletedForUser(client, alpha.id, "irl")), [irl.id]);
  assert.deepEqual(ids(await gamesRepo.listPendingForUser(client, bravo.id)), [pending.id]);
  assert.deepEqual(await gamesRepo.listPendingForUser(client, charlie.id), []);
  // Either order of the pair, and a player is not "between" themselves and a stranger.
  assert.ok([open.id, pending.id].includes((await gamesRepo.findActiveBetween(client, bravo.id, alpha.id)).id));
  assert.equal(await gamesRepo.findActiveBetween(client, alpha.id, charlie.id), null);
  assert.equal(await gamesRepo.findActiveBetween(client, charlie.id, 999999), null);

  const counts = await usersRepo.listWithGameCounts(client);
  const played = Object.fromEntries((counts.users || counts.items || counts.rows || counts).map((user) => [user.name, user.gamesPlayed]));
  assert.deepEqual(played, { Alpha: 2, Bravo: 1, Charlie: 1 });
});

test("on a table of real size no player lookup reads the whole table", async () => {
  // 30,000 games between 3,000 players, mostly completed, as on the live site.
  // The planner is left to choose: on this volume it has to prefer the index itself.
  await client.query(`
    INSERT INTO games (player_ids, status, venue_mode, submitted_at)
    SELECT ARRAY[1000 + (n * 7919) % 3000, 1000 + (n * 31 + 1) % 3000],
      CASE WHEN n % 20 = 0 THEN 'open' WHEN n % 20 = 1 THEN 'pending_confirmation' ELSE 'completed' END,
      CASE WHEN n % 3 = 0 THEN 'irl' ELSE 'tts' END, NOW() - (n || ' minutes')::interval
    FROM generate_series(1, 30000) AS n`);
  await client.query("ANALYZE games");
  const seen = [];
  const query = client.query.bind(client);
  client.query = (sql, values) => { if (typeof sql === "string" && /\bFROM games\b/.test(sql)) seen.push([sql, values]); return query(sql, values); };
  try {
    await gamesRepo.listForUser(client, 1500);
    await gamesRepo.listCompletedForUser(client, 1500);
    await gamesRepo.listCompletedForUser(client, 1500, "irl");
    await gamesRepo.listPendingForUser(client, 1500);
    await gamesRepo.findActiveBetween(client, 1500, 1501);
  } finally { client.query = query; }
  assert.equal(seen.length, 5);
  const planOf = async (sql, values) => (await client.query("EXPLAIN " + sql, values)).rows.map((row) => row["QUERY PLAN"]).join("\n");
  const plans = [];
  for (const [sql, values] of seen) plans.push(await planOf(sql, values));
  if (process.env.SHOW_PLANS) console.log(plans.join("\n---\n"));
  for (const plan of plans) assert.doesNotMatch(plan, /Seq Scan/, plan);
  // The account load and the profile have no other selective condition.
  for (const plan of plans.slice(0, 3)) assert.match(plan, /Bitmap Index Scan on games_player_ids_gin/, plan);
  // The form the repositories used before cannot use the index at all.
  const before = await planOf("SELECT id FROM games WHERE $1 = ANY(player_ids)", [1500]);
  assert.match(before, /Seq Scan on games/);
});
