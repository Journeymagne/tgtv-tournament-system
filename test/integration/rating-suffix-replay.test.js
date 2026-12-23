// The rating replay after a changed game covers only the games from that game
// on. These tests hold it to one rule: whatever it leaves in games.elo and in
// the players' ratings is exactly what a replay of the whole history leaves.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const usersRepo = require("../../src/db/repositories/users");
const gamesRepo = require("../../src/db/repositories/games");
// This fixture protects the v1.10.32 replay used by pre-season migrations.
const gamesApi = require("../../src/api/games");
const { recalculateCompletedGameRatings, recalculateRatingsAfter, ratingReplayStart } = require("../../src/api/rating-replay");

let pool, client;

test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool);
  await migrate(pool);
});
test.after(async () => { await pool.end(); });
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  await client.query("TRUNCATE games, tournaments, users RESTART IDENTITY CASCADE");
  await client.query("DROP VIEW tournaments.rating_adjustments");
});
test.afterEach(async () => { await client.query("ROLLBACK"); client.release(); });

// Deterministic pseudo-random numbers, so a failing history can be replayed.
function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const START = Date.UTC(2026, 0, 10, 12);
const at = (minutes) => new Date(START + minutes * 60000).toISOString();

async function complete(gameId, result, when) {
  await client.query("UPDATE games SET status='completed', result=$2::jsonb, submitted_at=$3, created_at=$3 WHERE id=$1",
    [gameId, JSON.stringify(result), when]);
}
async function play(a, b, { venueMode, winnerId, when }) {
  const game = await gamesRepo.insert(client, { challengeId: null, playerIds: [a, b], venueMode });
  await complete(game.id, { winnerId, scores: {} }, when);
  return game.id;
}

// A history of rated games between accounts, in both venues, with draws, with
// games that share a millisecond and with opening ratings other than 1000.
// The replay of the whole history that ends it makes the stored Elo consistent.
async function history(seed, { players = 7, games = 34, deleted = false } = {}) {
  const random = generator(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const ids = [];
  for (let n = 0; n < players; n++) {
    const rating = 900 + Math.floor(random() * 200);
    ids.push((await usersRepo.insert(client, { name: `Replay ${seed} ${n}`, passwordHash: "s:h", rating })).id);
  }
  let minute = 0;
  const played = [];
  for (let n = 0; n < games; n++) {
    // Every fifth game or so lands in the same millisecond as the one before it.
    if (!(n && random() < 0.2)) minute += 1 + Math.floor(random() * 30);
    const a = pick(ids), b = pick(ids.filter((id) => id !== a));
    const outcome = random();
    const id = await play(a, b, { venueMode: random() < 0.5 ? "tts" : "irl",
      winnerId: outcome < 0.1 ? null : outcome < 0.55 ? a : b, when: at(minute) });
    played.push({ id, a, b, minute });
  }
  if (deleted) {
    // An account removed after it played: its opponents stay rated against the
    // rating it had, which only the stored Elo of those games remembers.
    await recalculateCompletedGameRatings(client);
    await client.query("DELETE FROM users WHERE id=$1", [ids[1]]);
  }
  await recalculateCompletedGameRatings(client);
  return { ids, played, random, pick, lastMinute: minute };
}

async function snapshot() {
  const { rows: games } = await client.query("SELECT id, elo FROM games ORDER BY id");
  const { rows: users } = await client.query("SELECT id, rating, rating_tts, rating_irl, rating_combined FROM users ORDER BY id");
  return { games, users };
}

// Applies a change the way the result handlers do (stored deltas are taken back
// from the players first), then compares the two replays from the same state.
async function compare(change) {
  await client.query("SAVEPOINT consistent");
  try {
    const from = await change();
    await client.query("SAVEPOINT changed");
    const outcome = await recalculateCompletedGameRatings(client, { from });
    const partial = await snapshot();
    await client.query("ROLLBACK TO SAVEPOINT changed");
    await recalculateCompletedGameRatings(client);
    const whole = await snapshot();
    assert.deepEqual(partial, whole);
    return { ...outcome, state: whole };
  } finally {
    await client.query("ROLLBACK TO SAVEPOINT consistent");
  }
}
const stored = (id) => gamesRepo.findById(client, id);
async function withdraw(id) {
  const game = await stored(id);
  await gamesApi.reverseElo(client, game);
  return game;
}

test("the replay of the whole history is a fixed point of a consistent history", async () => {
  for (const seed of [1, 2, 3]) {
    await client.query("SAVEPOINT empty");
    await history(seed, { deleted: seed === 3 });
    const before = await snapshot();
    assert.ok(before.games.every((game) => game.elo?.combined), "every game is rated");
    assert.ok(before.users.some((user) => user.rating_tts !== user.rating_irl));
    const outcome = await recalculateCompletedGameRatings(client);
    assert.equal(outcome.mode, "full");
    assert.deepEqual(await snapshot(), before);
    await client.query("ROLLBACK TO SAVEPOINT empty");
  }
});

test("a replay from the changed game leaves what a replay of the whole history leaves", async () => {
  for (const seed of [11, 12, 13, 14, 15, 16]) {
    await client.query("SAVEPOINT empty");
    const { ids, played, random, pick, lastMinute } = await history(seed, { deleted: seed % 3 === 0 });
    const alive = (await client.query("SELECT id FROM users ORDER BY id")).rows.map((row) => row.id);
    const fromGame = async (id) => ratingReplayStart([await stored(id)]);
    const later = async (id) => {
      const key = await fromGame(id);
      return (await client.query("SELECT count(*)::int AS n FROM games WHERE status='completed' AND COALESCE(submitted_at, created_at) >= $1", [key])).rows[0].n;
    };
    for (let round = 0; round < 6; round++) {
      const target = pick(played);
      const label = `seed ${seed}, round ${round}, game ${target.id}`;

      // A corrected result that keeps its place in history.
      const expected = await later(target.id);
      let outcome = await compare(async () => {
        const game = await withdraw(target.id);
        const winnerId = game.result.winnerId === target.a ? target.b : target.a;
        await client.query("UPDATE games SET result=$2::jsonb, elo=NULL WHERE id=$1", [target.id, JSON.stringify({ winnerId, scores: {} })]);
        return ratingReplayStart([game]);
      });
      assert.deepEqual([outcome.mode, outcome.games], ["suffix", expected], label);

      // A removed game: everything after it is rated again without it.
      outcome = await compare(async () => {
        const game = await withdraw(target.id);
        await client.query("DELETE FROM games WHERE id=$1", [target.id]);
        return ratingReplayStart([game]);
      });
      assert.deepEqual([outcome.mode, outcome.games], ["suffix", expected - 1], label);

      // A result that moves to another moment: the replay starts at the earlier of the two.
      const moved = at(Math.floor(random() * (lastMinute + 20)));
      outcome = await compare(async () => {
        const game = await withdraw(target.id);
        await client.query("UPDATE games SET submitted_at=$2, created_at=$2, elo=NULL WHERE id=$1", [target.id, moved]);
        return ratingReplayStart([game, await stored(target.id)]);
      });
      assert.equal(outcome.mode, "suffix", label);

      // A game that enters history in the past, as a result confirmed late does.
      const a = pick(alive), b = pick(alive.filter((id) => id !== a));
      outcome = await compare(async () => {
        const id = await play(a, b, { venueMode: random() < 0.5 ? "tts" : "irl", winnerId: random() < 0.5 ? a : b, when: moved });
        return ratingReplayStart([await stored(id)]);
      });
      assert.equal(outcome.mode, "suffix", label);
      assert.ok(outcome.games >= 1, label);
    }
    assert.ok(ids.length);
    await client.query("ROLLBACK TO SAVEPOINT empty");
  }
});

test("a new latest game is rated without reading the history before it", async () => {
  const { ids, lastMinute } = await history(21, { players: 6, games: 30 });
  const [a, b] = [ids[0], ids[1]];
  const seen = [];
  const query = client.query.bind(client);
  const outcome = await compare(async () => {
    const id = await play(a, b, { venueMode: "tts", winnerId: a, when: at(lastMinute + 5) });
    client.query = (text, values) => { seen.push(String(text.text || text)); return query(text, values); };
    return ratingReplayStart([await stored(id)]);
  }).finally(() => { client.query = query; });
  assert.deepEqual([outcome.mode, outcome.games, outcome.users], ["suffix", 1, 2]);
  // No statement of the partial replay reads every completed game or every account.
  const partial = seen.slice(0, seen.findIndex((text) => /ROLLBACK TO SAVEPOINT changed/.test(text)));
  assert.ok(partial.length > 2);
  for (const text of partial) {
    assert.doesNotMatch(text, /FROM users ORDER BY id FOR UPDATE/, text);
    if (/FROM games\b/.test(text) && /FOR UPDATE/.test(text)) assert.match(text, /COALESCE\((?:g\.)?submitted_at, (?:g\.)?created_at\) >= \$1/, text);
  }
});

test("a rating edited by hand falls back to the replay of the whole history", async () => {
  const { played } = await history(31);
  const target = played.at(-1);
  // The edit moves the player's opening rating, as it does today: the stored
  // Elo of their earlier games no longer leads to the rating they have.
  const earlier = played.slice(0, -1).some((game) => [game.a, game.b].includes(target.a));
  assert.ok(earlier, "the edited player has earlier games");
  const outcome = await compare(async () => {
    await usersRepo.setRating(client, target.a, 1300, "combined");
    const game = await withdraw(target.id);
    await client.query("UPDATE games SET elo=NULL WHERE id=$1", [target.id]);
    return ratingReplayStart([game]);
  });
  assert.equal(outcome.mode, "full");
  assert.equal(outcome.reason, "history");
});

test("without a starting point, or with a repair option, the whole history is replayed", async () => {
  await history(41, { players: 4, games: 8 });
  for (const options of [{}, { from: null }, { from: undefined }, { from: "not a date" }, { from: at(0), requiredGameId: 1 },
    { from: at(0), proxyWinsOnly: true }, { from: at(0), resetCombined: true }]) {
    assert.equal((await recalculateCompletedGameRatings(client, options)).mode, "full", JSON.stringify(options));
  }
  assert.equal(ratingReplayStart([]), null);
  assert.equal(ratingReplayStart([null, { status: "open", createdAt: at(1) }, { status: "pending_confirmation", submittedAt: at(2) }]), null);
  assert.equal(ratingReplayStart([{ status: "completed", createdAt: at(9) }, { status: "completed", submittedAt: at(4), createdAt: at(1) }, null]), at(4));
});

test("on a history of real size a new result reads its own game through the replay-order index", async (t) => {
  // 12,000 rated games between 300 players, a minute apart.
  for (let n = 0; n < 300; n++) await usersRepo.insert(client, { name: `Volume ${n}`, passwordHash: "s:h", rating: 1000 });
  await client.query(`
    INSERT INTO games (player_ids, status, venue_mode, result, submitted_at, created_at)
    SELECT ARRAY[a, b], 'completed', CASE WHEN n % 3 = 0 THEN 'irl' ELSE 'tts' END,
      jsonb_build_object('winnerId', CASE WHEN n % 11 = 0 THEN NULL WHEN n % 2 = 0 THEN a ELSE b END, 'scores', '{}'::jsonb), moment, moment
    FROM (SELECT n, 1 + (n * 7) % 300 AS a, 1 + (n * 7 + 1 + n % 298) % 300 AS b,
        TIMESTAMPTZ '2026-01-10 12:00+00' + (n || ' minutes')::interval AS moment
      FROM generate_series(1, 12000) AS n) AS seed`);
  const timed = async (action) => { const started = process.hrtime.bigint(); const result = await action(); return [result, Number(process.hrtime.bigint() - started) / 1e6]; };
  await recalculateCompletedGameRatings(client);
  await client.query("ANALYZE games");
  await client.query("ANALYZE game_participants");
  const [whole, wholeMs] = await timed(() => recalculateCompletedGameRatings(client));
  assert.deepEqual([whole.mode, whole.games, whole.users], ["full", 12000, 300]);

  const seen = [];
  const query = client.query.bind(client);
  const spy = () => { client.query = (sql, values) => { if (typeof sql === "string" && /^\s*SELECT[^]*\b(FROM|JOIN) games\b/.test(sql)) seen.push([sql, values]); return query(sql, values); }; };
  const latest = await play(7, 8, { venueMode: "tts", winnerId: 7, when: at(12001) });
  spy();
  const [last, lastMs] = await timed(() => recalculateRatingsAfter(client, [{ id: latest, status: "completed", submittedAt: at(12001) }])).finally(() => { client.query = query; });
  assert.deepEqual([last.mode, last.games, last.users], ["suffix", 1, 2]);
  const plans = [];
  for (const [sql, values] of seen) plans.push((await client.query("EXPLAIN " + sql.replace(/\s+FOR UPDATE\s*$/, ""), values)).rows.map((row) => row["QUERY PLAN"]).join("\n"));
  if (process.env.SHOW_PLANS) console.log(plans.join("\n---\n"));
  assert.equal(plans.length, 4, "accounts of the suffix, its games, their participants, the latest earlier game of each account");
  for (const plan of plans) assert.doesNotMatch(plan, /Seq Scan on games/, plan);
  for (const plan of plans.slice(0, 3)) assert.match(plan, /games_rating_replay_order/, plan);
  assert.match(plans[3], /games_player_ids_gin/, plans[3]);

  // A correction a tenth of the history back replays that tenth and equals the whole replay.
  const target = (await client.query("SELECT id, submitted_at FROM games ORDER BY COALESCE(submitted_at, created_at) OFFSET 10800 LIMIT 1")).rows[0];
  const game = await gamesRepo.findById(client, target.id);
  await gamesApi.reverseElo(client, game);
  await client.query("UPDATE games SET result=$2::jsonb, elo=NULL WHERE id=$1",
    [game.id, JSON.stringify({ winnerId: game.result.winnerId === game.playerIds[0] ? game.playerIds[1] : game.playerIds[0], scores: {} })]);
  await client.query("SAVEPOINT corrected");
  const [tenth, tenthMs] = await timed(() => recalculateRatingsAfter(client, [game]));
  assert.deepEqual([tenth.mode, tenth.games], ["suffix", 1201]);
  const partial = await snapshot();
  await client.query("ROLLBACK TO SAVEPOINT corrected");
  const [, correctedWholeMs] = await timed(() => recalculateCompletedGameRatings(client));
  assert.deepEqual(partial, await snapshot());
  t.diagnostic(`12,000 games: whole history ${wholeMs.toFixed(0)} ms unchanged, ${correctedWholeMs.toFixed(0)} ms after a correction; ` +
    `new latest result ${lastMs.toFixed(0)} ms; correction a tenth back ${tenthMs.toFixed(0)} ms`);
});

test("the upgrade settles a history that a late confirmation left unsettled, and leaves a settled one alone", async () => {
  const migration = require("../../src/db/migrations/194_rating_history_fixed_point");
  const { ids, played } = await history(51, { players: 5, games: 12 });
  const settled = await snapshot();
  await migration.up(client);
  assert.deepEqual(await snapshot(), settled);
  // A result that takes a place in the past without a replay, as a confirmation did before this release.
  const [a, b] = ids;
  const late = await gamesRepo.insert(client, { challengeId: null, playerIds: [a, b], venueMode: "tts" });
  const people = await usersRepo.findByIds(client, [a, b]);
  const done = await gamesApi.applyElo(client, late, people.find((p) => p.id === a), people.find((p) => p.id === b),
    { winnerId: a, scores: {} }, b, { newSubmission: true, submittedBy: a });
  await client.query("UPDATE games SET submitted_at=$2, created_at=$2 WHERE id=$1", [done.id, at(played[2].minute)]);
  const unsettled = await snapshot();
  await migration.up(client);
  const repaired = await snapshot();
  assert.notDeepEqual(repaired, unsettled);
  await migration.up(client);
  assert.deepEqual(await snapshot(), repaired);
  const index = (await client.query("SELECT indexdef FROM pg_indexes WHERE schemaname='tournaments' AND indexname='games_rating_replay_order'")).rows[0];
  assert.match(index.indexdef, /ON tournaments\.games USING btree \(COALESCE\(submitted_at, created_at\), id\)$/);
});
