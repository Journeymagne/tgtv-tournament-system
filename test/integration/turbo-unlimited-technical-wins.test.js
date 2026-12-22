const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { poolOptions, resetSchemas } = require("../helpers/schema");
const { migrateThrough } = require("../helpers/migrate-through");
const migration = require("../../src/db/migrations/187_turbo_unlimited_technical_wins");

const score = (total, faction) => ({ crit: total ? 6 : 0, tac: total ? 6 : 0, kill: 0, total, faction, tacOp: "Seekers", primary: "kill", primaryScore: 0, primaryBonus: 0 });
const played = (a, b, winnerId) => ({
  scores: { [-11]: score(a, "Hernkyn Yaegirs"), [-12]: score(b, "Murderwing") }, winnerId,
  killzone: { killzone: "Volkus 2026" }, tiebreakers: null, challengeCredit: true, confirmedBy: 7, confirmedAt: "2026-12-12T17:29:54.940Z"
});

test("only the listed 12-0 results become technical wins and the originals stay in the audit", async () => {
  const pool = new Pool(poolOptions);
  try {
    await resetSchemas(pool);
    const client = await pool.connect();
    try {
      await migrateThrough(client, 186);
      await client.query(`
        INSERT INTO users(id,name,name_key,password_hash) VALUES (1,'Owner','owner','x');
        INSERT INTO tournaments(id,owner_user_id,slug,status,format,swiss_round_count) VALUES (39,1,'unlimited','in_progress','swiss',4);
        INSERT INTO tournament_rounds(id,tournament_id,round_number,status) VALUES (1,39,1,'completed');
        INSERT INTO tournament_participants(id,tournament_id,display_name,display_name_key,status,source)
          VALUES (11,39,'A','a','active','admin_manual'),(12,39,'B','b','active','admin_manual')`);
      const rows = {
        604: played(12, 0, -11), 727: played(0, 12, -12),
        638: played(12, 3, -11), 648: { ...played(12, 0, -11), technical: true },
        700: played(12, 0, -11)
      };
      const elo = { "-11": { delta: 14 }, "-12": { delta: -14 } };
      for (const [id, result] of Object.entries(rows)) {
        await client.query(`INSERT INTO games(id,player_ids,status,source_type,source_id,result,elo)
          VALUES ($1,'{}','completed','tournament_match',$1,$2,$3)`, [id, result, elo]);
        await client.query(`INSERT INTO tournament_matches(id,tournament_id,round_id,round_number,status,participant_a_id,participant_b_id,winner_participant_id,game_id,match_points)
          VALUES ($1,39,1,1,'completed',11,12,$2,$1,'{"11":3}')`, [id, -result.winnerId]);
      }
      const read = async () => Object.fromEntries((await client.query("SELECT id,result,elo FROM games ORDER BY id")).rows.map(row => [row.id, row]));
      const matches = async () => (await client.query("SELECT * FROM tournament_matches ORDER BY id")).rows;
      const before = await read(), matchesBefore = await matches();
      const run = async () => { await client.query("BEGIN"); await migration.up(client); await client.query("COMMIT"); };
      await run();
      const after = await read();

      for (const id of [604, 727]) {
        const { result } = after[id];
        assert.equal(result.technical, true);
        assert.equal(result.challengeCredit, false);
        assert.equal(result.killzone, null);
        assert.equal(result.winnerId, before[id].result.winnerId);
        assert.equal(result.confirmedAt, before[id].result.confirmedAt);
        for (const key of ["-11", "-12"]) {
          assert.equal(result.scores[key].total, before[id].result.scores[key].total);
          assert.equal(result.scores[key].faction, "");
        }
        assert.deepEqual(after[id].elo, before[id].elo);
      }
      for (const id of [638, 648, 700]) assert.deepEqual(after[id], before[id]);
      assert.deepEqual(await matches(), matchesBefore);

      await run();
      assert.deepEqual(await read(), after);
      const { rows: audit } = await client.query("SELECT entity_id,before FROM tournament_audit_events WHERE event_type='technical_win_converted' ORDER BY entity_id");
      assert.deepEqual(audit.map(event => event.entity_id), [604, 727]);
      for (const event of audit) assert.deepEqual(event.before.result, before[event.entity_id].result);
    } finally { client.release(); }
  } finally { await pool.end(); }
});
