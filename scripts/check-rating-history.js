// Checks the stored rating history against the rating replay, on a COPY of the
// database. Nothing is committed: every step runs inside one transaction that
// is rolled back at the end.
//
//   DATABASE_URL=postgres://.../copy node scripts/check-rating-history.js --copy [--samples 40]
//
// 1. Fixed point. Replays the whole history and lists every game and account
//    the replay would change. An empty list means the stored Elo is consistent
//    and a replay "from the changed game" has a correct history to start from.
// 2. Equivalence. For a sample of rated games it moves the game to the moment
//    of an earlier sampled game, which changes the order of everything between
//    them, and compares a replay from the earlier of the two moments with a
//    replay of the whole history. Any difference is printed.
//
// The transaction takes the rating write lock and row locks on games and
// accounts while it runs, so results cannot be saved meanwhile. That is why it
// refuses to start without --copy.
const { getPool, closePool } = require("../src/db/pool");
const gamesRepo = require("../src/db/repositories/games");
const { recalculateCompletedGameRatings, ratingReplayStart } = require("../src/api/rating-replay");

const args = process.argv.slice(2);
const samples = Math.max(1, Number(args[args.indexOf("--samples") + 1]) || 40);

async function snapshot(client) {
  const { rows: games } = await client.query("SELECT id, elo FROM games ORDER BY id");
  const { rows: users } = await client.query("SELECT id, rating, rating_tts, rating_irl, rating_combined FROM users ORDER BY id");
  return { games: new Map(games.map((row) => [row.id, JSON.stringify(row.elo)])),
    users: new Map(users.map((row) => [row.id, JSON.stringify(row)])) };
}
function difference(before, after) {
  const changed = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((id) => a.get(id) !== b.get(id));
  return { games: changed(before.games, after.games), users: changed(before.users, after.users) };
}
const brief = (ids) => `${ids.length}${ids.length ? `: ${ids.slice(0, 20).join(", ")}${ids.length > 20 ? ", ..." : ""}` : ""}`;

async function main() {
  if (!args.includes("--copy")) {
    console.error("Run this on a copy of the database and pass --copy. It holds the rating lock while it runs.");
    process.exitCode = 2;
    return;
  }
  const client = await getPool().connect();
  let failed = false;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = 0; SET LOCAL lock_timeout = 0; SET LOCAL idle_in_transaction_session_timeout = 0");
    const stored = await snapshot(client);

    await client.query("SAVEPOINT stored");
    let started = Date.now();
    await recalculateCompletedGameRatings(client);
    const wholeMs = Date.now() - started;
    const drift = difference(stored, await snapshot(client));
    console.log(`Replay of the whole history: ${wholeMs} ms`);
    console.log(`  games it would change: ${brief(drift.games)}`);
    console.log(`  accounts it would change: ${brief(drift.users)}`);
    if (drift.games.length || drift.users.length) {
      console.log("  The stored history is not consistent yet. The checks below start from the replayed state,");
      console.log("  as the release would after one replay of the whole history.");
    } else {
      await client.query("ROLLBACK TO SAVEPOINT stored");
    }

    const { rows } = await client.query(`SELECT id, COALESCE(submitted_at, created_at) AS moment FROM games
      WHERE status='completed' AND result IS NOT NULL AND elo IS NOT NULL
      ORDER BY COALESCE(submitted_at, created_at), id`);
    const step = Math.max(1, Math.floor(rows.length / samples));
    const picked = rows.filter((_, index) => index % step === 0 || index === rows.length - 1);
    console.log(`Rated games: ${rows.length}; sampled: ${picked.length}`);
    if (rows.length) {
      // What every newly saved result costs: a replay from the latest game.
      started = Date.now();
      const latest = await recalculateCompletedGameRatings(client, { from: rows.at(-1).moment });
      console.log(`Replay from the latest game: ${latest.mode}${latest.reason ? ` (${latest.reason})` : ""}, ${latest.games} games, ${Date.now() - started} ms`);
    }
    const timings = [];
    for (const [index, { id }] of picked.entries()) {
      await client.query("SAVEPOINT sample");
      const game = await gamesRepo.findById(client, id);
      // The first sampled game moves forward to the second one, every other back to the one before it.
      const neighbour = picked[index ? index - 1 : 1];
      if (!neighbour) break;
      const moved = new Date(new Date(neighbour.moment).getTime() + (index ? -1 : 1));
      await client.query("UPDATE games SET submitted_at = $2 WHERE id = $1", [id, moved]);
      const from = ratingReplayStart([game, await gamesRepo.findById(client, id)]);
      await client.query("SAVEPOINT withdrawn");
      started = Date.now();
      const outcome = await recalculateCompletedGameRatings(client, { from });
      const partialMs = Date.now() - started;
      const partial = await snapshot(client);
      await client.query("ROLLBACK TO SAVEPOINT withdrawn");
      started = Date.now();
      await recalculateCompletedGameRatings(client);
      const fullMs = Date.now() - started;
      const diff = difference(partial, await snapshot(client));
      await client.query("ROLLBACK TO SAVEPOINT sample");
      timings.push([partialMs, fullMs]);
      const same = !diff.games.length && !diff.users.length;
      if (!same) failed = true;
      console.log(`  game ${id}: ${outcome.mode}${outcome.reason ? ` (${outcome.reason})` : ""}, ${outcome.games} games, ${outcome.users} accounts, ${partialMs} ms (the whole history: ${fullMs} ms)` +
        (same ? "" : `  DIFFERS  games ${brief(diff.games)}; accounts ${brief(diff.users)}`));
    }
    if (!timings.length) {
      console.log("Fewer than two rated games: nothing to compare.");
      return;
    }
    const total = (column) => timings.reduce((sum, pair) => sum + pair[column], 0);
    console.log(`All samples: ${total(0)} ms from the changed game, ${total(1)} ms for the whole history each time.`);
    console.log(failed ? "FAILED: a replay from the changed game differs from the replay of the whole history."
      : "OK: every sampled replay from the changed game equals the replay of the whole history.");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
    await closePool();
  }
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
