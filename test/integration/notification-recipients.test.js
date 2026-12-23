const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
require('../helpers/db');
const { migrate } = require('../../src/db/migrate');
const users = require('../../src/db/repositories/users');
const tournaments = require('../../src/db/repositories/tournaments');
let pool, client, cup, players;

test.before(async () => {
  pool = new Pool(require('../helpers/schema').poolOptions);
  await require('../helpers/schema').resetSchemas(pool);
  await migrate(pool);
});
test.after(async () => pool.end());
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query('BEGIN');
  await client.query('TRUNCATE accounts.users RESTART IDENTITY CASCADE');
  const owner = await users.insert(client, { name: 'Owner', passwordHash: 'test', rating: 1000, isAdmin: false });
  cup = await tournaments.insert(client, { ownerUserId: owner.id, slug: 'recipients-cup', name: 'Recipients Cup', format: 'swiss', swissRoundCount: 3 });
  players = [];
  for (let index = 1; index <= 6; index++) players.push(await join(`Player ${index}`));
  await client.query('COMMIT');
  await client.query('DELETE FROM tournaments.notification_recipients');
});
test.afterEach(async () => { await client.query('ROLLBACK'); client.release(); });

async function join(name) {
  const user = await users.insert(client, { name, passwordHash: 'test', rating: 1000, isAdmin: false });
  await client.query(`INSERT INTO tournaments.tournament_participants(tournament_id,user_id,display_name,display_name_key,status,source)
    VALUES($1,$2,$3,lower($3),'active','admin_bulk')`, [cup.id, user.id, name]);
  return user;
}
const touchAll = () => client.query('UPDATE tournaments.tournament_participants SET seed=COALESCE(seed,0)+1 WHERE tournament_id=$1', [cup.id]);
const queued = async () => (await client.query('SELECT user_id FROM tournaments.notification_recipients ORDER BY user_id')).rows.map(row => row.user_id);
// Row versions this session has written to the queue; the view also counts
// what the session wrote before its current transaction, so tests compare two readings.
const written = async () => Number((await client.query(`SELECT n_tup_ins+n_tup_upd AS n FROM pg_stat_xact_user_tables
  WHERE schemaname='tournaments' AND relname='notification_recipients'`)).rows[0]?.n || 0);
const ids = () => players.map(player => player.id).sort((a, b) => a - b);

test('a transaction queues each member of a tournament once, however many of its rows it changes', async () => {
  await client.query('BEGIN');
  const before = await written();
  await touchAll();
  await touchAll();
  for (const player of players) await client.query('UPDATE tournaments.tournament_participants SET seed=9 WHERE tournament_id=$1 AND user_id=$2', [cup.id, player.id]);
  assert.equal(await written() - before, players.length);
  await client.query('COMMIT');
  assert.deepEqual(await queued(), ids());
});

test('a later transaction moves an already queued member to the back of the queue, once', async () => {
  await touchAll();
  const before = (await client.query('SELECT max(changed_at) AS at FROM tournaments.notification_recipients')).rows[0].at;
  await client.query('BEGIN');
  const writes = await written();
  await touchAll();
  await touchAll();
  assert.equal(await written() - writes, players.length);
  await client.query('COMMIT');
  const { rows } = await client.query('SELECT count(*)::int AS n FROM tournaments.notification_recipients WHERE changed_at>$1', [before]);
  assert.equal(rows[0].n, players.length);
});

test('a member who joins after the tournament was queued in the same transaction is queued too', async () => {
  await client.query('BEGIN');
  await touchAll();
  players.push(await join('Latecomer'));
  await client.query('COMMIT');
  assert.deepEqual(await queued(), ids());
});

test('members queued inside a rolled-back savepoint are queued again by the next change', async () => {
  await client.query('BEGIN');
  await client.query('SAVEPOINT attempt');
  await touchAll();
  await client.query('ROLLBACK TO SAVEPOINT attempt');
  assert.deepEqual(await queued(), []);
  await touchAll();
  await client.query('COMMIT');
  assert.deepEqual(await queued(), ids());
});

test('a member whose queue row the worker holds is queued again once the worker is done', async () => {
  await touchAll();
  const worker = await pool.connect();
  try {
    // The worker locks a row, reads the member's state and removes the row.
    await worker.query('BEGIN');
    await worker.query('SELECT user_id FROM tournaments.notification_recipients WHERE user_id=$1 FOR UPDATE', [players[0].id]);
    await client.query('BEGIN');
    let settled = false;
    const change = touchAll().then(() => { settled = true; });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(settled, false, 'the change waits for the worker instead of trusting a row about to be removed');
    await worker.query('DELETE FROM tournaments.notification_recipients WHERE user_id=$1', [players[0].id]);
    await worker.query('COMMIT');
    await change;
    await client.query('COMMIT');
    assert.deepEqual(await queued(), ids());
  } finally { await worker.query('ROLLBACK'); worker.release(); }
});
